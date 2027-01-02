import type { Curve } from '../types/universe'

const engineUrl = '/audio/ElevenLabs_Massive_rocket_launching_with_continuous_flame_thrust,_aggressive_sustained_fire_roar,_intense_propu.mp3'

// Short ignition and insertion pulses, with no sustained thrust in cruise.
export function engineBurnStrength(curves: Curve[], time: number) {
  let strength = 0
  for (const curve of curves) {
    if (curve.active === false || !['TRANSFER', 'HOHMANN_TRANSFER', 'INTERSTELLAR_ELLIPSE'].includes(curve.motion_type ?? '') || curve.valid_from === undefined || curve.valid_till === undefined || curve.valid_till <= curve.valid_from) continue
    const duration = Math.min(3, (curve.valid_till - curve.valid_from) / 2)
    for (const start of [curve.valid_from, curve.valid_till - duration / 2]) {
      const progress = (time - start) / duration
      if (progress >= 0 && progress <= 1) strength = Math.max(strength, Math.sin(Math.PI * progress) ** 2)
    }
  }
  return strength
}

export class EngineBurnAudio {
  private audio = new Audio(engineUrl)
  private unlocked = false
  private starting = false
  constructor() { this.audio.loop = true; this.audio.volume = 0; this.audio.preload = 'auto' }
  unlock = () => {
    if (this.unlocked || this.starting) return
    this.starting = true
    this.audio.volume = 0
    void this.audio.play().then(() => { this.unlocked = true; this.audio.pause(); this.audio.currentTime = 0 }).catch(() => undefined).finally(() => { this.starting = false })
  }
  update(strength: number) {
    if (!this.unlocked) return
    this.audio.volume = .12 * Math.max(0, Math.min(1, strength))
    if (strength > .001) {
      if (this.audio.paused && !this.starting) {
        this.starting = true
        void this.audio.play().catch(() => undefined).finally(() => { this.starting = false })
      }
    } else if (!this.audio.paused) { this.audio.pause(); this.audio.currentTime = 0 }
  }
  dispose() { this.unlocked = false; this.audio.pause(); this.audio.volume = 0 }
}
