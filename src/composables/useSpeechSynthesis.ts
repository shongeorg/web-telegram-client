import { onBeforeUnmount, ref, watch, type Ref } from 'vue'

const HIGHLIGHT_NAME = 'tts-word'

interface HighlightLike {
  add(range: Range): void
  clear(): void
}

type HighlightCtor = new (...ranges: Range[]) => HighlightLike

interface HighlightEnvironment {
  registry: Map<string, HighlightLike>
  Ctor: HighlightCtor
}

interface SpeechToken {
  start: number
  end: number
  text: string
}

interface TokenRange {
  range: Range
  end: number
}

interface BoundaryEventLike extends Event {
  name?: string
  charIndex?: number
}

/** Shown when the system has no voice that can read this language/script. */
export const NO_VOICE_NOTICE =
  'Немає голосу для цієї мови в системі — слова підсвічуються без звуку.'

const CYRILLIC_RE = /[\u0400-\u04FF]/
const CYRILLIC_VOICE_BASES = new Set([
  'uk',
  'ru',
  'be',
  'bg',
  'sr',
  'mk',
  'kk',
  'ky',
  'tg',
  'mn',
  'tt',
  'ba',
  'ce',
  'cv',
  'os',
  'ab',
  'av',
  'udm',
  'sah',
])

let activeUtterance: SpeechSynthesisUtterance | null = null
let activeStop: (() => void) | null = null
let activeRun: object | null = null

/** Stops whichever message or transcript is currently being read aloud. */
export function stopActiveSpeech(): void {
  const current = activeStop
  if (current) current()
  else if (supported()) window.speechSynthesis.cancel()
  clearHighlight()
}

function highlightEnvironment(): HighlightEnvironment | null {
  const scope = globalThis as unknown as {
    CSS?: { highlights?: Map<string, HighlightLike> }
    Highlight?: HighlightCtor
  }
  if (scope.CSS?.highlights && scope.Highlight) {
    return { registry: scope.CSS.highlights, Ctor: scope.Highlight }
  }
  return null
}

function clearHighlight(): void {
  try {
    highlightEnvironment()?.registry.delete(HIGHLIGHT_NAME)
  } catch {
    // Highlight registry is best-effort visual feedback.
  }
}

function tokenize(text: string): SpeechToken[] {
  const tokens: SpeechToken[] = []
  const pattern = /[\p{L}\p{N}]+(?:['’ʼ-][\p{L}\p{N}]+)*/gu
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0
    tokens.push({ start, end: start + match[0].length, text: match[0] })
  }
  return tokens
}

function collectTextNodes(root: HTMLElement): Text[] {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const nodes: Text[] = []
  let current = walker.nextNode()
  while (current) {
    if (current.nodeType === Node.TEXT_NODE && (current.textContent ?? '').length > 0) {
      nodes.push(current as Text)
    }
    current = walker.nextNode()
  }
  return nodes
}

function pointAt(nodes: Text[], position: number): { node: Text; offset: number } | null {
  let passed = 0
  for (const node of nodes) {
    const length = node.data.length
    if (position <= passed + length) {
      return { node, offset: Math.max(0, position - passed) }
    }
    passed += length
  }
  const last = nodes[nodes.length - 1]
  return last ? { node: last, offset: last.data.length } : null
}

function buildTokenRanges(root: HTMLElement): TokenRange[] {
  const env = highlightEnvironment()
  if (!env) return []
  const nodes = collectTextNodes(root)
  if (nodes.length === 0) return []
  const fullText = nodes.map((node) => node.data).join('')
  const ranges: TokenRange[] = []

  for (const token of tokenize(fullText)) {
    const start = pointAt(nodes, token.start)
    const end = pointAt(nodes, token.end)
    if (!start || !end) continue
    const range = new Range()
    range.setStart(start.node, start.offset)
    range.setEnd(end.node, end.offset)
    ranges.push({ range, end: token.end })
  }
  return ranges
}

function supported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof SpeechSynthesisUtterance !== 'undefined'
  )
}

function langBase(lang: string): string {
  return lang.replace('_', '-').toLowerCase().split('-')[0]
}

function sameLang(a: string, b: string): boolean {
  return a.replace('_', '-').toLowerCase() === b.replace('_', '-').toLowerCase()
}

/**
 * Picks a voice that can actually pronounce the text. English-only systems, for example,
 * end Cyrillic utterances instantly without any sound, so those get a visual-only walk.
 */
function pickVoice(lang: string, cyrillic: boolean): SpeechSynthesisVoice | null {
  const voices = window.speechSynthesis.getVoices()
  if (voices.length === 0) return null
  const base = langBase(lang)
  const exact = voices.find((voice) => sameLang(voice.lang, lang))
  if (exact) return exact
  const sameBase = voices.find((voice) => langBase(voice.lang) === base)
  if (sameBase) return sameBase
  if (cyrillic) {
    return voices.find((voice) => CYRILLIC_VOICE_BASES.has(langBase(voice.lang))) ?? null
  }
  // Any voice can read Latin-script text reasonably well; prefer a non-Cyrillic one.
  return voices.find((voice) => !CYRILLIC_VOICE_BASES.has(langBase(voice.lang))) ?? voices[0] ?? null
}

/**
 * Speaks the text content of `textEl` with the browser Speech Synthesis API and
 * highlights the word being spoken through the CSS Custom Highlight API.
 *
 * When the system has no voice for the text's language (or the engine ends silently),
 * the words are still walked with timed highlighting and a short notice explains the
 * missing sound instead of failing quietly.
 */
export function useSpeechSynthesis(textEl: Ref<HTMLElement | null>, options: { lang?: () => string } = {}) {
  const speaking = ref(false)
  const error = ref('')
  const isSupported = supported()

  function stop(): void {
    if (speaking.value && activeStop) activeStop()
    speaking.value = false
  }

  function speak(): void {
    if (!isSupported) {
      error.value = 'Браузер не підтримує озвучення тексту.'
      return
    }
    const root = textEl.value
    const text = (root?.textContent ?? '').trim()
    if (!root || !text) return

    // Stop whatever was being read (this bubble again or another one).
    activeStop?.()
    clearHighlight()
    error.value = ''

    const synth = window.speechSynthesis
    synth.cancel()
    if (synth.paused) synth.resume()

    const lang = options.lang?.() ?? 'uk-UA'
    const env = highlightEnvironment()
    const ranges = buildTokenRanges(root)
    const run = {}
    activeRun = run
    speaking.value = true

    let finished = false
    let started = false
    let boundarySeen = false
    let walkTimer: number | null = null
    let guardTimer: number | null = null
    let startTimer: number | null = null
    const startedAt = performance.now()

    const clearTimers = (): void => {
      if (walkTimer !== null) {
        window.clearTimeout(walkTimer)
        walkTimer = null
      }
      if (guardTimer !== null) {
        window.clearTimeout(guardTimer)
        guardTimer = null
      }
      if (startTimer !== null) {
        window.clearTimeout(startTimer)
        startTimer = null
      }
    }

    const paint = (index: number): void => {
      if (!env || ranges.length === 0) return
      const target = ranges[Math.max(0, Math.min(index, ranges.length - 1))]
      try {
        const highlight = new env.Ctor(target.range)
        env.registry.set(HIGHLIGHT_NAME, highlight)
      } catch {
        // Visual highlighting is an enhancement; speech keeps working without it.
      }
    }

    const stopSelf = (): void => {
      clearTimers()
      finished = true
      if (activeRun === run) {
        activeRun = null
        activeUtterance = null
        if (activeStop === stopSelf) activeStop = null
        clearHighlight()
        try {
          synth.cancel()
        } catch {
          // ignore cancel errors
        }
      }
      speaking.value = false
    }

    const finish = (): void => {
      if (finished) return
      finished = true
      clearTimers()
      if (activeRun === run) {
        activeRun = null
        activeUtterance = null
        if (activeStop === stopSelf) activeStop = null
        clearHighlight()
      }
      speaking.value = false
    }

    activeStop = stopSelf

    const tokenMs = (index: number): number => {
      const length = Math.max(2, ranges[index]?.range.toString().length ?? 4)
      return Math.min(680, 170 + length * 60)
    }

    /** Timed karaoke-style walk through the words (no audio needed). */
    const walkFrom = (index: number): void => {
      if (finished || activeRun !== run) return
      if (ranges.length === 0) {
        finish()
        return
      }
      if (index >= ranges.length) {
        finish()
        return
      }
      paint(index)
      if (index >= ranges.length - 1) {
        walkTimer = window.setTimeout(finish, tokenMs(index) + 260)
      } else {
        walkTimer = window.setTimeout(() => walkFrom(index + 1), tokenMs(index))
      }
    }

    /** Starts (or resumes) the timed walker unless a real boundary event arrives first. */
    const armWalk = (nextIndex: number, delay: number): void => {
      if (walkTimer !== null) window.clearTimeout(walkTimer)
      walkTimer = window.setTimeout(() => {
        walkTimer = null
        if (finished || activeRun !== run) return
        walkFrom(nextIndex)
      }, delay)
    }

    const beginVisual = (notice: string): void => {
      if (finished || activeRun !== run) return
      clearTimers()
      activeUtterance = null
      error.value = notice
      speaking.value = true
      walkFrom(0)
    }

    const cyrillic = CYRILLIC_RE.test(text)
    const voice = pickVoice(lang, cyrillic)
    if (!voice) {
      beginVisual(NO_VOICE_NOTICE)
      return
    }

    const current = new SpeechSynthesisUtterance(text)
    current.lang = voice.lang || lang
    current.voice = voice
    current.rate = 1
    current.pitch = 1

    activeUtterance = current

    current.onstart = () => {
      if (finished || activeRun !== run || activeUtterance !== current) return
      started = true
      // If boundary events never arrive (or stop arriving mid-text), keep highlighting.
      armWalk(0, 900)
      // Overall guard: never leave the UI stuck in "speaking" if the engine hangs.
      if (guardTimer !== null) window.clearTimeout(guardTimer)
      const estimate = 3000 + ranges.length * 700 + text.length * 45
      guardTimer = window.setTimeout(() => {
        guardTimer = null
        if (finished || activeRun !== run) return
        try {
          synth.cancel()
        } catch {
          // ignore
        }
        finish()
      }, estimate)
    }

    current.onboundary = (event) => {
      if (finished || activeRun !== run || activeUtterance !== current) return
      const boundary = event as BoundaryEventLike
      if (boundary.name && boundary.name !== 'word') return
      const charIndex = boundary.charIndex ?? 0
      const index = ranges.findIndex((item) => charIndex < item.end)
      if (index === -1) return
      boundarySeen = true
      paint(index)
      armWalk(index + 1, 2600)
    }

    current.onend = () => {
      if (finished || activeRun !== run || activeUtterance !== current) return
      const elapsed = performance.now() - startedAt
      // Some voices accept the utterance and finish in a few milliseconds without any
      // sound (e.g. an English voice given Cyrillic text). Fall back to the visual walk.
      if (!boundarySeen && ranges.length > 0 && elapsed < 500) {
        beginVisual(NO_VOICE_NOTICE)
        return
      }
      finish()
    }

    current.onerror = (event) => {
      if (finished || activeRun !== run || activeUtterance !== current) return
      const reason = (event as Event & { error?: string }).error
      if (reason === 'interrupted' || reason === 'canceled') {
        finish()
        return
      }
      if (!boundarySeen && ranges.length > 0) {
        beginVisual(NO_VOICE_NOTICE)
        return
      }
      error.value = 'Не вдалося озвучити текст.'
      finish()
    }

    // Guard against an engine that silently ignores speak() (a known Chrome quirk).
    guardTimer = window.setTimeout(() => {
      guardTimer = null
      if (finished || activeRun !== run || started) return
      try {
        synth.cancel()
      } catch {
        // ignore
      }
      beginVisual(NO_VOICE_NOTICE)
    }, 2400)

    // A tiny gap after cancel() makes Chrome start the next utterance reliably.
    startTimer = window.setTimeout(() => {
      startTimer = null
      if (finished || activeRun !== run) return
      try {
        synth.speak(current)
      } catch {
        beginVisual(NO_VOICE_NOTICE)
      }
    }, 60)
  }

  function toggle(): void {
    if (speaking.value) stop()
    else speak()
  }

  if (options.lang) {
    watch(options.lang, () => {
      if (speaking.value) stop()
    })
  }

  onBeforeUnmount(stop)

  return { speaking, error, supported: isSupported, toggle, stop }
}
