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
const urlCache = new Map<string, string>()

export function setPlayerResolver(fn: ((src: PlayerSource) => Promise<string | null>) | null) {
  resolver = fn
}

export function registerSourceUrl(key: string, url: string): void {
  urlCache.set(key, url)
  if (state.current?.key === key) state.current.url = url
  const q = state.queue.find((x) => x.key === key)
  if (q) q.url = url
}

function syncMediaSession(): void {
  const nav: any = navigator as any
  const ms = nav.mediaSession
  if (!ms || !state.current) return
  try {
    const MediaMetadataCtor = (window as any).MediaMetadata
    if (MediaMetadataCtor) {
      ms.metadata = new MediaMetadataCtor({
        title: state.current.title || 'Аудіо',
        artist: 'Telegram',
        album: state.current.kind === 'voice' ? 'Голосове повідомлення' : 'Аудіо',
      })
    }
    ms.setActionHandler('play', () => { if (state.current) void playSource(state.current) })
    ms.setActionHandler('pause', () => { pausePlayer() })
    ms.setActionHandler('previoustrack', () => { void prevTrack() })
    ms.setActionHandler('nexttrack', () => { void nextTrack() })
    ms.setActionHandler('seekto', (d: any) => { if (typeof d?.seekTime === 'number') seekPlayer(d.seekTime) })
    ms.setActionHandler('seekbackward', null)
    ms.setActionHandler('seekforward', null)
  } catch {
    /* ignore */
  }
}

function ensureAudio(): HTMLAudioElement {
  if (audio) return audio
  audio = new Audio()
  audio.preload = 'metadata'
  audio.volume = state.volume
  audio.addEventListener('timeupdate', () => { state.currentTime = audio?.currentTime ?? 0 })
  audio.addEventListener('loadedmetadata', () => {
    if (audio && Number.isFinite(audio.duration) && audio.duration > 0) state.duration = audio.duration
    else if (state.current?.duration) state.duration = state.current.duration
  })
  audio.addEventListener('durationchange', () => {
    if (audio && Number.isFinite(audio.duration) && audio.duration > 0) state.duration = audio.duration
  })
  audio.addEventListener('play', () => { state.playing = true; state.error = ''; syncMediaSession() })
  audio.addEventListener('pause', () => { state.playing = false; syncMediaSession() })
  audio.addEventListener('ended', () => { void nextTrack(true) })
  audio.addEventListener('error', () => {
    state.playing = false
    if (state.current) state.error = 'Не вдалося відтворити аудіо.'
    syncMediaSession()
  })
  return audio
}

export function usePlayerStore() { return state }

export function setQueue(items: PlayerSource[], keepCurrent = true) {
  state.queue = items.map((it) => {
    const cached = urlCache.get(it.key)
    return cached ? { ...it, url: cached } : { ...it }
  })
  if (keepCurrent && state.current) {
    const idx = state.queue.findIndex((x) => x.key === state.current?.key)
    state.index = idx
  } else if (!keepCurrent) {
    state.index = -1
  }
}

async function ensureUrl(src: PlayerSource): Promise<string | null> {
  if (src.url) {
    urlCache.set(src.key, src.url)
    return src.url
  }
  const cached = urlCache.get(src.key)
  if (cached) {
    src.url = cached
    return cached
  }
  if (!resolver) return null
  const url = await resolver(src)
  if (url) {
    src.url = url
    urlCache.set(src.key, url)
  }
  return url ?? null
}

export async function playSource(src: PlayerSource): Promise<void> {
  const a = ensureAudio()
  const idx = state.queue.findIndex((x) => x.key === src.key)
  if (idx >= 0) state.index = idx
  const wasCurrent = state.current?.key === src.key
  if (!wasCurrent) {
    state.current = { ...src, url: src.url || urlCache.get(src.key) }
    state.currentTime = 0
    state.duration = src.duration ?? 0
    state.error = ''
  }
  const url = await ensureUrl(src)
  if (!url) {
    state.error = 'Не вдалося завантажити аудіо.'
    state.playing = false
    return
  }
  if (state.current && state.current.key === src.key) state.current.url = url
  const q = state.queue.find((x) => x.key === src.key)
  if (q) q.url = url
  if (a.src !== url) {
    a.src = url
    a.currentTime = 0
  }
  a.volume = state.volume
  syncMediaSession()
  await a.play()
}

export function pausePlayer(): void { audio?.pause() }

export async function togglePlayer(src: PlayerSource): Promise<void> {
  const a = ensureAudio()
  if (state.current?.key === src.key) {
    if (state.playing) { a.pause(); return }
    if (a.ended || (Number.isFinite(a.duration) && a.duration > 0 && a.currentTime >= a.duration - 0.05)) a.currentTime = 0
    try { await a.play() } catch { /* ignore */ }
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
  state.error = ''
  try {
    const ms = (navigator as any).mediaSession
    if (ms) {
      ms.metadata = null
      ;['play','pause','previoustrack','nexttrack','seekto','seekbackward','seekforward'].forEach((a) => {
        try { ms.setActionHandler(a, null) } catch {}
      })
    }
  } catch {}
}
