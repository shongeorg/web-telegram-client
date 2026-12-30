<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import UiIcon from './UiIcon.vue'
import {
  BACKGROUND_PATTERNS,
  BACKGROUND_PRESETS,
  backgroundState,
  buildBackgroundSvg,
  buildBackgroundSvgInner,
  randomizeBackground,
  resetBackground,
  setBackgroundAnimate,
  setBackgroundColor,
  setBackgroundEnabled,
  setBackgroundIconMode,
  setBackgroundPattern,
  setBackgroundPreset,
  shuffleBackgroundColors,
  updateBackgroundNumber,
} from '../stores/background'

const emit = defineEmits<{ close: [] }>()

const showChat = ref(true)
const pngFormat = ref<'desktop' | 'mobile'>('desktop')
const toast = ref('')
let toastTimer: number | null = null
let rafId = 0
const animTime = ref(0)

function showToast(message: string): void {
  toast.value = message
  if (toastTimer !== null) window.clearTimeout(toastTimer)
  toastTimer = window.setTimeout(() => {
    toast.value = ''
    toastTimer = null
  }, 2600)
}

function stopLoop(): void {
  if (rafId) cancelAnimationFrame(rafId)
  rafId = 0
}

function startLoop(): void {
  stopLoop()
  if (!backgroundState.animate) return
  const tick = () => {
    animTime.value += 0.012
    rafId = requestAnimationFrame(tick)
  }
  rafId = requestAnimationFrame(tick)
}

watch(
  () => backgroundState.animate,
  () => {
    if (!backgroundState.animate) animTime.value = 0
    startLoop()
  },
)

function handleKeydown(event: KeyboardEvent): void {
  if (event.key === 'Escape') emit('close')
}

onMounted(() => {
  startLoop()
  window.addEventListener('keydown', handleKeydown)
})

onBeforeUnmount(() => {
  stopLoop()
  window.removeEventListener('keydown', handleKeydown)
  if (toastTimer !== null) window.clearTimeout(toastTimer)
})

const previewInner = computed(() =>
  buildBackgroundSvgInner(backgroundState, {
    isPreview: true,
    time: animTime.value,
    idPrefix: 'tgStudioBg',
  }),
)

function onColorInput(index: number, event: Event): void {
  setBackgroundColor(index, (event.target as HTMLInputElement).value)
}

function onRangeInput(key: 'opacity' | 'scale' | 'rotation' | 'blur', event: Event): void {
  updateBackgroundNumber(key, Number((event.target as HTMLInputElement).value))
}

function handleRandom(): void {
  randomizeBackground()
  showToast('Згенеровано новий стиль!')
}

function handleShuffleColors(): void {
  shuffleBackgroundColors()
  showToast('Кольори перемішано')
}

function handleReset(): void {
  resetBackground()
  showToast('Фон скинуто до стандартного')
}

function exportSize(): { width: number; height: number } {
  return pngFormat.value === 'desktop' ? { width: 1920, height: 1080 } : { width: 1080, height: 1920 }
}

function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob)
  const anchor = document.createElement('a')
  anchor.href = url
  anchor.download = fileName
  document.body.appendChild(anchor)
  anchor.click()
  document.body.removeChild(anchor)
  URL.revokeObjectURL(url)
}

function handleDownloadSvg(): void {
  const { width, height } = exportSize()
  const svgCode = buildBackgroundSvg(backgroundState, width, height)
  downloadBlob(new Blob([svgCode], { type: 'image/svg+xml;charset=utf-8' }), `telegram-bg-${backgroundState.patternId}.svg`)
  showToast('SVG-файл завантажено!')
}

function handleDownloadPng(): void {
  const { width, height } = exportSize()
  const svgCode = buildBackgroundSvg(backgroundState, width, height)
  const blob = new Blob([svgCode], { type: 'image/svg+xml;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const img = new Image()
  img.onload = () => {
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    const ctx = canvas.getContext('2d')
    if (!ctx) {
      URL.revokeObjectURL(url)
      showToast('Не вдалося відрендерити PNG')
      return
    }
    ctx.drawImage(img, 0, 0, width, height)
    URL.revokeObjectURL(url)
    canvas.toBlob((pngBlob) => {
      if (!pngBlob) {
        showToast('Не вдалося відрендерити PNG')
        return
      }
      downloadBlob(pngBlob, `telegram-bg-${pngFormat.value}-${width}x${height}.png`)
      showToast(`PNG (${width}×${height}) завантажено!`)
    }, 'image/png')
  }
  img.onerror = () => {
    URL.revokeObjectURL(url)
    showToast('Помилка під час рендеру PNG')
  }
  img.src = url
}

async function handleCopySvg(): Promise<void> {
  const { width, height } = exportSize()
  const svgCode = buildBackgroundSvg(backgroundState, width, height)
  try {
    await navigator.clipboard.writeText(svgCode)
    showToast('SVG-код скопійовано в буфер!')
  } catch {
    const textarea = document.createElement('textarea')
    textarea.value = svgCode
    textarea.style.position = 'fixed'
    textarea.style.opacity = '0'
    document.body.appendChild(textarea)
    textarea.select()
    try {
      document.execCommand('copy')
      showToast('SVG-код скопійовано в буфер!')
    } catch {
      showToast('Не вдалося скопіювати код')
    }
    document.body.removeChild(textarea)
  }
}
</script>

<template>
  <Teleport to="body">
    <div class="bg-studio" role="dialog" aria-modal="true" aria-labelledby="bg-studio-title" @click.self="emit('close')">
      <div class="bg-studio__window">
        <aside class="bg-studio__panel">
          <header class="bg-studio__head">
            <div class="bg-studio__title-wrap">
              <span class="bg-studio__logo" aria-hidden="true"><UiIcon name="bg" :size="20" /></span>
              <div class="bg-studio__titles">
                <h2 id="bg-studio-title" class="bg-studio__title">Студія фону</h2>
                <p class="bg-studio__subtitle">Генератор SVG-фонів</p>
              </div>
            </div>
            <div class="bg-studio__head-actions">
              <button class="bg-studio__random" type="button" title="Випадковий стиль" @click="handleRandom">
                <UiIcon name="shuffle" :size="15" />
                <span>Випадково</span>
              </button>
              <button class="bg-studio__close" type="button" aria-label="Закрити" @click="emit('close')">
                <UiIcon name="x" :size="18" />
              </button>
            </div>
          </header>

          <div class="bg-studio__scroll">
            <section class="bg-studio__section">
              <div class="bg-studio__row">
                <div>
                  <h3 class="bg-studio__heading">Фон чату</h3>
                  <p class="bg-studio__hint">Застосовується до всіх чатів і зберігається локально.</p>
                </div>
                <button
                  class="studio-switch"
                  :class="{ 'studio-switch--on': backgroundState.enabled }"
                  type="button"
                  role="switch"
                  :aria-checked="backgroundState.enabled ? 'true' : 'false'"
                  aria-label="Увімкнути власний фон чату"
                  @click="setBackgroundEnabled(!backgroundState.enabled)"
                >
                  <span class="studio-switch__thumb"></span>
                </button>
              </div>
              <button class="bg-studio__reset" type="button" @click="handleReset">
                <UiIcon name="refresh" :size="14" />
                Скинути до стандартного
              </button>
            </section>

            <section class="bg-studio__section">
              <div class="bg-studio__section-head">
                <h3 class="bg-studio__heading">Палітра градієнта</h3>
                <button class="bg-studio__link" type="button" @click="handleShuffleColors">Перемішати</button>
              </div>
              <div class="preset-grid">
                <button
                  v-for="preset in BACKGROUND_PRESETS"
                  :key="preset.id"
                  class="preset-btn"
                  :class="{ 'preset-btn--active': backgroundState.presetId === preset.id }"
                  type="button"
                  @click="setBackgroundPreset(preset.id)"
                >
                  <span
                    class="preset-btn__swatch"
                    :style="{ background: `linear-gradient(135deg, ${preset.colors[0]}, ${preset.colors[1]}, ${preset.colors[2]})` }"
                    aria-hidden="true"
                  ></span>
                  <span class="preset-btn__name">{{ preset.name }}</span>
                </button>
              </div>
              <p class="bg-studio__caption">4 точки градієнта (натисніть, щоб змінити):</p>
              <div class="color-grid">
                <label v-for="(color, index) in backgroundState.colors" :key="index" class="color-field">
                  <input
                    class="color-field__input"
                    type="color"
                    :value="color"
                    :aria-label="`Колір градієнта ${index + 1}`"
                    @input="onColorInput(index, $event)"
                  />
                  <span class="color-field__hex">{{ color.toUpperCase() }}</span>
                </label>
              </div>
            </section>

            <section class="bg-studio__section">
              <h3 class="bg-studio__heading">SVG-патерн іконок</h3>
              <div class="pattern-grid">
                <button
                  v-for="pattern in BACKGROUND_PATTERNS"
                  :key="pattern.id"
                  class="pattern-btn"
                  :class="{ 'pattern-btn--active': backgroundState.patternId === pattern.id }"
                  type="button"
                  @click="setBackgroundPattern(pattern.id)"
                >
                  {{ pattern.name }}
                </button>
              </div>
            </section>

            <section class="bg-studio__section bg-studio__section--card">
              <h3 class="bg-studio__heading">Параметри</h3>

              <label class="slider-field">
                <span class="slider-field__head">
                  <span>Прозорість патерну</span>
                  <span class="slider-field__value">{{ backgroundState.opacity }}%</span>
                </span>
                <input
                  class="studio-range"
                  type="range"
                  min="0"
                  max="60"
                  :value="backgroundState.opacity"
                  @input="onRangeInput('opacity', $event)"
                />
              </label>

              <label class="slider-field">
                <span class="slider-field__head">
                  <span>Розмір іконок</span>
                  <span class="slider-field__value">{{ backgroundState.scale }} px</span>
                </span>
                <input
                  class="studio-range"
                  type="range"
                  min="90"
                  max="320"
                  step="2"
                  :value="backgroundState.scale"
                  @input="onRangeInput('scale', $event)"
                />
              </label>

              <label class="slider-field">
                <span class="slider-field__head">
                  <span>Поворот патерну</span>
                  <span class="slider-field__value">{{ backgroundState.rotation }}°</span>
                </span>
                <input
                  class="studio-range"
                  type="range"
                  min="-45"
                  max="45"
                  :value="backgroundState.rotation"
                  @input="onRangeInput('rotation', $event)"
                />
              </label>

              <label class="slider-field">
                <span class="slider-field__head">
                  <span>Мʼякість градієнта</span>
                  <span class="slider-field__value">{{ backgroundState.blur }}%</span>
                </span>
                <input
                  class="studio-range"
                  type="range"
                  min="35"
                  max="100"
                  :value="backgroundState.blur"
                  @input="onRangeInput('blur', $event)"
                />
              </label>

              <div class="bg-studio__row">
                <span class="bg-studio__label">Колір іконок</span>
                <div class="segmented" role="group" aria-label="Колір іконок">
                  <button
                    class="segmented__btn"
                    :class="{ 'segmented__btn--active': backgroundState.iconMode === 'light' }"
                    type="button"
                    @click="setBackgroundIconMode('light')"
                  >Світлі</button>
                  <button
                    class="segmented__btn"
                    :class="{ 'segmented__btn--active': backgroundState.iconMode === 'dark' }"
                    type="button"
                    @click="setBackgroundIconMode('dark')"
                  >Темні</button>
                </div>
              </div>

              <div class="bg-studio__row">
                <span class="bg-studio__label">Анімований градієнт</span>
                <button
                  class="studio-switch"
                  :class="{ 'studio-switch--on': backgroundState.animate }"
                  type="button"
                  role="switch"
                  :aria-checked="backgroundState.animate ? 'true' : 'false'"
                  aria-label="Анімований градієнт"
                  @click="setBackgroundAnimate(!backgroundState.animate)"
                >
                  <span class="studio-switch__thumb"></span>
                </button>
              </div>

              <div class="bg-studio__row">
                <span class="bg-studio__label">Показати приклад чату</span>
                <button
                  class="studio-switch"
                  :class="{ 'studio-switch--on': showChat }"
                  type="button"
                  role="switch"
                  :aria-checked="showChat ? 'true' : 'false'"
                  aria-label="Показати приклад чату"
                  @click="showChat = !showChat"
                >
                  <span class="studio-switch__thumb"></span>
                </button>
              </div>
            </section>

            <section class="bg-studio__section">
              <h3 class="bg-studio__heading">Експорт</h3>
              <div class="segmented segmented--wide" role="group" aria-label="Формат експорту">
                <button
                  class="segmented__btn"
                  :class="{ 'segmented__btn--active': pngFormat === 'desktop' }"
                  type="button"
                  @click="pngFormat = 'desktop'"
                >Desktop (1920×1080)</button>
                <button
                  class="segmented__btn"
                  :class="{ 'segmented__btn--active': pngFormat === 'mobile' }"
                  type="button"
                  @click="pngFormat = 'mobile'"
                >Mobile (1080×1920)</button>
              </div>
              <div class="export-grid">
                <button class="export-btn export-btn--primary" type="button" @click="handleDownloadSvg">
                  <UiIcon name="download" :size="16" />
                  SVG
                </button>
                <button class="export-btn export-btn--secondary" type="button" @click="handleDownloadPng">
                  <UiIcon name="image" :size="16" />
                  PNG
                </button>
              </div>
              <button class="copy-btn" type="button" @click="handleCopySvg">
                <UiIcon name="copy" :size="16" />
                Копіювати SVG код
              </button>
            </section>
          </div>
        </aside>

        <main class="bg-studio__stage">
          <svg
            class="bg-studio__preview"
            xmlns="http://www.w3.org/2000/svg"
            viewBox="0 0 1920 1080"
            preserveAspectRatio="xMidYMid slice"
            aria-hidden="true"
            v-html="previewInner"
          />

          <div v-if="showChat" class="preview-chat">
            <div class="preview-chat__head">
              <span class="preview-chat__avatar">О</span>
              <div class="preview-chat__peer">
                <strong>Олексій • Дизайнер</strong>
                <span>в мережі</span>
              </div>
              <UiIcon name="search" :size="16" class="preview-chat__icon" />
            </div>
            <div class="preview-chat__messages">
              <div class="preview-chat__day">Сьогодні</div>
              <div class="preview-chat__row">
                <div class="preview-chat__bubble preview-chat__bubble--in">
                  <p>Привіт! Заціни, який плавний градієнт вийшов для фону чату ✨</p>
                  <span class="preview-chat__time">10:41</span>
                </div>
              </div>
              <div class="preview-chat__row preview-chat__row--out">
                <div class="preview-chat__bubble preview-chat__bubble--out">
                  <p>Вау, виглядає точнісінько як у Telegram! І векторний патерн супер чіткий 🔥</p>
                  <span class="preview-chat__time preview-chat__time--read">
                    10:42
                    <UiIcon name="check-check" :size="13" />
                  </span>
                </div>
              </div>
              <div class="preview-chat__row">
                <div class="preview-chat__bubble preview-chat__bubble--in">
                  <p>Ще й експортується у чистий SVG або PNG одним кліком. Зберігаємо? 💾</p>
                  <span class="preview-chat__time">10:42</span>
                </div>
              </div>
            </div>
            <div class="preview-chat__composer">
              <UiIcon name="file" :size="17" class="preview-chat__icon" />
              <span class="preview-chat__placeholder">Написати повідомлення...</span>
              <span class="preview-chat__send"><UiIcon name="send" :size="15" /></span>
            </div>
          </div>

          <div class="bg-studio__badge">
            <span class="bg-studio__badge-dot"></span>
            Чистий векторний SVG • 0 залежностей
          </div>
        </main>
      </div>

      <div v-if="toast" class="bg-studio__toast" role="status">
        <UiIcon name="check" :size="15" />
        <span>{{ toast }}</span>
      </div>
    </div>
  </Teleport>
</template>

<style scoped>
.bg-studio {
  position: fixed;
  inset: 0;
  z-index: 100;
  display: grid;
  place-items: center;
  padding: 14px;
  background: rgba(8, 12, 20, 0.62);
  backdrop-filter: blur(6px);
}

.bg-studio__window {
  display: grid;
  grid-template-columns: 370px minmax(0, 1fr);
  width: min(1180px, 100%);
  height: min(780px, 100%);
  overflow: hidden;
  border: 1px solid var(--line);
  border-radius: 22px;
  background: var(--surface);
  box-shadow: 0 30px 80px -30px rgba(0, 0, 0, 0.65);
}

/* ---------- Settings panel ---------- */

.bg-studio__panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--sidebar-bg);
  border-right: 1px solid var(--line);
}

.bg-studio__head {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 14px 14px 12px 16px;
  border-bottom: 1px solid var(--line);
}

.bg-studio__title-wrap {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
}

.bg-studio__logo {
  flex: none;
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 12px;
  color: #fff;
  background: linear-gradient(150deg, #3ab6f5, #1a86d8);
  box-shadow: 0 10px 20px -10px rgba(26, 134, 216, 0.7);
}

.bg-studio__titles {
  min-width: 0;
}

.bg-studio__title {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  line-height: 1.2;
  color: var(--ink);
}

.bg-studio__subtitle {
  margin: 2px 0 0;
  font-size: 11.5px;
  color: var(--muted);
}

.bg-studio__head-actions {
  flex: none;
  display: flex;
  align-items: center;
  gap: 6px;
}

.bg-studio__random {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  min-height: 32px;
  padding: 0 10px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--surface-2);
  color: var(--tg-blue-deep);
  font-size: 11.5px;
  font-weight: 600;
  transition: background-color 0.15s ease, border-color 0.15s ease;
}

.bg-studio__random:hover {
  background: var(--surface-hover);
  border-color: var(--active-item-border);
}

.bg-studio__close {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--muted);
}

.bg-studio__close:hover {
  background: var(--surface-hover);
  color: var(--ink);
}

.bg-studio__scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 16px;
  scrollbar-width: thin;
  scrollbar-color: var(--line) transparent;
}

.bg-studio__section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.bg-studio__section--card {
  padding: 14px;
  border: 1px solid var(--line);
  border-radius: 16px;
  background: var(--surface-2);
}

.bg-studio__section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.bg-studio__heading {
  margin: 0;
  font-size: 11.5px;
  font-weight: 700;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--muted);
}

.bg-studio__hint,
.bg-studio__caption {
  margin: 3px 0 0;
  font-size: 11.5px;
  line-height: 1.4;
  color: var(--muted);
}

.bg-studio__caption {
  margin-top: 0;
}

.bg-studio__link {
  border: 0;
  padding: 0;
  background: transparent;
  color: var(--tg-blue-dark);
  font-size: 11.5px;
  font-weight: 600;
}

.bg-studio__link:hover {
  text-decoration: underline;
}

.bg-studio__row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.bg-studio__label {
  font-size: 13px;
  color: var(--ink-soft);
}

.bg-studio__reset {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-height: 36px;
  padding: 0 12px;
  border: 1px solid var(--line);
  border-radius: 10px;
  background: var(--surface-2);
  color: var(--ink-soft);
  font-size: 12.5px;
  font-weight: 600;
}

.bg-studio__reset:hover {
  background: var(--surface-hover);
  color: var(--ink);
}

/* ---------- Controls ---------- */

.studio-switch {
  position: relative;
  flex: none;
  width: 40px;
  height: 22px;
  padding: 0;
  border: 0;
  border-radius: 999px;
  background: var(--line);
  transition: background-color 0.15s ease;
}

.studio-switch--on {
  background: var(--tg-blue);
}

.studio-switch__thumb {
  position: absolute;
  top: 2px;
  left: 2px;
  width: 18px;
  height: 18px;
  border-radius: 50%;
  background: #fff;
  box-shadow: 0 1px 4px rgba(0, 0, 0, 0.25);
  transition: transform 0.15s ease;
}

.studio-switch--on .studio-switch__thumb {
  transform: translateX(18px);
}

.preset-grid,
.pattern-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.preset-btn {
  display: flex;
  align-items: center;
  gap: 9px;
  min-width: 0;
  padding: 7px 8px;
  border: 1px solid var(--line);
  border-radius: 11px;
  background: var(--surface-2);
  color: var(--ink-soft);
  text-align: left;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.preset-btn:hover,
.pattern-btn:hover {
  background: var(--surface-hover);
  border-color: var(--active-item-border);
}

.preset-btn--active,
.pattern-btn--active {
  border-color: var(--tg-blue);
  background: var(--tg-blue-soft);
  color: var(--ink);
}

.preset-btn__swatch {
  flex: none;
  width: 26px;
  height: 26px;
  border-radius: 8px;
  border: 1px solid rgba(255, 255, 255, 0.2);
}

.preset-btn__name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12px;
  font-weight: 600;
}

.color-grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 8px;
}

.color-field {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  min-width: 0;
}

.color-field__input {
  width: 100%;
  height: 36px;
  padding: 0;
  border: 0;
  border-radius: 10px;
  background: transparent;
  cursor: pointer;
}

.color-field__input::-webkit-color-swatch-wrapper {
  padding: 0;
}

.color-field__input::-webkit-color-swatch {
  border: 2px solid var(--line);
  border-radius: 10px;
}

.color-field__hex {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 9.5px;
  color: var(--muted);
}

.pattern-btn {
  min-width: 0;
  padding: 9px 10px;
  border: 1px solid var(--line);
  border-radius: 11px;
  background: var(--surface-2);
  color: var(--ink-soft);
  font-size: 12px;
  font-weight: 600;
  text-align: left;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
}

.slider-field {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.slider-field__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  font-size: 12.5px;
  color: var(--ink-soft);
}

.slider-field__value {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 11.5px;
  color: var(--tg-blue-dark);
}

.studio-range {
  -webkit-appearance: none;
  appearance: none;
  width: 100%;
  height: 4px;
  margin: 4px 0;
  border-radius: 999px;
  background: var(--line);
  outline: none;
  cursor: pointer;
}

.studio-range::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 16px;
  height: 16px;
  border-radius: 50%;
  background: var(--tg-blue);
  box-shadow: 0 0 0 3px rgba(42, 171, 238, 0.22);
}

.studio-range::-moz-range-thumb {
  width: 16px;
  height: 16px;
  border: 0;
  border-radius: 50%;
  background: var(--tg-blue);
  box-shadow: 0 0 0 3px rgba(42, 171, 238, 0.22);
}

.segmented {
  display: flex;
  gap: 2px;
  padding: 3px;
  border: 1px solid var(--line);
  border-radius: 11px;
  background: var(--surface-3);
}

.segmented--wide {
  width: 100%;
}

.segmented--wide .segmented__btn {
  flex: 1;
  min-width: 0;
  padding: 6px 4px;
  font-size: 10.5px;
}

.segmented__btn {
  padding: 5px 10px;
  border: 0;
  border-radius: 8px;
  background: transparent;
  color: var(--muted);
  font-size: 11.5px;
  font-weight: 600;
  white-space: nowrap;
  transition: background-color 0.15s ease, color 0.15s ease;
}

.segmented__btn--active {
  background: var(--tg-blue);
  color: #fff;
}

.export-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 8px;
}

.export-btn,
.copy-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 7px;
  min-height: 40px;
  padding: 0 12px;
  border: 1px solid transparent;
  border-radius: 11px;
  font-size: 12.5px;
  font-weight: 600;
  transition: filter 0.15s ease, background-color 0.15s ease, transform 0.1s ease;
}

.export-btn:active,
.copy-btn:active {
  transform: scale(0.98);
}

.export-btn--primary {
  color: #fff;
  background: linear-gradient(180deg, #38b3f3 0%, #219ce2 100%);
}

.export-btn--primary:hover {
  filter: brightness(1.05);
}

.export-btn--secondary {
  color: #fff;
  background: #2b5278;
  border-color: var(--line);
}

.export-btn--secondary:hover {
  filter: brightness(1.08);
}

.copy-btn {
  width: 100%;
  border-color: var(--line);
  background: var(--surface-2);
  color: var(--ink-soft);
}

.copy-btn:hover {
  background: var(--surface-hover);
  color: var(--ink);
}

/* ---------- Preview stage ---------- */

.bg-studio__stage {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: #0e1621;
}

.bg-studio__preview {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
}

.preview-chat {
  position: relative;
  z-index: 1;
  display: flex;
  flex-direction: column;
  width: min(430px, calc(100% - 36px));
  margin: 18px;
  overflow: hidden;
  border: 1px solid rgba(255, 255, 255, 0.15);
  border-radius: 18px;
  background: rgba(15, 23, 34, 0.22);
  box-shadow: 0 24px 50px -20px rgba(0, 0, 0, 0.65);
  backdrop-filter: blur(2px);
  color: #f5f5f5;
}

.preview-chat__head {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 10px 14px;
  border-bottom: 1px solid rgba(255, 255, 255, 0.1);
  background: rgba(23, 33, 43, 0.78);
  backdrop-filter: blur(10px);
}

.preview-chat__avatar {
  flex: none;
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  background: linear-gradient(135deg, #2aabee, #7b61ff);
  font-size: 13px;
  font-weight: 700;
}

.preview-chat__peer {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.preview-chat__peer strong {
  font-size: 13.5px;
  font-weight: 600;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.preview-chat__peer span {
  font-size: 11px;
  color: #52b8f5;
}

.preview-chat__icon {
  color: #8b9bb4;
}

.preview-chat__messages {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 14px;
  font-size: 13px;
  line-height: 1.38;
}

.preview-chat__day {
  align-self: center;
  margin-bottom: 2px;
  padding: 2px 11px;
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.3);
  color: rgba(255, 255, 255, 0.9);
  font-size: 10.5px;
  font-weight: 600;
  backdrop-filter: blur(4px);
}

.preview-chat__row {
  display: flex;
  justify-content: flex-start;
}

.preview-chat__row--out {
  justify-content: flex-end;
}

.preview-chat__bubble {
  max-width: 84%;
  padding: 7px 12px 5px;
  border-radius: 16px;
  box-shadow: 0 4px 12px -6px rgba(0, 0, 0, 0.5);
  backdrop-filter: blur(4px);
}

.preview-chat__bubble p {
  margin: 0;
}

.preview-chat__bubble--in {
  border-bottom-left-radius: 5px;
  background: rgba(24, 37, 51, 0.92);
  color: #f5f5f5;
}

.preview-chat__bubble--out {
  border-bottom-right-radius: 5px;
  background: rgba(43, 82, 120, 0.92);
  color: #fff;
}

.preview-chat__time {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 4px;
  margin-top: 3px;
  font-size: 10px;
  color: #6c8299;
}

.preview-chat__time--read {
  color: #7ea6cc;
}

.preview-chat__time--read .icon {
  color: #52b8f5;
}

.preview-chat__composer {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 12px;
  border-top: 1px solid rgba(255, 255, 255, 0.1);
  background: rgba(23, 33, 43, 0.78);
  backdrop-filter: blur(10px);
}

.preview-chat__placeholder {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12.5px;
  color: #6c7883;
}

.preview-chat__send {
  flex: none;
  display: grid;
  place-items: center;
  width: 30px;
  height: 30px;
  border-radius: 50%;
  background: #2aabee;
  color: #fff;
}

.bg-studio__badge {
  position: absolute;
  right: 14px;
  bottom: 14px;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 5px 11px;
  border: 1px solid rgba(255, 255, 255, 0.1);
  border-radius: 999px;
  background: rgba(0, 0, 0, 0.35);
  color: rgba(255, 255, 255, 0.82);
  font-size: 10.5px;
  backdrop-filter: blur(8px);
}

.bg-studio__badge-dot {
  width: 7px;
  height: 7px;
  border-radius: 50%;
  background: #4ade80;
}

.bg-studio__toast {
  position: fixed;
  left: 50%;
  bottom: 26px;
  z-index: 2;
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 10px 16px;
  border: 1px solid rgba(255, 255, 255, 0.14);
  border-radius: 12px;
  background: rgba(23, 33, 43, 0.95);
  color: #fff;
  font-size: 13px;
  font-weight: 500;
  box-shadow: 0 18px 40px -16px rgba(0, 0, 0, 0.65);
  translate: -50% 0;
  animation: studio-toast 0.22s cubic-bezier(0.16, 1, 0.3, 1) both;
  backdrop-filter: blur(10px);
}

.bg-studio__toast .icon {
  color: #4ade80;
}

@keyframes studio-toast {
  from {
    opacity: 0;
    translate: -50% 12px;
  }
  to {
    opacity: 1;
    translate: -50% 0;
  }
}

@media (max-width: 900px) {
  .bg-studio {
    padding: 0;
  }

  .bg-studio__window {
    grid-template-columns: 1fr;
    grid-template-rows: minmax(200px, 32vh) minmax(0, 1fr);
    width: 100vw;
    height: 100dvh;
    border: 0;
    border-radius: 0;
  }

  .bg-studio__stage {
    grid-row: 1;
  }

  .bg-studio__panel {
    grid-row: 2;
    border-right: 0;
    border-top: 1px solid var(--line);
  }

  .preview-chat {
    width: min(380px, calc(100% - 24px));
    margin: 10px;
  }

  .preview-chat__messages {
    padding: 10px;
  }

  .bg-studio__badge {
    display: none;
  }
}
</style>
