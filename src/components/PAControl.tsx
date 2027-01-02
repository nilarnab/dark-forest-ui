import { useEffect, useState } from 'react'

export type PAControlProps = {
  muted: boolean
  speaking: boolean
  onMuteChange: (muted: boolean) => void
}

// The caller supplies speaking independently of mute, so the same component
// can later be driven by narration playback events.
export function PAControl({ muted, speaking, onMuteChange }: PAControlProps) {
  const active = speaking && !muted
  const [frame, setFrame] = useState(0)
  useEffect(() => {
    if (!active) return
    const start = performance.now()
    let request = 0
    const tick = (now: number) => {
      setFrame((now - start) / 1000)
      request = requestAnimationFrame(tick)
    }
    request = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(request)
  }, [active])
  const points = Array.from({ length: 81 }, (_, i) => {
    const x = i * 3
    const t = i / 80
    const envelope = Math.sin(Math.PI * t) ** 1.5
    const pulse = .55 + .45 * Math.sin(t * 18 - frame * 7) ** 2
    const wave = active ? envelope * pulse * (11 * Math.sin(t * 46 - frame * 10) + 6 * Math.sin(t * 93 + frame * 8)) : 0
    return `${x},${24 + wave}`
  }).join(' ')
  return <div className={`pa-control${active ? ' pa-speaking' : ''}${muted ? ' pa-muted' : ''}`} aria-label="Public address system">
    <button type="button" className="pa-microphone" aria-label={muted ? 'Unmute PA' : 'Mute PA'} aria-pressed={!muted} title={muted ? 'Unmute PA' : 'Mute PA'} onClick={() => onMuteChange(!muted)}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3m-4 0h8"/>{muted && <path d="m3 3 18 18" strokeWidth="2.5"/>}
      </svg>
    </button>
    <svg className="pa-waveform" viewBox="0 0 240 48" preserveAspectRatio="none" aria-hidden="true"><polyline points={points} fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke"/></svg>
  </div>
}
