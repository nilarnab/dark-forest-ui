import { useEffect, useId, useState } from 'react'

const TAU = 2 * Math.PI
const SECTORS = 360
const SWEEP_MS = 4000
const SCAN_RADIUS = 100
function gaussianSample() {
  return Math.sqrt(-2 * Math.log(Math.max(Number.EPSILON, Math.random()))) * Math.cos(TAU * Math.random())
}

/** Signal intensity is normalized to 0–1, one sample per angular sector. */
export function RadioSignalField({ signals, radius = 100 }: { signals: number[]; radius?: number }) {
  const gradientId = useId()
  const step = TAU / Math.max(1, signals.length)
  const innerRadius = 15
  const point = (index: number) => {
    const strength = Math.max(0, Math.min(1, signals[(index + signals.length) % signals.length] ?? 0))
    const distance = innerRadius + (radius - innerRadius) * strength
    const theta = index * step
    return `${distance * Math.cos(theta)} ${distance * Math.sin(theta)}`
  }
  return <g>
    <circle r={innerRadius} fill="none" stroke="#8ad9ff" strokeOpacity=".45" strokeWidth=".7" />
    {signals.map((value, index) => {
      const strength = Math.max(0, Math.min(1, value))
      const a = index * step
      const b = (index + 1) * step
      const c = Math.round(100 + strength * 155)
      const color = `rgb(${c},${Math.round(177 + strength * 78)},255)`
      const distance = innerRadius + (radius - innerRadius) * strength
      const id = `${gradientId}-${index}`
      return <g key={index}>
        <defs><radialGradient id={id} gradientUnits="userSpaceOnUse" cx="0" cy="0" r={distance}>
          <stop offset={innerRadius / distance} stopColor={color} stopOpacity={.10 + strength * .55} />
          <stop offset={(innerRadius + (distance - innerRadius) * .45) / distance} stopColor={color} stopOpacity={strength * .32} />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </radialGradient></defs>
        <path d={`M${innerRadius * Math.cos(a)} ${innerRadius * Math.sin(a)} L${point(index)} L${point(index + 1)} L${innerRadius * Math.cos(b)} ${innerRadius * Math.sin(b)} Z`} fill={`url(#${id})`} />
      </g>
    })}
  </g>
}

export type RadioSource = { angle: number; amplitude: number; moving?: boolean; sigma?: number }
export type RadioNoiseSettings = { amplitude: number; count: number; sigma: number }
export const defaultRadioParams = { neutralAmplitude: .2, neutralSigma: .27, enemyAmplitude: 2.54, enemySigma: .245, shipAmplitude: 1, shipSigma: Math.PI / 180, shipFalloff: .05, noiseAmplitude: .1, noiseCount: 34, noiseSigma: .305 }

export function RadioSignalPreview({ embedded = false, getSources, noiseSettings }: { embedded?: boolean; getSources?: (secondsAgo?: number) => RadioSource[]; noiseSettings?: RadioNoiseSettings } = {}) {
  const [signalStd, setSignalStd] = useState(.27)
  const [signalAmplitude, setSignalAmplitude] = useState(.56)
  const [localNoiseAmount, setNoiseAmount] = useState(embedded ? .065 : .13)
  const [localNoiseCount, setNoiseCount] = useState(34)
  const [localNoiseStd, setNoiseStd] = useState(.305)
  const noiseAmount = noiseSettings?.amplitude ?? localNoiseAmount
  const noiseCount = noiseSettings?.count ?? localNoiseCount
  const noiseStd = noiseSettings?.sigma ?? localNoiseStd
  const receiver = { x: 115, y: 125 }
  const sources = [{ x: 145, y: 245 }, { x: 385, y: 230 }]
  const makeReadings = (randomize = false) => {
    const emitters: RadioSource[] = getSources?.().filter(source => !source.moving) ?? sources.map(source => ({ angle: Math.atan2(source.y - receiver.y, source.x - receiver.x), amplitude: signalAmplitude }))
    const noisePeaks = Array.from({ length: noiseCount }, () => ({
      angle: Math.random() * TAU,
      strength: noiseAmount * (.32 + .68 * Math.random()),
      width: noiseStd,
    }))
    const realFactors = emitters.map(() => randomize ? Math.max(0, 1 + .045 * gaussianSample()) : 1)
    const noiseFactors = noisePeaks.map(() => randomize ? Math.max(0, 1 + .30 * gaussianSample()) : 1)
    return Array.from({ length: SECTORS }, (_, index) => {
    const theta = index * TAU / 360
    const noiseFloor = noiseAmount * .32
    const noise = noisePeaks.reduce((sum, peak, i) => {
      const difference = theta - peak.angle
      const wrapped = Math.atan2(Math.sin(difference), Math.cos(difference))
      return sum + peak.strength * noiseFactors[i] * Math.exp(-.5 * (wrapped / peak.width) ** 2)
    }, noiseFloor)
    const signal = emitters.reduce((sum, emitter, i) => {
      const difference = theta - emitter.angle
      const wrapped = Math.atan2(Math.sin(difference), Math.cos(difference))
      return sum + emitter.amplitude * realFactors[i] * Math.exp(-.5 * (wrapped / (emitter.sigma ?? signalStd)) ** 2)
    }, 0)
    return signal + .025 + noise
  })
  }
  const [scan, setScan] = useState(() => ({ angle: 0, readings: makeReadings() }))
  useEffect(() => {
    let frame = 0
    let previous = -1
    let from = makeReadings()
    let to = makeReadings(true)
    let cycle = 0
    let movingFactors: number[] = []
    const shipReadings = Array<number>(SECTORS).fill(0)
    const start = performance.now()
    const animate = (now: number) => {
      const sector = Math.floor((now - start) / SWEEP_MS * SECTORS)
      if (sector !== previous) {
        const nextCycle = Math.floor(sector / SECTORS)
        if (nextCycle !== cycle) { from = to; to = makeReadings(true); cycle = nextCycle }
        const progress = sector % SECTORS
        for (let crossed = Math.max(previous + 1, sector - SECTORS + 1); crossed <= sector; crossed++) {
          const index = crossed % SECTORS
          const secondsAgo = Math.max(0, (now - start - crossed * SWEEP_MS / SECTORS) / 1000)
          const moving = getSources?.(secondsAgo).filter(source => source.moving) ?? []
          if (index === 0 || movingFactors.length !== moving.length) movingFactors = moving.map(() => Math.max(0, 1 + .045 * gaussianSample()))
          const theta = index * TAU / SECTORS
          shipReadings[index] = moving.reduce((sum, source, i) => {
            const difference = theta - source.angle
            const wrapped = Math.atan2(Math.sin(difference), Math.cos(difference))
            return sum + source.amplitude * (movingFactors[i] ?? 1) * Math.exp(-.5 * (wrapped / (source.sigma ?? Math.PI / 180)) ** 2)
          }, 0)
        }
        const readings = from.map((value, index) => {
          const weight = Math.max(0, Math.min(1, (progress - index + 18) / 36))
          return value + (to[index] - value) * weight + shipReadings[index]
        })
        previous = sector
        setScan({ angle: (sector % SECTORS) * TAU / SECTORS, readings })
      }
      frame = requestAnimationFrame(animate)
    }
    frame = requestAnimationFrame(animate)
    return () => cancelAnimationFrame(frame)
  // The scan restarts only when the user changes a radio parameter.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [signalStd, signalAmplitude, noiseAmount, noiseCount, noiseStd, getSources])
  return <div className={embedded ? 'radio-embedded' : 'radio-preview-layout'}><svg viewBox={embedded ? `${receiver.x - 110} ${receiver.y - 110} 220 220` : '0 0 450 300'} role="img" aria-label="A radio receiver star with a bright sector pointing toward another star">
    <defs>
      <radialGradient id="radio-preview-star"><stop stopColor="#fff"/><stop offset=".35" stopColor="#d9f1ff"/><stop offset="1" stopColor="#74bfff" stopOpacity="0"/></radialGradient>
    </defs>
    <g transform={`translate(${receiver.x} ${receiver.y})`}>
      <g fill="none" stroke="#479fcd" strokeWidth=".55" strokeOpacity=".32">
        {[25, 50, 75, SCAN_RADIUS].map(r => <circle key={r} r={r} />)}
        {Array.from({ length: 12 }, (_, i) => <line key={i} x1="15" x2={SCAN_RADIUS} y1="0" y2="0" transform={`rotate(${i * 30})`} />)}
        {Array.from({ length: 72 }, (_, i) => <line key={`tick-${i}`} x1={SCAN_RADIUS + 2} x2={SCAN_RADIUS + (i % 6 === 0 ? 7 : 4)} y1="0" y2="0" transform={`rotate(${i * 5})`} />)}
      </g>
      <RadioSignalField signals={scan.readings.map(value => value / (value + .5))} radius={SCAN_RADIUS} />
      <g transform={`rotate(${scan.angle * 180 / Math.PI})`}>
        {Array.from({ length: 36 }, (_, i) => {
          const a = -(i + 1) * Math.PI / 180
          const b = -i * Math.PI / 180 + .001
          const r = SCAN_RADIUS
          return <path key={i} d={`M${15 * Math.cos(a)} ${15 * Math.sin(a)} L${r * Math.cos(a)} ${r * Math.sin(a)} A${r} ${r} 0 0 1 ${r * Math.cos(b)} ${r * Math.sin(b)} L${15 * Math.cos(b)} ${15 * Math.sin(b)} A15 15 0 0 0 ${15 * Math.cos(a)} ${15 * Math.sin(a)} Z`} fill="#43caff" fillOpacity={.25 * (1 - i / 36) ** 2} />
        })}
      </g>
      <line x1="15" x2={SCAN_RADIUS} y1="0" y2="0" transform={`rotate(${scan.angle * 180 / Math.PI})`} stroke="#8ad9ff" strokeWidth=".8" strokeOpacity=".75" />
      {!embedded && <><circle r="10" fill="url(#radio-preview-star)"/><circle r="4" fill="#ffffff"/></>}
    </g>
    {!embedded && sources.map((source, index) => <g key={index} transform={`translate(${source.x} ${source.y})`}>
      <circle r="10" fill="url(#radio-preview-star)"/><circle r="4" fill="#ffffff"/>
    </g>)}
    {!embedded && <g fill="#8cb6cf" fontSize="10" textAnchor="middle"><text x={receiver.x} y={receiver.y - 25}>RECEIVER</text>{sources.map((source, index) => <text key={index} x={source.x} y={source.y + 20}>SIGNAL SOURCE</text>)}</g>}
  </svg>{!embedded && <aside className="radio-preview-controls">
    <h2>RADIO PARAMETERS</h2>
    <label>Signal σ <output>{signalStd.toFixed(2)} rad · {(signalStd * 180 / Math.PI).toFixed(1)}°</output><input type="range" min=".03" max="1.5" step=".01" value={signalStd} onChange={e => setSignalStd(Number(e.target.value))} /></label>
    <label>Signal amplitude <output>{(signalAmplitude * 100).toFixed(0)}%</output><input type="range" min="0" max="1" step=".01" value={signalAmplitude} onChange={e => setSignalAmplitude(Number(e.target.value))} /></label>
    <label>Noise amplitude <output>{(noiseAmount * 100).toFixed(0)}%</output><input type="range" min="0" max=".8" step=".01" value={noiseAmount} onChange={e => setNoiseAmount(Number(e.target.value))} /></label>
    <label>Noise peaks <output>{noiseCount}</output><input type="range" min="0" max="50" step="1" value={noiseCount} onChange={e => setNoiseCount(Number(e.target.value))} /></label>
    <label>Noise σ <output>{noiseStd.toFixed(2)} rad · {(noiseStd * 180 / Math.PI).toFixed(1)}°</output><input type="range" min=".02" max="1" step=".005" value={noiseStd} onChange={e => setNoiseStd(Number(e.target.value))} /></label>
  </aside>}</div>
}
