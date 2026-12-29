type SoundName = 'click' | 'tab' | 'send' | 'back' | 'toggle' | 'open'

let ctx: AudioContext | null = null
let unlocked = false

const STORAGE_KEY = 'tg-sound-enabled'

function readEnabled(): boolean {
  try {
    const v = localStorage.getItem(STORAGE_KEY)
    if (v === '0' || v === 'false') return false
    if (v === '1' || v === 'true') return true
  } catch {
    /* ignore */
  }
  return true
}

let enabled = readEnabled()

export function isSoundEnabled(): boolean {
  return enabled
}

export function setSoundEnabled(value: boolean): void {
  enabled = value
  try {
    localStorage.setItem(STORAGE_KEY, value ? '1' : '0')
  } catch {
    /* ignore */
  }
}

export function toggleSoundEnabled(): boolean {
  setSoundEnabled(!enabled)
  return enabled
}

function getContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext
  if (!Ctor) return null
  if (!ctx) {
    if (!unlocked) return null
    ctx = new Ctor()
  }
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => {})
  }
  return ctx
}

interface Note {
  freq: number
  at: number
  dur: number
  type?: OscillatorType
  gain?: number
  slideTo?: number
}

const PATTERNS: Record<SoundName, Note[]> = {
  click: [
    { freq: 700, at: 0, dur: 0.04, type: 'sine', gain: 0.07 },
    { freq: 1050, at: 0.015, dur: 0.035, type: 'sine', gain: 0.04 },
  ],
  tab: [
    { freq: 523, at: 0, dur: 0.06, type: 'triangle', gain: 0.08 },
    { freq: 784, at: 0.04, dur: 0.08, type: 'sine', gain: 0.06 },
  ],
  send: [
    { freq: 660, at: 0, dur: 0.05, type: 'sine', gain: 0.08 },
    { freq: 990, at: 0.045, dur: 0.09, type: 'sine', gain: 0.06 },
    { freq: 1320, at: 0.085, dur: 0.1, type: 'sine', gain: 0.04 },
  ],
  back: [
    { freq: 520, at: 0, dur: 0.05, type: 'triangle', gain: 0.07 },
    { freq: 330, at: 0.035, dur: 0.08, type: 'sine', gain: 0.05 },
  ],
  toggle: [
    { freq: 440, at: 0, dur: 0.07, type: 'sine', gain: 0.07, slideTo: 880 },
    { freq: 1100, at: 0.06, dur: 0.08, type: 'sine', gain: 0.035 },
  ],
  open: [
    { freq: 523, at: 0, dur: 0.055, type: 'sine', gain: 0.07 },
    { freq: 784, at: 0.04, dur: 0.09, type: 'sine', gain: 0.055 },
  ],
}

function playNotes(notes: Note[]): void {
  const ac = getContext()
  if (!ac) return
  if (ac.state === 'suspended') {
    void ac.resume().catch(() => {})
  }
  const t0 = ac.currentTime + 0.005
  for (const note of notes) {
    const osc = ac.createOscillator()
    const gain = ac.createGain()
    osc.type = note.type ?? 'sine'
    osc.frequency.setValueAtTime(note.freq, t0 + note.at)
    if (note.slideTo) {
      osc.frequency.exponentialRampToValueAtTime(Math.max(1, note.slideTo), t0 + note.at + note.dur)
    }
    const peak = note.gain ?? 0.05
    gain.gain.setValueAtTime(0.0001, t0 + note.at)
    gain.gain.exponentialRampToValueAtTime(peak, t0 + note.at + 0.01)
    gain.gain.exponentialRampToValueAtTime(0.0001, t0 + note.at + note.dur)
    osc.connect(gain)
    gain.connect(ac.destination)
    osc.start(t0 + note.at)
    osc.stop(t0 + note.at + note.dur + 0.03)
  }
}

let lastPlayed = 0

export function playSound(name: SoundName): void {
  if (!enabled || !unlocked) return
  const t = performance.now()
  if (t - lastPlayed < 30) return
  lastPlayed = t
  try {
    playNotes(PATTERNS[name])
  } catch {
    /* Audio may be unavailable; ignore. */
  }
}

export function unlockAudio(): void {
  if (!unlocked) unlocked = true
  try {
    const ac = getContext()
    if (ac && ac.state === 'suspended') {
      void ac.resume().catch(() => {})
    }
  } catch {
    /* ignore */
  }
}
