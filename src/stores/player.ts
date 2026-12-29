import { reactive } from 'vue'

export type PlayerKind = 'voice' | 'audio' | 'video' | 'videoNote' | 'gif'

export interface PlayerSource {
  key: string
  peerId: string
  messageId: number
  url?: string
  kind: PlayerKind
  title: string
  duration?: number | null
}

const state = reactive({
  current: null as PlayerSource | null,
  queue: [] as PlayerSource[],
  index: -1,
  playing: false,
  currentTime: 0,
  duration: 0,
  volume: 0.9,
  error: '' as string,
})

let audio: HTMLAudioElement | null = null
let resolver: ((src: PlayerSource) => Promise<string | null>) | null = null

export function setPlayerResolver(fn: ((src: PlayerSource) => Promise<string | null>) | null) {
  resolver = fn
}

function ensureAudio(): HTMLAudioElement {
  if (audio) return audio
  audio = new Audio()
  audio.preload = 'metadata'
  audio.volume = state.volume
  audio.addEventListener('timeupdate', () => { state.currentTime = audio?.currentTime ?? 0 })
  audio.addEventListener('loadedmetadata', () => { if (audio && Number.isFinite(audio.duration) && audio.duration > 0) state.duration = audio.duration; else if (state.current?.duration) state.duration = state.current.duration })
  audio.addEventListener('durationchange', () => { if (audio && Number.isFinite(audio.duration) && audio.duration > 0) state.duration = audio.duration })
  audio.addEventListener('play', () => { state.playing = true; state.error = '' })
  audio.addEventListener('pause', () => { state.playing = false })
  audio.addEventListener('ended', () => { void nextTrack(true) })
  audio.addEventListener('error', () => { state.playing = false; if (state.current) state.error = 'Не вдалося відтворити аудіо.' })
  return audio
}

export function usePlayerStore() { return state }

export function setQueue(items: PlayerSource[], keepCurrent = true) {
  state.queue = items.slice()
  if (keepCurrent && state.current) {
    const idx = state.queue.findIndex((x) => x.key === state.current?.key)
    state.index = idx
  } else if (!keepCurrent) {
    state.index = -1
  }
}

async function ensureUrl(src: PlayerSource): Promise<string | null> {
  if (src.url) return src.url
  if (!resolver) return null
  const url = await resolver(src)
  if (url) src.url = url
  return url ?? null
}

export async function playSource(src: PlayerSource): Promise<void> {
  const a = ensureAudio()
  const idx = state.queue.findIndex((x) => x.key === src.key)
  if (idx >= 0) state.index = idx
  if (state.current?.key !== src.key) {
    state.current = { ...src }
    state.currentTime = 0
    state.duration = src.duration ?? 0
    state.error = ''
  }
  const url = await ensureUrl(src)
  if (!url) { state.error = 'Не вдалося завантажити аудіо.'; return }
  if (a.src !== url) {
    a.src = url
    a.currentTime = 0
  }
  a.volume = state.volume
  await a.play()
}

export function pausePlayer(): void { audio?.pause() }

export async function togglePlayer(src: PlayerSource): Promise<void> {
  const a = ensureAudio()
  if (state.current?.key === src.key) {
    if (state.playing) { a.pause(); return }
    if (a.ended || (Number.isFinite(a.duration) && a.duration > 0 && a.currentTime >= a.duration - 0.05)) a.currentTime = 0
    await a.play()
    return
  }
  await playSource(src)
}

export function seekPlayer(time: number): void {
  const a = ensureAudio()
  if (!Number.isFinite(time)) return
  a.currentTime = time
  state.currentTime = time
}

export function setVolume(v: number): void {
  const val = Math.max(0, Math.min(1, v))
  state.volume = val
  if (audio) audio.volume = val
}

export async function nextTrack(auto = false): Promise<void> {
  if (!state.queue.length) { if (auto) pausePlayer(); return }
  const next = state.index + 1
  if (next < state.queue.length) {
    await playSource(state.queue[next])
  } else if (auto) {
    pausePlayer()
  }
}

export async function prevTrack(): Promise<void> {
  if (!state.queue.length) return
  const a = ensureAudio()
  if (a.currentTime > 3) { a.currentTime = 0; state.currentTime = 0; return }
  const prev = state.index - 1
  if (prev >= 0) await playSource(state.queue[prev])
}

export function isCurrent(key: string): boolean { return state.current?.key === key }
export function getPlayerAudio(): HTMLAudioElement { return ensureAudio() }
export function stopPlayer(): void {
  if (!audio) return
  audio.pause()
  audio.removeAttribute('src')
  audio.load()
  state.current = null
  state.playing = false
  state.currentTime = 0
  state.duration = 0
  state.index = -1
}
