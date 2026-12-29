<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import UiIcon from './UiIcon.vue'
import type { ChatMessage, MediaInfo } from '../telegram/chat'
import { downloadMessageMedia } from '../telegram/chat'
import { describeError, isSessionInvalidError } from '../telegram/errors'
import { formatBytes, formatDuration } from '../utils/format'
import {
  SPEECH_LANGUAGES,
  SpeechToolError,
  TRANSLATION_TARGET,
  canRecognizeMediaAudio,
  createSpeechRecognition,
  describeRecognitionError,
  isSpeechRecognitionSupported,
  isTranslatorSupported,
  joinSpeechParts,
  speechLanguage,
  translateToUkrainian,
  type RecognitionEventLike,
  type SpeechLangCode,
  type SpeechRecognitionLike,
} from '../utils/audioSpeech'
import { stopActiveSpeech, useSpeechSynthesis } from '../composables/useSpeechSynthesis'
import { usePlayerStore, togglePlayer, seekPlayer, getPlayerAudio, isCurrent, registerSourceUrl } from '../stores/player'

const props = defineProps<{ message: ChatMessage; peerId: string; out: boolean }>()
const emit = defineEmits<{ 'session-expired': [] }>()

const info = computed(() => props.message.media as MediaInfo)
/** Pseudo-media (geo, contact, poll) has no MIME type and nothing to download. */
const downloadable = computed(() => Boolean(info.value.mime))
const showSubtitles = computed(() => downloadable.value && info.value.canPlay && info.value.hasAudio)
const subtitlesOpen = ref(false)

type LoadState = 'idle' | 'loading' | 'ready' | 'error'
const loadState = ref<LoadState>('idle')
const progress = ref(0)
const errorText = ref('')
const objectUrl = ref('')

const rootEl = ref<HTMLElement | null>(null)
const mediaEl = ref<HTMLMediaElement | null>(null)

const percentText = computed(() =>
  progress.value > 0 && progress.value < 1 ? `${Math.round(progress.value * 100)}%` : '',
)

function clampedRatio(width: number | null, height: number | null, fallback: number): number {
  if (!width || !height) return fallback
  const ratio = width / height
  return Math.max(0.68, Math.min(1.9, ratio))
}

const photoStyle = computed(() => ({ aspectRatio: String(clampedRatio(info.value.width, info.value.height, 4 / 3)) }))
const videoStyle = computed(() => {
  if (info.value.kind !== 'video') return undefined
  return { aspectRatio: String(clampedRatio(info.value.width, info.value.height, 16 / 9)) }
})

/* ---------------- Download ---------------- */

let unmounted = false
let controller: AbortController | null = null
let loadPromise: Promise<boolean> | null = null

async function performLoad(): Promise<boolean> {
  controller = new AbortController()
  loadState.value = 'loading'
  progress.value = 0
  errorText.value = ''
  try {
    const blob = await downloadMessageMedia(props.peerId, props.message.id, {
      signal: controller.signal,
      onProgress: (loaded, total) => {
        if (unmounted || !total) return
        progress.value = Math.max(0, Math.min(1, loaded / total))
      },
    })
    if (unmounted) return false
    objectUrl.value = URL.createObjectURL(blob)
    progress.value = 1
    loadState.value = 'ready'
    if (isGlobalAudio.value) registerSourceUrl(props.message.key, objectUrl.value)
    await nextTick()
    return true
  } catch (error) {
    if (unmounted) return false
    if (controller?.signal.aborted || (error instanceof DOMException && error.name === 'AbortError')) {
      loadState.value = 'idle'
      return false
    }
    if (isSessionInvalidError(error)) emit('session-expired')
    errorText.value = describeError(error)
    loadState.value = 'error'
    return false
  }
}

function load(): Promise<boolean> {
  if (loadState.value === 'ready' && objectUrl.value) return Promise.resolve(true)
  if (loadPromise) return loadPromise
  loadPromise = performLoad().finally(() => {
    loadPromise = null
  })
  return loadPromise
}

function retry(): void {
  void load().then((ok) => {
    const kind = info.value.kind
    if (ok && mediaEl.value && (kind === 'voice' || kind === 'audio' || kind === 'video' || kind === 'videoNote')) {
      // After a failed download, start playback right away.
      void playMedia(mediaEl.value)
    }
  })
}

function handleImageError(): void {
  errorText.value = 'Не вдалося показати зображення.'
  loadState.value = 'error'
}

/* Auto-load photos as they approach the viewport. */
let observer: IntersectionObserver | null = null
onMounted(() => {
  if (!downloadable.value || info.value.kind !== 'photo' || !rootEl.value) return
  if (typeof IntersectionObserver === 'undefined') {
    void load()
    return
  }
  observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((entry) => entry.isIntersecting)) {
        observer?.disconnect()
        observer = null
        void load()
      }
    },
    { rootMargin: '300px 0px' },
  )
  observer.observe(rootEl.value)
})

/* ---------------- Playback ---------------- */

const playingLocal = ref(false)
const currentTimeLocal = ref(0)
const durationLocal = ref(0)
const player = usePlayerStore()
const isGlobalAudio = computed(() => info.value.kind === 'voice' || info.value.kind === 'audio')
const isCurrentPlayer = computed(() => isGlobalAudio.value && isCurrent(props.message.key))
const playing = computed({
  get: () => isCurrentPlayer.value ? player.playing : playingLocal.value,
  set: (v: boolean) => { if (!isCurrentPlayer.value) playingLocal.value = v }
})
const currentTime = computed({
  get: () => isCurrentPlayer.value ? player.currentTime : currentTimeLocal.value,
  set: (v: number) => { if (isCurrentPlayer.value) { /* store owns */ } else currentTimeLocal.value = v }
})
const duration = computed({
  get: () => isCurrentPlayer.value && player.duration > 0 ? player.duration : durationLocal.value,
  set: (v: number) => { durationLocal.value = v }
})

watch(
  info,
  () => {
    durationLocal.value = info.value.duration ?? 0
  },
  { immediate: true },
)

const progressPercent = computed(() => {
  if (!duration.value) return 0
  return Math.max(0, Math.min(100, (currentTime.value / duration.value) * 100))
})
const rangeMax = computed(() => Math.max(duration.value || 0, 0.1))
const playLabel = computed(() => {
  if (loadState.value === 'loading') return 'Завантажуємо…'
  return playing.value ? 'Пауза' : 'Відтворити'
})
const noteTimeLabel = computed(() => {
  const shown = playing.value || currentTime.value > 0 ? currentTime.value : duration.value
  return formatDuration(shown)
})

async function playMedia(el: HTMLMediaElement): Promise<void> {
  try {
    await el.play()
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') return
    errorText.value = 'Не вдалося відтворити вкладення. Спробуйте ще раз.'
  }
}

async function loadAndPlay(): Promise<void> {
  const ok = await load()
  if (!ok || unmounted) return
  await nextTick()
  const el = mediaEl.value
  if (!el || info.value.kind === 'gif') return
  el.currentTime = 0
  await playMedia(el)
}

async function togglePlay(): Promise<void> {
  if (isGlobalAudio.value) {
    if (loadState.value !== 'ready' || !objectUrl.value) {
      const ok = await load()
      if (!ok || !objectUrl.value) return
    }
    await togglePlayer({
      key: props.message.key,
      peerId: props.peerId,
      messageId: props.message.id,
      url: objectUrl.value,
      kind: info.value.kind as any,
      title: info.value.fileName || info.value.label || 'Аудіо',
      duration: info.value.duration,
    })
    return
  }
  const el = mediaEl.value
  if (playingLocal.value && el) {
    el.pause()
    return
  }
  if (loadState.value !== 'ready' || !el) {
    await loadAndPlay()
    return
  }
  if (el.ended || (Number.isFinite(el.duration) && el.duration > 0 && el.currentTime >= el.duration - 0.05)) {
    el.currentTime = 0
  }
  await playMedia(el)
}

function handleVideoClick(): void {
  if (info.value.kind === 'videoNote') void togglePlay()
}

function handleMetadata(): void {
  const el = mediaEl.value
  if (!el) return
  if (Number.isFinite(el.duration) && el.duration > 0) durationLocal.value = el.duration
}

function handleTimeUpdate(): void {
  if (mediaEl.value) currentTimeLocal.value = mediaEl.value.currentTime
}

function handlePlay(): void {
  playingLocal.value = true
  errorText.value = ''
}

function handlePause(): void {
  playingLocal.value = false
  if (transcribing.value) stopRecognitionGracefully()
}

function handleEnded(): void {
  playingLocal.value = false
  if (mediaEl.value) currentTimeLocal.value = mediaEl.value.currentTime
  if (transcribing.value) stopRecognitionGracefully()
}

function handleMediaError(): void {
  playing.value = false
  if (loadState.value === 'ready' && !errorText.value) {
    errorText.value = 'Не вдалося відтворити вкладення в цьому браузері.'
  }
}

function seek(event: Event): void {
  const value = Number((event.target as HTMLInputElement).value)
  if (isCurrentPlayer.value) {
    seekPlayer(value)
    return
  }
  currentTimeLocal.value = value
  if (mediaEl.value && loadState.value === 'ready') mediaEl.value.currentTime = value
}

/* ---------------- Browser speech-to-text + translation ---------------- */

const langCode = ref<SpeechLangCode>('uk')
const transcribing = ref(false)
const transcriptError = ref('')
const originalText = ref('')
const translating = ref(false)
const translationProgress = ref(0)
const translationText = ref('')
const translationError = ref('')

const originalEl = ref<HTMLElement | null>(null)
const translationEl = ref<HTMLElement | null>(null)
const originalSpeech = useSpeechSynthesis(originalEl, {
  lang: () => speechLanguage(langCode.value).speechLang,
})
const translationSpeech = useSpeechSynthesis(translationEl, { lang: () => 'uk-UA' })

let recognition: SpeechRecognitionLike | null = null
let recognitionErrorCode: string | null = null
let translationSeq = 0

let audioContext: AudioContext | null = null
let graphSource: MediaElementAudioSourceNode | null = null
let graphDestination: MediaStreamAudioDestinationNode | null = null

function ensureAudioGraph(el: HTMLMediaElement): MediaStreamTrack {
  if (!audioContext) {
    audioContext = new AudioContext()
    graphSource = audioContext.createMediaElementSource(el)
    graphDestination = audioContext.createMediaStreamDestination()
    graphSource.connect(audioContext.destination)
    graphSource.connect(graphDestination)
  }
  void audioContext.resume()
  const track = graphDestination?.stream.getAudioTracks()[0]
  if (!track) throw new Error('Audio track is unavailable')
  return track
}

function closeAudioGraph(): void {
  try {
    graphSource?.disconnect()
    graphDestination?.disconnect()
  } catch {
    // ignore disconnect errors
  }
  graphSource = null
  graphDestination = null
  if (audioContext) {
    const ctx = audioContext
    audioContext = null
    void ctx.close().catch(() => undefined)
  }
}

function stopRecognitionGracefully(): void {
  if (!recognition) return
  try {
    recognition.stop()
  } catch {
    // already stopped
  }
}

function resetTranscript(): void {
  translationSeq += 1
  originalText.value = ''
  translationText.value = ''
  translationError.value = ''
  transcriptError.value = ''
  translating.value = false
  translationProgress.value = 0
  recognitionErrorCode = null
}

async function runTranslation(): Promise<void> {
  const seq = ++translationSeq
  translationText.value = ''
  translationError.value = ''
  translationProgress.value = 0
  const source = langCode.value
  if (source === TRANSLATION_TARGET) {
    translating.value = false
    return
  }
  if (!isTranslatorSupported()) {
    translationError.value = 'Цей браузер не підтримує вбудований переклад. Відкрийте чат у Chrome або Edge.'
    return
  }
  translating.value = true
  try {
    const result = await translateToUkrainian(originalText.value, source, (fraction) => {
      if (seq === translationSeq) translationProgress.value = fraction
    })
    if (unmounted || seq !== translationSeq) return
    translationText.value = result
  } catch (error) {
    if (unmounted || seq !== translationSeq) return
    translationError.value =
      error instanceof SpeechToolError ? error.message : 'Не вдалося перекласти текст. Спробуйте ще раз.'
  } finally {
    if (seq === translationSeq) translating.value = false
  }
}

async function toggleTranscription(): Promise<void> {
  if (transcribing.value) {
    if (mediaEl.value && !mediaEl.value.paused) mediaEl.value.pause()
    stopRecognitionGracefully()
    return
  }
  if (!showSubtitles.value) return

  stopActiveSpeech()

  if (!isSpeechRecognitionSupported() || !canRecognizeMediaAudio()) {
    resetTranscript()
    transcriptError.value =
      'Розпізнавання мовлення з аудіо- чи відеоповідомлення підтримується в Chrome або Edge на комп’ютері.'
    return
  }

  const ok = await load()
  if (!ok || unmounted) return
  await nextTick()
  const el = isGlobalAudio.value ? getPlayerAudio() : mediaEl.value
  if (!el) return

  let track: MediaStreamTrack
  try {
    track = ensureAudioGraph(el)
  } catch {
    transcriptError.value = 'Не вдалося підготувати звук повідомлення для розпізнавання.'
    return
  }

  const rec = createSpeechRecognition()
  if (!rec) {
    transcriptError.value = 'Цей браузер не підтримує розпізнавання мовлення.'
    return
  }

  resetTranscript()
  let finalText = ''
  rec.lang = speechLanguage(langCode.value).recognitionLang
  rec.continuous = true
  rec.interimResults = true
  rec.maxAlternatives = 1

  rec.onresult = (event: RecognitionEventLike) => {
    const finals: string[] = []
    let interim = ''
    for (let index = 0; index < event.results.length; index += 1) {
      const result = event.results[index]
      if (!result) continue
      const text = result[0]?.transcript ?? ''
      if (result.isFinal) finals.push(text)
      else interim = joinSpeechParts([interim, text])
    }
    finalText = joinSpeechParts(finals)
    originalText.value = joinSpeechParts([finalText, interim])
  }

  rec.onerror = (event) => {
    const code = event.error
    if (!code || code === 'aborted') return
    if (code === 'no-speech' && originalText.value) return
    recognitionErrorCode = code
    transcriptError.value = describeRecognitionError(code)
  }

  rec.onend = () => {
    if (recognition === rec) recognition = null
    transcribing.value = false
    if (unmounted) return
    if (originalText.value) {
      if (recognitionErrorCode === 'no-speech') transcriptError.value = ''
      void runTranslation()
    }
  }

  recognition = rec
  try {
    if (!isGlobalAudio.value) el.currentTime = 0
    const playAttempt = el.play()
    rec.start(track)
    await playAttempt.catch((error: unknown) => {
      if (!(error instanceof DOMException && error.name === 'AbortError')) throw error
    })
  } catch (error) {
    try {
      rec.abort()
    } catch {
      // ignore abort errors
    }
    if (recognition === rec) recognition = null
    transcribing.value = false
    el.pause()
    const unsupported = error instanceof DOMException && (error.name === 'NotSupportedError' || error.name === 'TypeError')
    transcriptError.value = unsupported
      ? 'Цей браузер не вміє розпізнавати мовлення з аудіофайлу. Відкрийте чат у Chrome або Edge на комп’ютері.'
      : 'Не вдалося запустити розпізнавання мовлення. Спробуйте ще раз.'
    return
  }
  transcribing.value = true
}

function toggleOriginalSpeech(): void {
  if (!originalSpeech.speaking.value) {
    translationSpeech.stop()
    mediaEl.value?.pause()
  }
  originalSpeech.toggle()
}

function toggleTranslationSpeech(): void {
  if (!translationSpeech.speaking.value) {
    originalSpeech.stop()
    mediaEl.value?.pause()
  }
  translationSpeech.toggle()
}

const languageOptions = SPEECH_LANGUAGES
const targetLanguage = TRANSLATION_TARGET

watch(langCode, () => {
  originalSpeech.stop()
  translationSpeech.stop()
  if (transcribing.value) return
  resetTranscript()
})

watch(originalText, () => originalSpeech.stop())
watch(translationText, () => translationSpeech.stop())

onBeforeUnmount(() => {
  unmounted = true
  observer?.disconnect()
  observer = null
  controller?.abort()
  if (recognition) {
    try {
      recognition.abort()
    } catch {
      // ignore
    }
    recognition = null
  }
  originalSpeech.stop()
  translationSpeech.stop()
  closeAudioGraph()
  if (objectUrl.value) URL.revokeObjectURL(objectUrl.value)
})
</script>

<template>
  <div ref="rootEl" class="media" :class="[`media--${info.kind}`, { 'media--out': out }]">
    <!-- Geo / contact / poll / dice / story: informational cards without a downloadable file -->
    <div v-if="!downloadable" class="media-static">
      <span class="media-static__icon" aria-hidden="true"><UiIcon name="info" :size="20" /></span>
      <span class="media-static__text">
        <span class="media-static__label">{{ info.label }}</span>
        <span v-if="info.fileName" class="media-static__detail">{{ info.fileName }}</span>
      </span>
    </div>

    <!-- Photos (auto-loaded near the viewport) -->
    <template v-else-if="info.kind === 'photo' || (info.isImage && info.kind !== 'sticker' && info.kind !== 'file')">
      <div v-if="loadState === 'ready' && objectUrl" class="media-image-wrap" :style="photoStyle">
        <img
          class="media-image"
          :src="objectUrl"
          :alt="info.label"
          decoding="async"
          @error="handleImageError"
        />
      </div>
      <button
        v-else-if="loadState === 'error'"
        class="media-placeholder media-placeholder--photo"
        type="button"
        :style="photoStyle"
        @click="retry"
      >
        <UiIcon name="alert" :size="24" />
        <span class="media-placeholder__label">{{ errorText || 'Не вдалося завантажити фото' }} · Повторити</span>
      </button>
      <button
        v-else
        class="media-placeholder media-placeholder--photo"
        type="button"
        :style="photoStyle"
        :disabled="loadState === 'loading'"
        :aria-label="`Завантажити: ${info.label}`"
        @click="load"
      >
        <span v-if="loadState === 'loading'" class="spinner spinner--blue" aria-hidden="true"></span>
        <UiIcon v-else name="image" :size="28" />
        <span class="media-placeholder__label">
          {{ loadState === 'loading' ? `Завантажуємо… ${percentText}` : info.label }}
        </span>
      </button>
    </template>

    <!-- Voice / audio messages -->
    <template v-else-if="info.kind === 'voice' || info.kind === 'audio'">
      <div class="voice-player" :class="{ 'voice-player--out': out }">
        <button
          class="voice-player__play"
          type="button"
          :aria-label="playLabel"
          :disabled="loadState === 'loading'"
          @click="togglePlay"
        >
          <span
            v-if="loadState === 'loading'"
            class="spinner"
            :class="out ? 'spinner--on-blue' : 'spinner--blue'"
            aria-hidden="true"
          ></span>
          <span v-else-if="loadState === 'error'" class="voice-player__retry" aria-hidden="true">!</span>
          <UiIcon v-else :name="playing ? 'pause' : 'play'" :size="20" />
        </button>

        <div class="voice-player__main">
          <span v-if="info.kind === 'audio' && info.fileName" class="voice-player__title">{{ info.fileName }}</span>
          <input
            class="voice-player__range"
            type="range"
            min="0"
            :max="rangeMax"
            step="0.05"
            :value="currentTime"
            :disabled="loadState !== 'ready'"
            :style="{ '--progress': `${progressPercent}%` }"
            aria-label="Позиція відтворення"
            @input="seek"
          />
          <div class="voice-player__meta">
            <span>{{ formatDuration(currentTime) }}</span>
            <span v-if="info.kind === 'voice' && info.label">{{ info.label }}</span>
            <span>{{ formatDuration(duration) }}</span>
          </div>
        </div>

        <audio
          v-if="!isGlobalAudio"
          ref="mediaEl"
          :src="objectUrl || undefined"
          preload="metadata"
          @loadedmetadata="handleMetadata"
          @durationchange="handleMetadata"
          @timeupdate="handleTimeUpdate"
          @play="handlePlay"
          @pause="handlePause"
          @ended="handleEnded"
          @error="handleMediaError"
        ></audio>
      </div>
      <p v-if="errorText && showSubtitles" class="media-error media-error--inline" role="alert">
        {{ errorText }}
        <button v-if="loadState === 'error'" type="button" class="media-error__retry" @click="retry">Повторити</button>
      </p>
    </template>

    <!-- Video, round video notes and GIFs -->
    <template v-else-if="info.kind === 'video' || info.kind === 'videoNote' || info.kind === 'gif'">
      <div
        v-if="loadState === 'ready' && objectUrl"
        class="video-wrap"
        :class="{
          'video-wrap--note': info.kind === 'videoNote',
          'video-wrap--gif': info.kind === 'gif',
        }"
        :style="videoStyle"
      >
        <video
          ref="mediaEl"
          :src="objectUrl"
          :controls="info.kind === 'video'"
          playsinline
          :loop="info.kind === 'gif'"
          :muted="info.kind === 'gif'"
          :autoplay="info.kind === 'gif'"
          preload="metadata"
          @loadedmetadata="handleMetadata"
          @durationchange="handleMetadata"
          @timeupdate="handleTimeUpdate"
          @play="handlePlay"
          @pause="handlePause"
          @ended="handleEnded"
          @error="handleMediaError"
          @click="handleVideoClick"
        ></video>
        <template v-if="info.kind === 'videoNote'">
          <button
            class="video-note-btn"
            type="button"
            :aria-label="playing ? 'Пауза' : 'Відтворити відеоповідомлення'"
            @click.stop="togglePlay"
          >
            <UiIcon :name="playing ? 'pause' : 'play'" :size="22" />
          </button>
          <span class="video-note-time">{{ noteTimeLabel }}</span>
        </template>
      </div>

      <button
        v-else-if="loadState === 'error'"
        class="media-placeholder media-placeholder--video"
        :class="{ 'media-placeholder--note': info.kind === 'videoNote' }"
        type="button"
        :style="videoStyle"
        @click="retry"
      >
        <UiIcon name="alert" :size="24" />
        <span class="media-placeholder__label">{{ errorText || 'Не вдалося завантажити відео' }} · Повторити</span>
      </button>

      <button
        v-else
        class="media-placeholder media-placeholder--video"
        :class="{ 'media-placeholder--note': info.kind === 'videoNote' }"
        type="button"
        :style="videoStyle"
        :disabled="loadState === 'loading'"
        :aria-label="`Відтворити: ${info.label}`"
        @click="loadAndPlay"
      >
        <span v-if="loadState === 'loading'" class="spinner spinner--blue" aria-hidden="true"></span>
        <span v-else class="media-placeholder__play" aria-hidden="true"><UiIcon name="play" :size="24" /></span>
        <span class="media-placeholder__label">
          {{ loadState === 'loading' ? `Завантажуємо… ${percentText}` : info.label }}
          <template v-if="info.kind !== 'gif' && info.duration"> · {{ formatDuration(info.duration) }}</template>
        </span>
      </button>
    </template>

    <!-- Documents, stickers and other files -->
    <template v-else>
      <div class="media-card">
        <span class="media-card__icon" aria-hidden="true">
          <UiIcon :name="info.isImage ? 'image' : 'file'" :size="20" />
        </span>
        <span class="media-card__text">
          <span class="media-card__name">{{ info.fileName || info.label }}</span>
          <span class="media-card__meta">
            {{ info.label }}<template v-if="info.size"> · {{ formatBytes(info.size) }}</template>
          </span>
        </span>
        <a
          v-if="loadState === 'ready' && objectUrl"
          class="media-card__btn"
          :href="objectUrl"
          :download="info.fileName || 'file'"
        >
          Зберегти
        </a>
        <button
          v-else
          class="media-card__btn"
          type="button"
          :disabled="loadState === 'loading'"
          @click="load"
        >
          {{
            loadState === 'loading'
              ? percentText || '…'
              : loadState === 'error'
                ? 'Повторити'
                : 'Завантажити'
          }}
        </button>
      </div>
      <p v-if="errorText && loadState === 'error'" class="media-error media-error--inline" role="alert">
        {{ errorText }}
      </p>
      <div v-if="loadState === 'ready' && objectUrl && info.isImage" class="media-file-preview">
        <img :src="objectUrl" :alt="info.fileName || info.label" decoding="async" />
      </div>
      <div
        v-if="info.kind === 'sticker' && loadState === 'ready' && objectUrl && info.mime === 'video/webm'"
        class="media-file-preview"
      >
        <video :src="objectUrl" autoplay loop muted playsinline></video>
      </div>
    </template>

    <!-- Subtitles: browser speech-to-text + translation, read aloud with word highlighting -->
    <div v-if="showSubtitles && !subtitlesOpen" class="subtitles-toggle">
      <button class="subtitles-toggle__btn" type="button" title="Розпізнати мовлення / субтитри" aria-label="Відкрити розпізнавання мовлення" @click="subtitlesOpen = true">
        <UiIcon name="mic" :size="16" />
        <span>Розпізнати мовлення</span>
      </button>
    </div>
    <section v-else-if="showSubtitles && subtitlesOpen" class="subtitles" aria-label="Субтитри повідомлення">
      <div class="subtitles__bar">
        <label class="subtitles__lang">
          <span class="visually-hidden">Мова для розпізнавання</span>
          <select v-model="langCode" class="subtitles__select" :disabled="transcribing">
            <option v-for="language in languageOptions" :key="language.code" :value="language.code">
              {{ language.label }}
            </option>
          </select>
        </label>
        <div class="subtitles__bar-actions">
          <button class="subtitles__action" type="button" @click="toggleTranscription">
            <span v-if="transcribing" class="spinner spinner--blue" aria-hidden="true"></span>
            <UiIcon v-else name="subtitles" :size="15" />
            {{ transcribing ? 'Зупинити' : (originalText ? 'Розпізнати ще раз' : 'Розпізнати мову') }}
          </button>
          <button class="subtitles__close" type="button" aria-label="Сховати" title="Сховати" @click="subtitlesOpen = false">
            <UiIcon name="x" :size="15" />
          </button>
        </div>
      </div>

      <div v-if="transcriptError || transcribing || originalText" class="subtitles__body" aria-live="polite">
        <p v-if="transcriptError" class="subtitles__error" role="alert">{{ transcriptError }}</p>

        <div v-if="originalText || transcribing || transcriptError" class="subtitles__block">
          <div class="subtitles__head">
            <span class="subtitles__label">{{ transcribing ? 'Слухаємо аудіо…' : 'Оригінал' }}</span>
            <button
              class="subtitles__speak"
              type="button"
              :disabled="!originalText"
              :aria-label="originalSpeech.speaking.value ? 'Зупинити озвучення оригіналу' : 'Озвучити оригінал'"
              :aria-pressed="originalSpeech.speaking.value"
              :title="originalSpeech.speaking.value ? 'Зупинити озвучення' : 'Озвучити текст'"
              @click="toggleOriginalSpeech"
            >
              <UiIcon :name="originalSpeech.speaking.value ? 'volume-x' : 'volume'" :size="16" />
            </button>
          </div>
          <p
            ref="originalEl"
            class="subtitles__text"
            :class="{ 'subtitles__text--interim': transcribing && !originalText }"
          >
            {{ originalText || (transcribing ? '…' : '') }}
          </p>
          <p v-if="originalSpeech.error.value" class="subtitles__hint">{{ originalSpeech.error.value }}</p>
        </div>

        <div v-if="langCode !== targetLanguage && (originalText || transcribing)" class="subtitles__block">
          <div class="subtitles__head">
            <span class="subtitles__label">Переклад українською</span>
            <button
              class="subtitles__speak"
              type="button"
              :disabled="!translationText"
              :aria-label="
                translationSpeech.speaking.value
                  ? 'Зупинити озвучення перекладу'
                  : 'Озвучити переклад українською'
              "
              :aria-pressed="translationSpeech.speaking.value"
              :title="translationSpeech.speaking.value ? 'Зупинити озвучення' : 'Озвучити текст'"
              @click="toggleTranslationSpeech"
            >
              <UiIcon :name="translationSpeech.speaking.value ? 'volume-x' : 'volume'" :size="16" />
            </button>
          </div>
          <p v-if="translating" class="subtitles__hint">
            <span class="spinner spinner--blue" aria-hidden="true"></span>
            {{
              translationProgress > 0 && translationProgress < 1
                ? `Завантажуємо модель перекладу… ${Math.round(translationProgress * 100)}%`
                : 'Перекладаємо…'
            }}
          </p>
          <p v-else-if="translationError" class="subtitles__error" role="alert">{{ translationError }}</p>
          <p v-else-if="translationText" ref="translationEl" class="subtitles__text">{{ translationText }}</p>
          <p v-if="translationSpeech.error.value" class="subtitles__hint">{{ translationSpeech.error.value }}</p>
        </div>
      </div>
    </section>
  </div>
</template>

<style scoped>
.media {
  display: flex;
  flex-direction: column;
  gap: 8px;
  min-width: 0;
}

.media--photo,
.media--video {
  width: min(360px, 72vw);
}

.media--voice,
.media--audio {
  width: min(336px, 72vw);
}

.media--videoNote {
  width: fit-content;
}

.media--file,
.media--sticker {
  width: min(300px, 68vw);
}

/* ---------- Static pseudo-media ---------- */

.media-static {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 11px;
  border-radius: 12px;
  background: rgba(42, 171, 238, 0.1);
  text-align: left;
  min-width: 170px;
}

.media--out .media-static {
  background: rgba(255, 255, 255, 0.16);
}

.media-static__icon {
  display: grid;
  place-items: center;
  flex: none;
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: rgba(255, 255, 255, 0.65);
  color: var(--tg-blue-deep);
}

.media--out .media-static__icon {
  background: rgba(255, 255, 255, 0.2);
  color: #fff;
}

.media-static__text {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.media-static__label {
  font-size: 13.5px;
  font-weight: 600;
}

.media-static__detail {
  font-size: 12.5px;
  opacity: 0.8;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* ---------- Placeholders ---------- */

.media-placeholder {
  position: relative;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  width: 100%;
  padding: 14px;
  border: 0;
  border-radius: 13px;
  color: #16679f;
  background:
    radial-gradient(120% 90% at 15% 10%, rgba(255, 255, 255, 0.9) 0%, transparent 55%),
    linear-gradient(145deg, #e8f5fe 0%, #d4ebfb 100%);
  overflow: hidden;
  transition:
    filter 0.15s ease,
    transform 0.1s ease;
}

.media-placeholder:hover:not(:disabled) {
  filter: brightness(1.025);
}

.media-placeholder:active:not(:disabled) {
  transform: scale(0.995);
}

.media-placeholder:focus-visible {
  outline: 3px solid rgba(42, 171, 238, 0.42);
  outline-offset: 2px;
}

.media-placeholder:disabled {
  cursor: progress;
}

.media-placeholder--photo {
  max-height: 420px;
  min-height: 130px;
}

.media-placeholder--video {
  aspect-ratio: 16 / 9;
  max-height: 380px;
}

.media-placeholder--note {
  width: 190px;
  height: 190px;
  aspect-ratio: auto;
  border-radius: 50%;
}

.media-placeholder__play {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  color: #fff;
  background: linear-gradient(180deg, #3bb5f4 0%, #219ce2 100%);
  box-shadow: 0 10px 20px -10px rgba(21, 130, 205, 0.9);
}

.media-placeholder__label {
  font-size: 12.5px;
  font-weight: 600;
  line-height: 1.35;
  text-align: center;
}

/* ---------- Images & video ---------- */

.media-image-wrap {
  width: 100%;
  border-radius: 13px;
  overflow: hidden;
  background: #dfeefb;
}

.media-image {
  display: block;
  width: 100%;
  height: auto;
  max-height: 420px;
  object-fit: cover;
}

.video-wrap {
  position: relative;
  width: 100%;
  border-radius: 13px;
  overflow: hidden;
  background: #0d1b2a;
}

.video-wrap video {
  display: block;
  width: 100%;
  height: 100%;
  max-height: 380px;
  object-fit: contain;
  background: #0d1b2a;
}

.video-wrap--note {
  width: 190px;
  height: 190px;
  border-radius: 50%;
  box-shadow: 0 0 0 3px rgba(255, 255, 255, 0.75);
  cursor: pointer;
}

.video-wrap--note video {
  border-radius: 50%;
  object-fit: cover;
  cursor: pointer;
}

.video-wrap--gif video {
  max-height: 320px;
  cursor: default;
}

.video-note-btn {
  position: absolute;
  left: 50%;
  top: 50%;
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  margin: -24px 0 0 -24px;
  border: 0;
  border-radius: 50%;
  color: #fff;
  background: rgba(13, 27, 42, 0.55);
  backdrop-filter: blur(4px);
  opacity: 0;
  transition: opacity 0.15s ease;
}

.video-wrap--note:hover .video-note-btn,
.video-wrap--note:focus-within .video-note-btn {
  opacity: 1;
}

.video-note-btn:focus-visible {
  opacity: 1;
  outline: 3px solid rgba(255, 255, 255, 0.75);
  outline-offset: 2px;
}

@media (hover: none) {
  .video-note-btn {
    opacity: 1;
  }
}

.video-note-time {
  position: absolute;
  left: 50%;
  bottom: 12px;
  translate: -50% 0;
  padding: 2px 8px;
  border-radius: 999px;
  color: #fff;
  background: rgba(13, 27, 42, 0.55);
  font-size: 11.5px;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
  pointer-events: none;
}

/* ---------- Voice / audio player ---------- */

.voice-player {
  --vp-accent: var(--tg-blue);
  --vp-track: rgba(21, 37, 54, 0.16);
  display: flex;
  align-items: center;
  gap: 11px;
  width: 100%;
  color: var(--ink);
}

.voice-player--out {
  --vp-accent: #ffffff;
  --vp-track: rgba(255, 255, 255, 0.34);
  color: #fff;
}

.voice-player__play {
  flex: none;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: 50%;
  color: #fff;
  background: linear-gradient(180deg, #3bb5f4 0%, #219ce2 100%);
  box-shadow: 0 8px 16px -8px rgba(21, 130, 205, 0.85);
  transition: transform 0.1s ease;
}

.voice-player--out .voice-player__play {
  color: var(--tg-blue-deep);
  background: #fff;
  box-shadow: none;
}

.voice-player__play:active:not(:disabled) {
  transform: scale(0.95);
}

.voice-player__play:focus-visible {
  outline: 3px solid rgba(42, 171, 238, 0.45);
  outline-offset: 2px;
}

.voice-player--out .voice-player__play:focus-visible {
  outline-color: rgba(255, 255, 255, 0.85);
}

.voice-player__play:disabled {
  cursor: progress;
}

.voice-player__retry {
  font-size: 19px;
  font-weight: 800;
  line-height: 1;
}

.voice-player__main {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 5px;
  min-width: 0;
}

.voice-player__title {
  font-size: 12.5px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.voice-player__range {
  appearance: none;
  -webkit-appearance: none;
  width: 100%;
  height: 4px;
  margin: 4px 0;
  border-radius: 999px;
  background: linear-gradient(
    to right,
    var(--vp-accent) 0 var(--progress, 0%),
    var(--vp-track) var(--progress, 0%) 100%
  );
  cursor: pointer;
}

.voice-player__range:disabled {
  cursor: default;
  opacity: 0.7;
}

.voice-player__range::-webkit-slider-thumb {
  appearance: none;
  -webkit-appearance: none;
  width: 12px;
  height: 12px;
  border: 0;
  border-radius: 50%;
  background: var(--vp-accent);
  box-shadow: 0 0 0 3px color-mix(in srgb, var(--vp-accent) 24%, transparent);
}

.voice-player__range::-moz-range-thumb {
  width: 12px;
  height: 12px;
  border: 0;
  border-radius: 50%;
  background: var(--vp-accent);
}

.voice-player__range:focus-visible {
  outline: 2px solid var(--vp-accent);
  outline-offset: 5px;
}

.voice-player__meta {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 11px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  opacity: 0.78;
}

.voice-player__meta span:nth-child(2) {
  flex: 1;
  text-align: center;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  opacity: 0.85;
}

/* ---------- File cards ---------- */

.media-card {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 10px;
  border-radius: 13px;
  background: rgba(42, 171, 238, 0.09);
  text-align: left;
}

.media--out .media-card {
  background: rgba(255, 255, 255, 0.16);
}

.media-card__icon {
  display: grid;
  place-items: center;
  flex: none;
  width: 38px;
  height: 38px;
  border-radius: 11px;
  color: var(--tg-blue-deep);
  background: rgba(255, 255, 255, 0.72);
}

.media--out .media-card__icon {
  color: #fff;
  background: rgba(255, 255, 255, 0.2);
}

.media-card__text {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.media-card__name {
  font-size: 13px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.media-card__meta {
  font-size: 11.5px;
  opacity: 0.76;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.media-card__btn {
  flex: none;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-height: 32px;
  padding: 0 11px;
  border: 0;
  border-radius: 9px;
  font-size: 12px;
  font-weight: 600;
  text-decoration: none;
  color: #16679f;
  background: rgba(255, 255, 255, 0.86);
  transition: background-color 0.15s ease;
}

.media-card__btn:hover:not(:disabled) {
  background: #fff;
}

.media-card__btn:focus-visible {
  outline: 2px solid rgba(42, 171, 238, 0.55);
  outline-offset: 2px;
}

.media-card__btn:disabled {
  cursor: progress;
  opacity: 0.8;
}

.media--out .media-card__btn {
  color: #0f5c9e;
}

.media-file-preview {
  border-radius: 12px;
  overflow: hidden;
  background: rgba(13, 27, 42, 0.06);
}

.media-file-preview img,
.media-file-preview video {
  display: block;
  width: 100%;
  max-height: 320px;
  object-fit: contain;
}

.media-file-preview video {
  max-height: 160px;
  margin: 0 auto;
}

.media-error {
  margin: 0;
  font-size: 12px;
  line-height: 1.4;
  text-align: left;
}

.media-error--inline {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  padding: 7px 9px;
  border-radius: 9px;
  color: #8f2a22;
  background: #fdeeec;
}

.media-error__retry {
  border: 0;
  padding: 0;
  background: none;
  color: #0f6fc0;
  font-weight: 600;
  font-size: 12px;
  text-decoration: underline;
}

.media-error__retry:focus-visible {
  outline: 2px solid rgba(42, 171, 238, 0.55);
  outline-offset: 2px;
}

/* ---------- Subtitles ---------- */

.subtitles-toggle { display: flex; }
.subtitles-toggle__btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 32px;
  padding: 0 10px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--surface);
  color: var(--ink-soft);
  font-size: 12px;
  font-weight: 600;
}
.subtitles-toggle__btn:hover { background: var(--surface-hover); color: var(--ink); }
.subtitles__bar-actions { display: inline-flex; align-items: center; gap: 6px; }
.subtitles__close {
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--muted);
}
.subtitles__close:hover { background: var(--surface-3); color: var(--ink); }
.subtitles {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 9px 10px;
  border-radius: 13px;
  background: rgba(255, 255, 255, 0.94);
  color: var(--ink);
  box-shadow: 0 2px 8px rgba(15, 73, 128, 0.08);
  text-align: left;
}

.subtitles__bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  flex-wrap: wrap;
}

.subtitles__lang {
  display: inline-flex;
  align-items: center;
}

.subtitles__select {
  height: 30px;
  max-width: 128px;
  padding: 0 24px 0 9px;
  border: 1px solid #d5e5f4;
  border-radius: 9px;
  background-color: #f5f9fd;
  color: var(--ink-soft);
  font-size: 12px;
  font-weight: 600;
  cursor: pointer;
  appearance: none;
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='12' height='12' viewBox='0 0 24 24' fill='none' stroke='%237d8fa3' stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 7px center;
}

.subtitles__select:focus-visible {
  outline: 2px solid rgba(42, 171, 238, 0.55);
  outline-offset: 1px;
}

.subtitles__select:disabled {
  opacity: 0.65;
  cursor: default;
}

.subtitles__action {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 32px;
  padding: 0 11px;
  border: 0;
  border-radius: 9px;
  color: #fff;
  background: linear-gradient(180deg, #38b3f3 0%, #219ce2 100%);
  font-size: 12px;
  font-weight: 600;
  white-space: nowrap;
  transition: filter 0.15s ease;
}

.subtitles__action:hover {
  filter: brightness(1.05);
}

.subtitles__action:focus-visible {
  outline: 3px solid rgba(42, 171, 238, 0.4);
  outline-offset: 2px;
}

.subtitles__action .spinner {
  width: 13px;
  height: 13px;
  border-width: 2px;
  border-color: rgba(255, 255, 255, 0.45);
  border-top-color: #fff;
}

.subtitles__body {
  display: flex;
  flex-direction: column;
  gap: 9px;
  padding-top: 8px;
  border-top: 1px solid #e6eff8;
}

.subtitles__block {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.subtitles__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.subtitles__label {
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.03em;
  text-transform: uppercase;
  color: #7a8ea3;
}

.subtitles__speak {
  display: grid;
  place-items: center;
  flex: none;
  width: 28px;
  height: 28px;
  border: 0;
  border-radius: 8px;
  color: #16679f;
  background: #eaf5fd;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}

.subtitles__speak:hover:not(:disabled) {
  background: #d9edfc;
}

.subtitles__speak[aria-pressed='true'] {
  color: #fff;
  background: var(--tg-blue-dark);
}

.subtitles__speak:disabled {
  opacity: 0.4;
  cursor: default;
}

.subtitles__speak:focus-visible {
  outline: 2px solid rgba(42, 171, 238, 0.55);
  outline-offset: 2px;
}

.subtitles__text {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.5;
  color: var(--ink);
  white-space: pre-wrap;
  overflow-wrap: anywhere;
}

.subtitles__text--interim {
  color: var(--muted);
}

.subtitles__hint {
  display: flex;
  align-items: center;
  gap: 7px;
  margin: 0;
  font-size: 12.5px;
  line-height: 1.4;
  color: var(--ink-soft);
}

.subtitles__hint .spinner {
  width: 13px;
  height: 13px;
  border-width: 2px;
}

.subtitles__error {
  margin: 0;
  font-size: 12.5px;
  line-height: 1.45;
  color: #8f2a22;
}
</style>
