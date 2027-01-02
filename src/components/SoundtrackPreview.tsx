import { useEffect, useRef, useState } from 'react'

const original = { speed: 1, bass: 0, bassFrequency: 120, presence: 0, threshold: -12, ratio: 1, volume: .16 }
const intensified = { speed: 1.2, bass: 5, bassFrequency: 120, presence: 2, threshold: -18, ratio: 3, volume: .16 }
type Settings = typeof intensified

export function SoundtrackPreview() {
  const audio = useRef<HTMLAudioElement>(null)
  const graph = useRef<{ context: AudioContext; bass: BiquadFilterNode; presence: BiquadFilterNode; compressor: DynamicsCompressorNode; gain: GainNode } | null>(null)
  const [customSettings, setCustomSettings] = useState<Settings>(intensified)
  const [mode, setMode] = useState<'original' | 'intensified'>('intensified')
  const settings = mode === 'original' ? original : customSettings
  const [playing, setPlaying] = useState(false)
  const [status, setStatus] = useState('')
  const [position, setPosition] = useState(0)
  const [duration, setDuration] = useState(0)
  const [preservePitch, setPreservePitch] = useState(true)

  function apply(s: Settings) {
    const player = audio.current
    if (player) { player.playbackRate = s.speed; player.preservesPitch = preservePitch }
    const nodes = graph.current
    if (!nodes) return
    const now = nodes.context.currentTime
    nodes.bass.gain.setTargetAtTime(s.bass, now, .035)
    nodes.bass.frequency.setTargetAtTime(s.bassFrequency, now, .035)
    nodes.presence.gain.setTargetAtTime(s.presence, now, .035)
    nodes.compressor.threshold.setTargetAtTime(s.threshold, now, .035)
    nodes.compressor.ratio.setTargetAtTime(s.ratio, now, .035)
    nodes.gain.gain.setTargetAtTime(s.volume, now, .035)
  }
  useEffect(() => { apply(settings) }, [settings, preservePitch])
  useEffect(() => () => { audio.current?.pause(); void graph.current?.context.close(); graph.current = null }, [])

  async function play() {
    const player = audio.current
    if (!player) return
    try {
      if (!graph.current) {
        const context = new AudioContext()
        const source = context.createMediaElementSource(player)
        const bass = context.createBiquadFilter(); bass.type = 'lowshelf'
        const presence = context.createBiquadFilter(); presence.type = 'highshelf'; presence.frequency.value = 2500
        const compressor = context.createDynamicsCompressor(); compressor.attack.value = .008; compressor.release.value = .16
        const limiter = context.createDynamicsCompressor(); limiter.threshold.value = -2; limiter.ratio.value = 20; limiter.knee.value = 0
        const gain = context.createGain()
        source.connect(bass).connect(presence).connect(compressor).connect(limiter).connect(gain).connect(context.destination)
        graph.current = { context, bass, presence, compressor, gain }
      }
      apply(settings)
      await graph.current.context.resume()
      await player.play()
      setStatus('')
    } catch (error) { setStatus(error instanceof Error ? error.message : 'Playback failed') }
  }
  const sliders: { key: keyof Settings; label: string; min: number; max: number; step: number; format: (n: number) => string }[] = [
    { key: 'speed', label: 'Tempo', min: .75, max: 1.6, step: .01, format: n => `${Math.round(n * 100)}%` },
    { key: 'bass', label: 'Bass boost', min: -6, max: 15, step: .5, format: n => `${n} dB` },
    { key: 'bassFrequency', label: 'Bass cutoff', min: 40, max: 300, step: 5, format: n => `${n} Hz` },
    { key: 'presence', label: 'High-frequency presence', min: -8, max: 8, step: .5, format: n => `${n} dB` },
    { key: 'threshold', label: 'Compression threshold', min: -45, max: 0, step: 1, format: n => `${n} dB` },
    { key: 'ratio', label: 'Compression ratio', min: 1, max: 12, step: .5, format: n => `${n}:1` },
    { key: 'volume', label: 'Volume', min: 0, max: 1, step: .01, format: n => `${Math.round(n * 100)}%` },
  ]
  return <div className="pa-asset-preview soundtrack-preview">
    <span className="intro-kicker">CHASE THEME · INTENSITY LAB</span>
    <audio ref={audio} src="/audio/george-sundancer-chase-theme-157573.mp3" loop preload="metadata" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onTimeUpdate={event => setPosition(event.currentTarget.currentTime)} onLoadedMetadata={event => setDuration(event.currentTarget.duration)} />
    <div className="soundtrack-presets"><button className="intro-mode" aria-pressed={mode === 'original'} onClick={() => setMode('original')}>ORIGINAL</button><button className="intro-mode" aria-pressed={mode === 'intensified'} onClick={() => setMode('intensified')}>INTENSIFIED</button></div>
    <button className="intro-mode" onClick={() => { setCustomSettings({ ...intensified }); setMode('intensified') }}>RESET INTENSIFIED</button>
    <button className="intro-mode" onClick={() => playing ? audio.current?.pause() : void play()}>{playing ? 'PAUSE' : 'PLAY'}</button>
    <label>POSITION · {Math.floor(position)} / {Math.floor(duration)} s<input type="range" min="0" max={duration || 1} step=".1" value={position} onChange={event => { if (audio.current) audio.current.currentTime = Number(event.target.value); setPosition(Number(event.target.value)) }} /></label>
    {sliders.map(({ key, label, min, max, step, format }) => <label key={key}>{label} · {format(settings[key])}<input type="range" min={min} max={max} step={step} value={settings[key]} disabled={mode === 'original'} onChange={event => setCustomSettings(previous => ({ ...previous, [key]: Number(event.target.value) }))} /></label>)}
    <label className="soundtrack-pitch"><input type="checkbox" checked={preservePitch} onChange={event => setPreservePitch(event.target.checked)} /> Preserve pitch when changing tempo</label>
    <small role="status">{status || 'Settings update live while the track plays.'}</small>
  </div>
}
