export type SpeechLangCode = 'uk' | 'en' | 'ru'

export interface SpeechLanguage {
  code: SpeechLangCode
  label: string
  /** BCP 47 tag for SpeechRecognition.lang */
  recognitionLang: string
  /** BCP 47 tag for SpeechSynthesisUtterance.lang */
  speechLang: string
}

export const SPEECH_LANGUAGES: SpeechLanguage[] = [
  { code: 'uk', label: 'Українська', recognitionLang: 'uk-UA', speechLang: 'uk-UA' },
  { code: 'en', label: 'English', recognitionLang: 'en-US', speechLang: 'en-US' },
  { code: 'ru', label: 'Русский', recognitionLang: 'ru-RU', speechLang: 'ru-RU' },
]

export const TRANSLATION_TARGET: SpeechLangCode = 'uk'

export function speechLanguage(code: SpeechLangCode): SpeechLanguage {
  return SPEECH_LANGUAGES.find((item) => item.code === code) ?? SPEECH_LANGUAGES[0]
}

/* ------------------------------------------------------------------ */
/* SpeechRecognition (browser speech-to-text)                          */
/* ------------------------------------------------------------------ */

interface RecognitionAlternativeLike {
  transcript: string
}

interface RecognitionResultLike {
  isFinal: boolean
  length: number
  [index: number]: RecognitionAlternativeLike
}

export interface RecognitionEventLike extends Event {
  resultIndex: number
  results: ArrayLike<RecognitionResultLike>
}

export interface RecognitionErrorEventLike extends Event {
  error?: string
}

export interface SpeechRecognitionLike {
  lang: string
  continuous: boolean
  interimResults: boolean
  maxAlternatives: number
  onresult: ((event: RecognitionEventLike) => void) | null
  onerror: ((event: RecognitionErrorEventLike) => void) | null
  onend: (() => void) | null
  onstart: (() => void) | null
  /** Chrome/Edge desktop accept a MediaStreamTrack (Chrome 135+) to recognize media instead of the mic. */
  start(track?: MediaStreamTrack): void
  stop(): void
  abort(): void
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike

function recognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null
  const scope = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor
    webkitSpeechRecognition?: SpeechRecognitionCtor
  }
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null
}

export function isSpeechRecognitionSupported(): boolean {
  return recognitionCtor() !== null
}

/**
 * Recognition directly from a media track is available in desktop Chromium browsers
 * (Chrome/Edge 135+). Other engines either reject the track or silently fall back to the
 * microphone, which would be wrong for transcribing a received message.
 */
export function canRecognizeMediaAudio(): boolean {
  const Ctor = recognitionCtor() as (SpeechRecognitionCtor & { available?: unknown }) | null
  if (!Ctor || typeof Ctor.available !== 'function') return false
  if (typeof navigator === 'undefined') return false
  return !/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent)
}

export function createSpeechRecognition(): SpeechRecognitionLike | null {
  const Ctor = recognitionCtor()
  if (!Ctor) return null
  try {
    return new Ctor()
  } catch {
    return null
  }
}

export function describeRecognitionError(code: string | undefined): string {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Браузер заблокував доступ до розпізнавання мовлення. Дозвольте його в налаштуваннях сайту.'
    case 'language-not-supported':
      return 'Ця мова не підтримується розпізнаванням мовлення у браузері.'
    case 'audio-capture':
      return 'Не вдалося отримати звукову доріжку з цього медіа.'
    case 'network':
      return 'Сервіс розпізнавання мовлення браузера недоступний. Перевірте з’єднання.'
    case 'no-speech':
      return 'Мовлення не розпізнано. Спробуйте ще раз або виберіть іншу мову аудіо.'
    default:
      return 'Не вдалося розпізнати мовлення. Спробуйте ще раз.'
  }
}

/** Joins recognition chunks without gluing words together. */
export function joinSpeechParts(parts: string[]): string {
  return parts
    .map((part) => part.trim())
    .filter(Boolean)
    .join(' ')
}

/* ------------------------------------------------------------------ */
/* Translator (on-device translation in supported browsers)            */
/* ------------------------------------------------------------------ */

interface TranslatorLike {
  translate(text: string): Promise<string>
}

interface TranslatorMonitorLike {
  addEventListener(type: 'downloadprogress', listener: (event: Event & { loaded?: number }) => void): void
}

interface TranslatorStatic {
  availability(options: { sourceLanguage: string; targetLanguage: string }): Promise<string>
  create(options: {
    sourceLanguage: string
    targetLanguage: string
    monitor?: (monitor: TranslatorMonitorLike) => void
  }): Promise<TranslatorLike>
}

function translatorApi(): TranslatorStatic | null {
  if (typeof globalThis === 'undefined') return null
  const scope = globalThis as unknown as { Translator?: TranslatorStatic }
  return scope.Translator ?? null
}

export function isTranslatorSupported(): boolean {
  return translatorApi() !== null
}

export class SpeechToolError extends Error {
  readonly reason: 'unsupported' | 'unavailable' | 'failed'

  constructor(reason: 'unsupported' | 'unavailable' | 'failed', message: string) {
    super(message)
    this.reason = reason
  }
}

const translatorCache = new Map<string, Promise<TranslatorLike>>()

/** Splits long text on sentence boundaries so it fits the Translator API input limits. */
export function splitForTranslation(text: string, maxLength = 1200): string[] {
  if (text.length <= maxLength) return [text]
  const sentences = text.match(/[^.!?…\n]+[.!?…]*[\s\n]*/g) ?? [text]
  const chunks: string[] = []
  let current = ''

  for (const rawSentence of sentences) {
    let sentence = rawSentence
    while (sentence.length > maxLength) {
      if (current.trim()) {
        chunks.push(current.trim())
        current = ''
      }
      chunks.push(sentence.slice(0, maxLength).trim())
      sentence = sentence.slice(maxLength)
    }
    if ((current + sentence).length > maxLength && current.trim()) {
      chunks.push(current.trim())
      current = ''
    }
    current += sentence
  }
  if (current.trim()) chunks.push(current.trim())
  return chunks.length > 0 ? chunks : [text]
}

/**
 * Translates text to Ukrainian using the browser Translator API.
 * The model is downloaded on first use; `onProgress` reports 0..1 while it downloads.
 */
export async function translateToUkrainian(
  text: string,
  sourceLanguage: SpeechLangCode,
  onProgress?: (fraction: number) => void,
): Promise<string> {
  const source = sourceLanguage
  const target = TRANSLATION_TARGET
  if (source === target) return text
  const trimmed = text.trim()
  if (!trimmed) return ''

  const api = translatorApi()
  if (!api) {
    throw new SpeechToolError('unsupported', 'Цей браузер не підтримує вбудований перекладач.')
  }

  const key = `${source}>${target}`
  let pending = translatorCache.get(key)
  if (!pending) {
    try {
      const availability = await api.availability({ sourceLanguage: source, targetLanguage: target })
      if (availability === 'unavailable') {
        throw new SpeechToolError('unavailable', 'Переклад цієї мови недоступний у цьому браузері.')
      }
      pending = api.create({
        sourceLanguage: source,
        targetLanguage: target,
        monitor(monitor) {
          monitor.addEventListener('downloadprogress', (event) => {
            const loaded = typeof event.loaded === 'number' ? event.loaded : 0
            onProgress?.(Math.max(0, Math.min(1, loaded)))
          })
        },
      })
      translatorCache.set(key, pending)
      pending.catch(() => translatorCache.delete(key))
    } catch (error) {
      if (error instanceof SpeechToolError) throw error
      throw new SpeechToolError('failed', 'Не вдалося підготувати перекладач. Спробуйте ще раз.')
    }
  }

  let translator: TranslatorLike
  try {
    translator = await pending
  } catch (error) {
    translatorCache.delete(key)
    if (error instanceof SpeechToolError) throw error
    throw new SpeechToolError('failed', 'Не вдалося завантажити мовну модель перекладу. Перевірте з’єднання.')
  }

  try {
    const chunks = splitForTranslation(trimmed)
    const translated: string[] = []
    for (const chunk of chunks) translated.push((await translator.translate(chunk)).trim())
    return translated.join('\n')
  } catch {
    translatorCache.delete(key)
    throw new SpeechToolError('failed', 'Не вдалося перекласти текст. Спробуйте ще раз.')
  }
}
