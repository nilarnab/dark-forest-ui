import { useEffect, useRef, useState } from 'react'
import { playUiClick } from '../audio/sfx'

const tracks = {
  ambient: { title: 'Ambiant Cinematic Drone', artist: 'Dark Forest', src: '/audio/ambiant-cinematic-drone-main.mp3' },
  chase: { title: 'Dark Cinematic · Tutorial', artist: 'Leberch', src: '/audio/leberch-dark-cinematic-509801.mp3' },
  combat: { title: 'Dark Cinematic · Combat', artist: 'Leberch', src: '/audio/leberch-dark-cinematic-626823.mp3' },
  level2Search: { title: 'Game Music · Search', artist: 'Solarflex', src: '/audio/level2-search-loop.mp3' },
  level2Combat: { title: 'Gaming Music · Combat', artist: 'Vaitsez', src: '/audio/vaitsez-gaming-gaming-music-656076.mp3' },
  level3Search: { title: 'Dark Cinematic · Search', artist: 'Kulakovka', src: '/audio/kulakovka-dark-cinematic-620558.mp3' },
  level3Combat: { title: 'Shooter Game Music · Combat', artist: 'Vaitsez', src: '/audio/vaitsez-shooting-shooter-game-music-578993.mp3' },
} as const
type Track = keyof typeof tracks
const upcomingTrack: Partial<Record<Track, Track>> = { chase: 'combat', level2Search: 'level2Combat', level3Search: 'level3Combat' }

export function MusicPlayer({ trackId = 'ambient' }: { trackId?: Track }) {
  const players = useRef<Partial<Record<Track, HTMLAudioElement>>>({})
  const gains = useRef<Partial<Record<Track, number>>>({})
  const desired = useRef(trackId)
  desired.current = trackId
  const [enabled, setEnabled] = useState(() => localStorage.getItem('dark-forest-music-enabled') !== 'false')
  const enabledRef = useRef(enabled)
  enabledRef.current = enabled
  const [playing, setPlaying] = useState(false)
  const [volume, setVolume] = useState(.16)
  const volumeRef = useRef(volume)
  volumeRef.current = volume
  const fadeFrame = useRef<number | null>(null)
  const generation = useRef(0)
  const activeTrack = useRef<Track | null>(null)

  function applyGains() {
    for (const [key, audio] of Object.entries(players.current) as [Track, HTMLAudioElement][]) audio.volume = volumeRef.current * (gains.current[key] ?? 0)
  }
  function stopFade() {
    generation.current++
    if (fadeFrame.current !== null) cancelAnimationFrame(fadeFrame.current)
    fadeFrame.current = null
  }
  function pauseAll() {
    stopFade()
    Object.values(players.current).forEach(audio => audio.pause())
    setPlaying(false)
    activeTrack.current = null
  }
  async function switchTrack() {
    if (!enabledRef.current) return
    const key = desired.current
    const incoming = players.current[key]
    if (!incoming) return
    stopFade()
    const run = generation.current
    const from = { ...gains.current }
    if (activeTrack.current !== key) { gains.current[key] = 0; from[key] = 0; incoming.volume = 0; incoming.currentTime = 0 }
    try { await incoming.play() } catch (error) { console.warn('Soundtrack switch blocked:', key, error); return }
    if (run !== generation.current || !enabledRef.current) {
      if (!enabledRef.current || desired.current !== key) incoming.pause()
      return
    }
    setPlaying(true)
    activeTrack.current = key
    const start = performance.now()
    const fade = (now: number) => {
      if (run !== generation.current) return
      const t = Math.min(1, (now - start) / 1000)
      for (const id of Object.keys(players.current) as Track[]) gains.current[id] = (from[id] ?? 0) * (1 - t) + (id === key ? t : 0)
      applyGains()
      if (t < 1) fadeFrame.current = requestAnimationFrame(fade)
      else {
        fadeFrame.current = null
        for (const id of Object.keys(players.current) as Track[]) if (id !== key && id !== upcomingTrack[key]) { const audio = players.current[id]!; audio.pause(); audio.currentTime = 0 }
      }
    }
    fadeFrame.current = requestAnimationFrame(fade)
  }
  useEffect(() => {
    const unlock = () => {
      if (!enabledRef.current) return
      // Unlock the second media element during a real user gesture. Some
      // browsers reject its first play() if it happens after a Firebase event.
      const next = upcomingTrack[desired.current]
      const combat = next ? players.current[next] : undefined
      if (combat?.paused) {
        combat.volume = 0
        void combat.play().catch(() => undefined)
      }
      if (players.current[desired.current]?.paused || activeTrack.current !== desired.current) void switchTrack()
    }
    window.addEventListener('pointerdown', unlock)
    window.addEventListener('keydown', unlock)
    return () => { pauseAll(); window.removeEventListener('pointerdown', unlock); window.removeEventListener('keydown', unlock) }
  }, [])
  useEffect(() => { if (enabled) void switchTrack(); else pauseAll() }, [trackId, enabled])
  useEffect(applyGains, [volume])

  const track = tracks[trackId]
  return <div className="music-player" aria-label="Background music player">
    {(Object.keys(tracks) as Track[]).map(id => <audio key={id} ref={element => { if (element) players.current[id] = element; else delete players.current[id] }} src={tracks[id].src} preload={id === trackId || id === upcomingTrack[trackId] ? 'auto' : 'none'} loop />)}
    <button type="button" className="music-play" onClick={() => { playUiClick(); const next = !enabledRef.current || !playing; enabledRef.current = next; localStorage.setItem('dark-forest-music-enabled', String(next)); setEnabled(next); if (next) void switchTrack(); else pauseAll() }} aria-label={playing ? 'Pause music' : 'Play music'}>{playing ? 'Ⅱ' : '▶'}</button>
    <div className="music-track"><span>BACKGROUND SOUNDTRACK</span><strong>{track.title}</strong><small>{track.artist}</small></div>
    <input aria-label="Music volume" type="range" min="0" max="0.4" step="0.01" value={volume} onPointerDown={playUiClick} onChange={event => setVolume(Number(event.target.value))} />
  </div>
}
