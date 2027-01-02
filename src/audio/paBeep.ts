export const paBeepOptions = [
  { id: 'classic', label: 'Classic radio beep' },
  { id: 'double', label: 'Double alert' },
  { id: 'low', label: 'Low command tone' },
  { id: 'digital', label: 'Digital chirp' },
] as const

export type PABeep = typeof paBeepOptions[number]['id']

export function makePABeep(context: AudioContext, kind: PABeep): AudioBuffer {
  const tones = {
    classic: [{ start: 0, duration: .16, from: 1000, to: 1000 }],
    double: [{ start: 0, duration: .09, from: 880, to: 880 }, { start: .15, duration: .09, from: 1175, to: 1175 }],
    low: [{ start: 0, duration: .24, from: 520, to: 520 }],
    digital: [{ start: 0, duration: .19, from: 700, to: 1450 }],
  }[kind]
  const duration = Math.max(...tones.map(tone => tone.start + tone.duration)) + .02
  const buffer = context.createBuffer(1, Math.ceil(duration * context.sampleRate), context.sampleRate)
  const data = buffer.getChannelData(0)
  for (const tone of tones) {
    const count = Math.floor(tone.duration * context.sampleRate)
    let phase = 0
    for (let i = 0; i < count; i++) {
      const time = i / context.sampleRate
      const envelope = Math.min(1, time / .008, (tone.duration - time) / .025)
      phase += 2 * Math.PI * (tone.from + (tone.to - tone.from) * i / count) / context.sampleRate
      data[Math.floor(tone.start * context.sampleRate) + i] = (kind === 'classic' ? .45 : .3) * envelope * (Math.sin(phase) + .12 * Math.sin(phase * 3))
    }
  }
  return buffer
}
