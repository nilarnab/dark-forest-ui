import { useEffect, useRef, useState } from 'react'
import { PAControl } from './PAControl'
import { makePABeep, paBeepOptions, type PABeep } from '../audio/paBeep'
import { distortionCurve, paEffects, paVoice } from '../audio/paPlayback'

const squelch = '/audio/ElevenLabs_walkie_talkie_police_radio_static,_short_squelch_beep_at_start,_light_crackle_interference_throughou.mp3'
const staticBed = '/audio/ElevenLabs_Old_transistor_radio_being_tuned,_static_crackle_and_warbling_frequency_sweep,_no_speech.mp3'
const sampleMessage = 'Command center to all ships. We have detected an unidentified signal.'
const defaultEffects = paEffects

export function PAPreview() {
  const [muted, setMuted] = useState(false)
  const [speaking, setSpeaking] = useState(false)
  const [message, setMessage] = useState(sampleMessage)
  const [effects, setEffects] = useState(defaultEffects)
  const [beep, setBeep] = useState<PABeep>('classic')
  const effectsRef = useRef(effects)
  effectsRef.current = effects
  const liveEffects = useRef<{ noise: GainNode; distortion: WaveShaperNode; body: BiquadFilterNode; high: BiquadFilterNode; master: GainNode } | null>(null)
  useEffect(() => {
    const nodes = liveEffects.current
    if (!nodes) return
    nodes.noise.gain.value = effects.noise
    nodes.master.gain.value = effects.volume
    nodes.distortion.curve = distortionCurve(effects.grain)
    nodes.body.gain.value = effects.thickness * 12
    nodes.high.frequency.value = 360 - effects.thickness * 200
  }, [effects])
  const [voice, setVoice] = useState(paVoice)
  const [status, setStatus] = useState('')
  const context = useRef<AudioContext | null>(null)
  const controller = useRef<AbortController | null>(null)
  const sources = useRef<AudioBufferSourceNode[]>([])
  const generation = useRef(0)
  const timers = useRef<number[]>([])

  function stop() {
    generation.current++
    controller.current?.abort()
    timers.current.forEach(clearTimeout)
    timers.current = []
    sources.current.forEach(source => { try { source.stop() } catch { /* already stopped */ } })
    sources.current = []
    liveEffects.current = null
    setSpeaking(false)
  }
  useEffect(() => () => { stop(); const audio = context.current; context.current = null; if (audio && audio.state !== 'closed') void audio.close() }, [])

  async function auditionBeep(kind: PABeep) {
    if (muted) return
    stop()
    const run = generation.current
    try {
      const audio = !context.current || context.current.state === 'closed' ? (context.current = new AudioContext()) : context.current
      await audio.resume()
      if (run !== generation.current) return
      const node = audio.createBufferSource()
      node.buffer = makePABeep(audio, kind)
      const gain = audio.createGain()
      gain.gain.value = effectsRef.current.volume
      node.connect(gain).connect(audio.destination)
      sources.current.push(node)
      node.start()
      setStatus(`Preview · ${paBeepOptions.find(option => option.id === kind)?.label}`)
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Beep playback failed') }
  }

  async function play() {
    if (muted || !message.trim()) return
    stop()
    const run = generation.current
    const abort = new AbortController()
    controller.current = abort
    setStatus('Synthesizing with Piper…')
    try {
      const audio = !context.current || context.current.state === 'closed' ? (context.current = new AudioContext()) : context.current
      await audio.resume()
      const response = message.trim() === sampleMessage
        ? await fetch(`/audio/pa-sample-${voice === 'en_US-ryan-medium' ? 'ryan' : 'lessac'}.wav`, { signal: abort.signal })
        : await fetch('/dev/piper/synthesize', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text: message, voice }), signal: abort.signal })
      if (!response.ok) throw new Error('Piper unavailable. Start the local Piper server on port 5107.')
      const [speech, crackle, bed] = await Promise.all([
        response.arrayBuffer().then(data => audio.decodeAudioData(data)),
        fetch(squelch, { signal: abort.signal }).then(r => r.arrayBuffer()).then(data => audio.decodeAudioData(data)),
        fetch(staticBed, { signal: abort.signal }).then(r => r.arrayBuffer()).then(data => audio.decodeAudioData(data)),
      ])
      if (run !== generation.current) return
      const settings = effectsRef.current
      const master = audio.createGain(); master.gain.value = settings.volume; master.connect(audio.destination)
      const noiseGain = audio.createGain(); noiseGain.gain.value = settings.noise; noiseGain.connect(master)
      const distortion = audio.createWaveShaper(); distortion.curve = distortionCurve(settings.grain); distortion.oversample = '2x'
      const body = audio.createBiquadFilter(); body.type = 'peaking'; body.frequency.value = 280; body.Q.value = .8; body.gain.value = settings.thickness * 12
      const high = audio.createBiquadFilter(); high.type = 'highpass'; high.frequency.value = 360 - settings.thickness * 200
      liveEffects.current = { noise: noiseGain, distortion, body, high, master }
      function source(buffer: AudioBuffer, volume: number, loop = false, filtered = false, destination: AudioNode = master) {
        const node = audio.createBufferSource()
        node.buffer = buffer; node.loop = loop
        const gain = audio.createGain(); gain.gain.value = volume
        if (filtered) {
          const low = audio.createBiquadFilter(); low.type = 'lowpass'; low.frequency.value = 2800
          const compressor = audio.createDynamicsCompressor(); compressor.threshold.value = -24; compressor.ratio.value = 5
          node.connect(high).connect(body).connect(compressor).connect(distortion).connect(low).connect(gain)
        } else node.connect(gain)
        gain.connect(destination); sources.current.push(node)
        return node
      }
      const now = audio.currentTime + .05
      const introBeep = makePABeep(audio, beep)
      source(introBeep, 1).start(now)
      const transmissionStart = now + introBeep.duration + .12
      source(crackle, .34).start(transmissionStart, 0, .65)
      const noise = source(bed, 1, true, false, noiseGain); noise.start(transmissionStart + .25); noise.stop(transmissionStart + .65 + speech.duration)
      const narration = source(speech, .85, false, true); narration.start(transmissionStart + .65)
      const end = transmissionStart + .65 + speech.duration
      source(crackle, .24).start(end, Math.max(0, crackle.duration - .45), .45)
      setSpeaking(true); setStatus('Receiving transmission…')
      timers.current.push(window.setTimeout(() => { if (run === generation.current) { setSpeaking(false); setStatus('Transmission complete') } }, (end - audio.currentTime + .45) * 1000))
    } catch (error) {
      if (run === generation.current) setStatus(error instanceof Error ? error.message : 'Playback failed')
    }
  }

  return <div className="pa-asset-preview"><PAControl muted={muted} speaking={speaking} onMuteChange={value => { setMuted(value); if (value) { stop(); setStatus('PA muted') } }}/>
    <label>VOICE<select value={voice} onChange={e => setVoice(e.target.value)}><option value="en_US-lessac-medium">Lessac · US English</option><option value="en_US-ryan-medium">Ryan · US English</option></select></label>
    <label>TRANSMISSION<textarea value={message} onChange={e => setMessage(e.target.value)} rows={4}/></label>
    <div className="pa-beep-options"><span>TRANSMISSION BEEP</span>{paBeepOptions.map(option => <button className="intro-mode" key={option.id} aria-pressed={beep === option.id} disabled={muted} onClick={() => { setBeep(option.id); void auditionBeep(option.id) }}>{option.label} {beep === option.id ? '✓' : '▶'}</button>)}</div>
    {(['volume', 'noise', 'grain', 'thickness'] as const).map(key => <label key={key}>{key === 'volume' ? 'PA VOLUME' : key.toUpperCase()} · {Math.round(effects[key] * 100)}%<input type="range" min="0" max="1" step=".01" value={effects[key]} onChange={event => setEffects(old => ({ ...old, [key]: Number(event.target.value) }))}/></label>)}
    <button className="intro-mode" onClick={() => setEffects(defaultEffects)}>RESET EFFECTS</button>
    <button className="intro-mode" disabled={muted || !message.trim()} onClick={() => void play()}>PLAY TRANSMISSION</button>
    <button className="intro-mode" onClick={() => { stop(); setStatus('Stopped') }}>STOP</button><small role="status">{status}</small>
  </div>
}
