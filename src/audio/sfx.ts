const clickSound = new Audio('/audio/select_007.ogg')
const gunFireSound = new Audio('/audio/minimize_004.ogg')
const messageSound = new Audio('/audio/message-notification.ogg')
const modeSounds = {
  aim: new Audio('/audio/ElevenLabs_Gun_magazine_load.mp3'),
  transfer: new Audio('/audio/mixkit-interface-hint-notification-911.wav'),
  radio: new Audio('/audio/dragon-studio-deepsea-sonar-386156.mp3'),
}
Object.values(modeSounds).forEach(sound => { sound.volume = .25; sound.preload = 'auto' })

clickSound.volume = 0.35
gunFireSound.volume = 0.45
messageSound.volume = 0.35

function play(sound: HTMLAudioElement, label: string) {
  sound.currentTime = 0
  void sound.play().catch((error) => console.error(`Could not play ${label} sound:`, error))
}

export function playUiClick() {
  play(clickSound, 'UI click')
}

export function playGunFire() {
  play(gunFireSound, 'gun fire')
}

export function playMessageNotification() {
  play(messageSound, 'message notification')
}

export function playModeSound(mode: keyof typeof modeSounds) {
  Object.values(modeSounds).forEach(sound => { sound.pause(); sound.currentTime = 0 })
  play(modeSounds[mode], `${mode} mode`)
}
