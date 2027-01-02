import { makePABeep } from './paBeep'

export type PAAnnouncement = 'exploration-warning' | 'orbit-hint' | 'friendly-ship-destroyed' | 'enemy-down' | 'enemy-star-discovered' | 'enemy-is-here' | 'level3-opening' | 'home-orbit-intrusion' | 'level3-radio-hint'
export const paEffects = { noise: 1, grain: 1, thickness: .18, volume: .05 }
export const paVoice = 'en_US-ryan-medium'
const squelch = '/audio/ElevenLabs_walkie_talkie_police_radio_static,_short_squelch_beep_at_start,_light_crackle_interference_throughou.mp3'
const staticBed = '/audio/ElevenLabs_Old_transistor_radio_being_tuned,_static_crackle_and_warbling_frequency_sweep,_no_speech.mp3'

export function distortionCurve(amount: number) {
  const curve = new Float32Array(2048)
  const drive = 1 + amount * 24
  const steps = Math.max(12, Math.round(256 - amount * 244))
  for (let i = 0; i < curve.length; i++) {
    const x = i / (curve.length - 1) * 2 - 1
    const saturated = Math.tanh(x * drive) / Math.tanh(drive)
    curve[i] = x * (1 - amount) + Math.round(saturated * steps) / steps * amount
  }
  return curve
}

export class PAPlayback {
  private context: AudioContext | null = null
  private queue: PAAnnouncement[] = []
  private sources: AudioBufferSourceNode[] = []
  private generation = 0
  private busy = false
  private muted = false
  private timer: number | undefined
  private buffers = new Map<string, Promise<AudioBuffer>>()
  constructor(private onSpeaking: (speaking: boolean) => void) {}

  unlock() {
    if (this.muted) return
    try {
      this.context ??= new AudioContext()
      void this.context.resume().then(() => this.drain()).catch(() => undefined)
    } catch { /* audio unavailable */ }
  }
  setMuted(muted: boolean) { this.muted = muted; if (muted) this.stop(); else this.unlock() }
  enqueue(id: PAAnnouncement) { if (!this.muted) { this.queue.push(id); this.unlock() } }
  stop() {
    this.generation++
    this.queue = []
    this.busy = false
    window.clearTimeout(this.timer)
    this.sources.forEach(node => { try { node.stop() } catch { /* already ended */ } })
    this.sources = []
    this.onSpeaking(false)
  }
  dispose() { this.stop(); void this.context?.close(); this.context = null; this.buffers.clear() }

  private load(url: string, audio: AudioContext) {
    let promise = this.buffers.get(url)
    if (!promise) {
      promise = fetch(url).then(response => { if (!response.ok) throw new Error('PA audio unavailable'); return response.arrayBuffer() }).then(data => audio.decodeAudioData(data))
      this.buffers.set(url, promise)
      void promise.catch(() => this.buffers.delete(url))
    }
    return promise
  }

  private async drain() {
    const audio = this.context
    if (!audio || audio.state !== 'running' || this.busy || this.muted || !this.queue.length) return
    const id = this.queue.shift()!
    const run = this.generation
    this.busy = true
    try {
      const [speech, crackle, bed] = await Promise.all([this.load(`/audio/pa/${id}.wav`, audio), this.load(squelch, audio), this.load(staticBed, audio)])
      if (run !== this.generation) return
      const output = audio.createDynamicsCompressor(); output.threshold.value = -6; output.ratio.value = 12
      const master = audio.createGain(); master.gain.value = paEffects.volume; output.connect(master).connect(audio.destination)
      const source = (buffer: AudioBuffer, volume: number, loop = false, filtered = false) => {
        const node = audio.createBufferSource(); node.buffer = buffer; node.loop = loop
        const gain = audio.createGain(); gain.gain.value = volume
        if (filtered) {
          const high = audio.createBiquadFilter(); high.type = 'highpass'; high.frequency.value = 360 - paEffects.thickness * 200
          const body = audio.createBiquadFilter(); body.type = 'peaking'; body.frequency.value = 280; body.Q.value = .8; body.gain.value = paEffects.thickness * 12
          const compressor = audio.createDynamicsCompressor(); compressor.threshold.value = -24; compressor.ratio.value = 5
          const distortion = audio.createWaveShaper(); distortion.curve = distortionCurve(paEffects.grain); distortion.oversample = '2x'
          const low = audio.createBiquadFilter(); low.type = 'lowpass'; low.frequency.value = 2800
          node.connect(high).connect(body).connect(compressor).connect(distortion).connect(low).connect(gain)
        } else node.connect(gain)
        gain.connect(output); this.sources.push(node); return node
      }
      const now = audio.currentTime + .05
      const beep = makePABeep(audio, 'classic'); source(beep, 1).start(now)
      const start = now + beep.duration + .12
      source(crackle, .34).start(start, 0, .65)
      const end = start + .65 + speech.duration
      const noise = source(bed, paEffects.noise, true); noise.start(start + .25, Math.random() * bed.duration); noise.stop(end)
      source(speech, .85, false, true).start(start + .65)
      source(crackle, .24).start(end, Math.max(0, crackle.duration - .45), .45)
      this.onSpeaking(true)
      this.timer = window.setTimeout(() => {
        if (run !== this.generation) return
        this.sources = []; output.disconnect(); this.busy = false; this.onSpeaking(false); void this.drain()
      }, (end - audio.currentTime + .5) * 1000)
    } catch (error) {
      if (run === this.generation) { console.warn('PA playback failed', error); this.busy = false; this.onSpeaking(false); void this.drain() }
    }
  }
}
