import { useCallback, useEffect, useRef, useState } from 'react'
import { GalaxyRenderer } from '../pixi/GalaxyRenderer'
import { playGunFire, playMessageNotification, playUiClick, playModeSound } from '../audio/sfx'
import type { Universe, UniverseObject } from '../types/universe'
import { predictPositions } from '../pixi/prediction'
import { RadioSignalPreview, defaultRadioParams, type RadioSource } from './RadioSignalPreview'

const player = 'playground-player'
const enemy = 'playground-enemy'

function makeScene(): Universe {
  const objects: Record<string, UniverseObject> = {}
  const locations = [[0, 0], [1060, 300], [700, -400], [720, 240], [-260, 500], [320, 480]]
  locations.forEach(([x, y], index) => {
    const owner = index === 0 ? player : index === 1 ? enemy : null
    const life = owner ? 500 : 1000
    objects[`star-${index}`] = { type: 'NATURAL', sub_type: 'STAR', location: { x, y }, owner, life, max_life: life, border_radius: 2,
      ...(owner ? { objects: { radar: { type: 'RADAR', radius: index === 0 ? 300 : 216 } } } : {}) }
  })
  for (const [owner, star, count] of [[player, 0, 3], [enemy, 1, 1]] as const) {
    for (let index = 0; index < count; index++) {
      const radius = 150 * (index + 1) / count
      const phase = index * 2
      const [x, y] = locations[star]
      objects[`ship-${star}-${index}`] = { type: 'ARTIFICIAL', sub_type: 'cruise_level_1', owner, life: 200, max_life: 200, border_radius: 2,
        location: { x: x + radius * Math.cos(phase), y: y + radius * Math.sin(phase) },
        curves: { '0': { type: 'ELLIPSE', motion_type: 'ORBIT', active: true, focus1: `star-${star}`, major_axis: radius, eccentricity: 0, rotation: 0, velocity: 100, direction: 1, phase, phase_updated_at: 0, valid_from: 0, valid_till: -1 } },
        objects: { radar: { type: 'RADAR', radius: owner === player ? 300 : 150 }, gun: { type: 'GUN', velocity: 300, hit_radius: 20, range: 400 } } }
    }
  }
  return { name: 'Effects playground', active: true, darkforest: false, time: 0, time_updated_at_ms: Date.now(), objects }
}

export function EffectsPlayground() {
  const host = useRef<HTMLDivElement>(null)
  const radioOverlay = useRef<HTMLDivElement>(null)
  const renderer = useRef<GalaxyRenderer | null>(null)
  const sceneRef = useRef<Universe | null>(null)
  const transfer = useRef<{ enabled: boolean; ship: string | null; star: string | null }>({ enabled: false, ship: null, star: null })
  const [transferState, setTransferState] = useState(transfer.current)
  const [revision, setRevision] = useState(0)
  const [ready, setReady] = useState(false)
  const [selected, setSelected] = useState('star-0')
  const [message, setMessage] = useState('')
  const [shaking, setShaking] = useState(false)
  const [radioVisible, setRadioVisible] = useState(false)
  const [radioMounted, setRadioMounted] = useState(false)
  useEffect(() => {
    if (radioVisible) { setRadioMounted(true); return }
    const timer = window.setTimeout(() => setRadioMounted(false), 1000)
    return () => window.clearTimeout(timer)
  }, [radioVisible])
  const [radioParams, setRadioParams] = useState(defaultRadioParams)
  const shakeTimer = useRef<number | null>(null)
  const getRadioSources = useCallback((secondsAgo = 0): RadioSource[] => {
    const scene = sceneRef.current
    const galaxy = renderer.current
    if (!scene?.objects || !galaxy) return []
    const positions = predictPositions(scene.objects, Math.max(0, galaxy.getSimulationTime() - secondsAgo))
    const centre = positions.get('star-0')
    if (!centre) return []
    return Object.entries(scene.objects).flatMap(([id, object]) => {
      if (id === 'star-0' || (object.life ?? 1) <= 0) return []
      const position = positions.get(id)
      if (!position) return []
      const dx = position.x - centre.x, dy = position.y - centre.y
      const angle = Math.atan2(dy, dx)
      if (object.type === 'NATURAL') return [{ angle, amplitude: object.owner === enemy ? radioParams.enemyAmplitude : radioParams.neutralAmplitude, sigma: object.owner === enemy ? radioParams.enemySigma : radioParams.neutralSigma }]
      if (object.type === 'ARTIFICIAL' && object.sub_type !== 'PROJECTILE' && object.owner && object.owner !== player) return [{ angle, amplitude: radioParams.shipAmplitude * (50 / Math.max(50, Math.hypot(dx, dy))) ** radioParams.shipFalloff, sigma: radioParams.shipSigma, moving: true }]
      return []
    })
  }, [radioParams])

  function radioSlider(key: keyof typeof radioParams, label: string, min: number, max: number, step: number, format: (value: number) => string) {
    return <label className="playground-radio-slider">{label}<output>{format(radioParams[key])}</output><input type="range" min={min} max={max} step={step} value={radioParams[key]} onChange={event => setRadioParams(previous => ({ ...previous, [key]: Number(event.target.value) }))} /></label>
  }
  const percent = (value: number) => `${(value * 100).toFixed(1)}%`
  const degrees = (value: number) => `${(value * 180 / Math.PI).toFixed(1)}°`

  useEffect(() => {
    if (!host.current) return
    setReady(false)
    setRadioVisible(false)
    setSelected('star-0')
    setMessage('')
    let live = true
    const scene = makeScene()
    sceneRef.current = scene
    transfer.current = { enabled: false, ship: null, star: null }
    setTransferState(transfer.current)
    const galaxy = new GalaxyRenderer(host.current, id => {
      setSelected(id)
      const state = transfer.current
      if (!state.enabled) return
      if (!state.ship && id.startsWith('ship-0-')) updateTransfer({ enabled: true, ship: id, star: null })
      else if (state.ship && id.startsWith('star-')) updateTransfer({ ...state, star: id })
    }, () => {}, () => {}, () => {}, () => {}, true)
    renderer.current = galaxy
    void galaxy.initialize().then(initialized => {
      if (!live || !initialized) return
      galaxy.setOwnerUsername(player)
      galaxy.render(scene, null)
      setReady(true)
    }).catch(error => { if (live) setMessage(String(error)) })
    return () => { live = false; renderer.current = null; galaxy.destroy() }
  }, [revision])

  function updateTransfer(state: typeof transfer.current) {
    transfer.current = state
    setTransferState(state)
    renderer.current?.setTransferSnap(state.enabled, state.ship)
    renderer.current?.setTransferArrow(state.enabled ? state.ship : null)
    renderer.current?.setTransferPreview(state.star, state.star ? 150 : 0)
  }

  function sendTransfer() {
    const galaxy = renderer.current
    const scene = sceneRef.current
    const { ship, star } = transfer.current
    if (!galaxy || !scene?.objects || !ship || !star) return
    const time = galaxy.getSimulationTime()
    const positions = predictPositions(scene.objects, time)
    const start = positions.get(ship)
    const target = positions.get(star)
    if (!start || !target) return
    const radius = 150
    const distance = Math.hypot(start.x - target.x, start.y - target.y)
    if (distance <= radius + 1) { setMessage('Choose a more distant star.'); return }
    const phase = Math.atan2(start.y - target.y, start.x - target.x) + Math.acos(radius / distance)
    const end = { x: target.x + radius * Math.cos(phase), y: target.y + radius * Math.sin(phase) }
    const vector = { x: end.x - start.x, y: end.y - start.y }
    const length = Math.hypot(vector.x, vector.y)
    const arrival = time + length / 100
    const direction = vector.x * -Math.sin(phase) + vector.y * Math.cos(phase) >= 0 ? 1 : -1
    const next = { ...scene, objects: { ...scene.objects, [ship]: { ...scene.objects[ship], location: start, curves: [
      { type: 'STRAIGHT_LINE', motion_type: 'TRANSFER', active: true, eccentricity: 0, major_axis: length, rotation: 0, start_location: start, direction_vector: vector, arrival_location: end, velocity: 100, valid_from: time, valid_till: arrival },
      { type: 'ELLIPSE', motion_type: 'ORBIT', active: true, focus1: star, eccentricity: 0, major_axis: radius, rotation: 0, velocity: 100, direction, phase, phase_updated_at: arrival, valid_from: arrival, valid_till: -1, dotted: true },
    ] } } }
    sceneRef.current = next
    galaxy.render(next, null)
    updateTransfer({ enabled: false, ship: null, star: null })
  }

  useEffect(() => () => { if (shakeTimer.current !== null) window.clearTimeout(shakeTimer.current) }, [])

  useEffect(() => {
    renderer.current?.setRadioMode(radioVisible)
    if (radioVisible) updateTransfer({ enabled: false, ship: null, star: null })
  }, [ready, radioVisible])

  useEffect(() => {
    if (!ready || !radioMounted) return
    let frame = 0
    const update = () => {
      const position = renderer.current?.getObjectScreenFrame('star-0')
      const overlay = radioOverlay.current
      if (position && overlay) {
        const size = 220 * 3 * position.zoom
        overlay.style.width = `${size}px`
        overlay.style.height = `${size}px`
        overlay.style.transform = `translate(${position.x - size / 2}px, ${position.y - size / 2}px)`
      }
      frame = requestAnimationFrame(update)
    }
    update()
    return () => cancelAnimationFrame(frame)
  }, [ready, radioMounted])

  function shake() {
    if (shakeTimer.current !== null) window.clearTimeout(shakeTimer.current)
    setShaking(true)
    shakeTimer.current = window.setTimeout(() => setShaking(false), 450)
  }

  return <main className="effects-playground">
    <div className={`effects-playground-map${shaking ? ' shaking' : ''}`}>
      <div className="effects-playground-canvas" ref={host} aria-label="Level 2 test galaxy" />
      {ready && radioMounted && <div ref={radioOverlay} className={`effects-playground-radio${radioVisible ? ' radio-enter' : ' radio-exit'}`}><RadioSignalPreview embedded getSources={getRadioSources} noiseSettings={{ amplitude: radioParams.noiseAmplitude, count: radioParams.noiseCount, sigma: radioParams.noiseSigma }} /></div>}
    </div>
    <aside className="effects-playground-panel">
      <span className="intro-kicker">LOCAL · DEVELOPER TOOLS</span>
      <h1>Effects playground</h1>
      <small>Level 2 layout · six stars · four ships</small>
      <small>Click a star or ship to select an effect target.</small>
      <output>Target: {selected}</output>
      <section><h2>Orbit transfer</h2>
        <button disabled={!ready || radioVisible} onClick={() => { if (!transferState.enabled) playModeSound('transfer'); updateTransfer({ enabled: !transferState.enabled, ship: null, star: null }) }}>{transferState.enabled ? 'Cancel transfer' : 'Orbit transfer'}</button>
        {transferState.enabled && <small>{!transferState.ship ? 'Select your ship' : !transferState.star ? 'Select a destination star' : `Destination: ${transferState.star}`}</small>}
        {transferState.star && <button onClick={sendTransfer}>Send transfer</button>}
      </section>
      <section><h2>Visual effects</h2>
        <button onClick={() => { if (!radioVisible) playModeSound('radio'); setRadioVisible(value => !value) }}>Radio receiver · {radioVisible ? 'ON' : 'OFF'}</button>
        {radioVisible && <div className="playground-radio-parameters">
          <button onClick={() => setRadioParams({ ...defaultRadioParams })}>Reset radio parameters</button>
          <h2>Neutral stars</h2>
          {radioSlider('neutralAmplitude', 'Amplitude', 0, 1, .01, percent)}
          {radioSlider('neutralSigma', 'Angular σ', .005, 1.5, .005, degrees)}
          <h2>Enemy star</h2>
          {radioSlider('enemyAmplitude', 'Amplitude', 0, 3, .01, percent)}
          {radioSlider('enemySigma', 'Angular σ', .005, 1.5, .005, degrees)}
          <h2>Enemy ships</h2>
          {radioSlider('shipAmplitude', 'Amplitude', 0, 1, .01, percent)}
          {radioSlider('shipSigma', 'Angular σ', Math.PI / 1800, Math.PI / 3, Math.PI / 1800, degrees)}
          {radioSlider('shipFalloff', 'Distance falloff exponent', 0, 2, .05, value => value.toFixed(2))}
          <h2>Background noise</h2>
          {radioSlider('noiseAmplitude', 'Peak amplitude', 0, .5, .005, percent)}
          {radioSlider('noiseCount', 'Peak count', 0, 100, 1, String)}
          {radioSlider('noiseSigma', 'Angular σ', .005, 1.5, .005, degrees)}
        </div>}
        <button disabled={!ready} onClick={() => renderer.current?.flashHit(selected, 0xff5d5d)}>Hit flash</button>
        <button disabled={!ready || !selected.startsWith('star-')} onClick={() => renderer.current?.triggerStarDeathBlast(selected)}>Star explosion</button>
        <button disabled={!ready || shaking} onClick={shake}>Screen shake</button>
      </section>
      <section><h2>Sound effects</h2>
        <button onClick={() => playModeSound('aim')}>Aiming mode</button>
        <button onClick={() => playModeSound('transfer')}>Transfer mode</button>
        <button onClick={() => playModeSound('radio')}>Radio mode</button>
        <button onClick={playUiClick}>UI click</button>
        <button onClick={playGunFire}>Gun fire</button>
        <button onClick={() => { playMessageNotification(); setMessage('Incoming transmission') }}>Notification</button>
      </section>
      <button onClick={() => setRevision(value => value + 1)}>Reset scene</button>
      {message && <output>{message}</output>}
    </aside>
  </main>
}
