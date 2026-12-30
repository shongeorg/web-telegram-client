<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId, watch } from 'vue'
import UiIcon from './UiIcon.vue'
import MessageBubble from './MessageBubble.vue'
import type { ChatDialog, ChatMessage } from '../telegram/chat'
import { dayKey, formatDayLabel } from '../utils/format'

const props = defineProps<{
  dialog: ChatDialog
  messages: ChatMessage[]
  currentUserId: string
  loading: boolean
  loadingOlder: boolean
  hasMoreOlder: boolean
  historyError: string
  olderError: string
  sendError: string
  draft: string
  infoOpen?: boolean
  searchQuery?: string
  initialScrollTop?: number
}>()

const emit = defineEmits<{
  back: []
  'update:draft': [value: string]
  send: [text: string]
  'load-older': []
  retry: []
  'toggle-info': []
  'scroll-position': [top: number]
  'session-expired': []
}>()

const inputId = useId()
const draftModel = computed({
  get: () => props.draft,
  set: (value: string) => emit('update:draft', value),
})

/* ---------------- Message grouping ---------------- */

interface DayItem {
  type: 'day'
  key: string
  label: string
}

interface MessageItem {
  type: 'message'
  key: string
  message: ChatMessage
  showSender: boolean
  isFirstInGroup: boolean
  isLastInGroup: boolean
  read: boolean
}

type RenderItem = DayItem | MessageItem

function sameGroup(previous: ChatMessage | undefined, next: ChatMessage | undefined): boolean {
  if (!previous || !next) return false
  if (previous.actionText || next.actionText) return false
  if (previous.out !== next.out) return false
  if (!previous.out && (previous.senderId ?? previous.senderName) !== (next.senderId ?? next.senderName)) {
    return false
  }
  if (dayKey(previous.date) !== dayKey(next.date)) return false
  return Math.abs(next.date - previous.date) <= 300
}

const renderItems = computed<RenderItem[]>(() => {
  const items: RenderItem[] = []
  const list = props.messages
  let lastDay = ''

  for (let index = 0; index < list.length; index += 1) {
    const message = list[index]
    const key = dayKey(message.date)
    if (key !== lastDay) {
      lastDay = key
      items.push({ type: 'day', key: `day:${key}`, label: formatDayLabel(message.date) })
    }
    const previous = list[index - 1]
    const next = list[index + 1]
    const isFirstInGroup = !sameGroup(previous, message)
    const isLastInGroup = !sameGroup(message, next)
    const showSender =
      props.dialog.isGroup &&
      !message.out &&
      !message.actionText &&
      isFirstInGroup &&
      Boolean(message.senderName) &&
      message.senderName !== 'Ви'

    items.push({
      type: 'message',
      key: message.key,
      message,
      showSender,
      isFirstInGroup,
      isLastInGroup,
      read:
        message.out &&
        (props.dialog.isSelf || (message.id > 0 && message.id <= props.dialog.readOutboxMaxId)),
    })
  }
  return items
})

const latestKey = computed(() => {
  for (let index = renderItems.value.length - 1; index >= 0; index -= 1) {
    const item = renderItems.value[index]
    if (item.type === 'message' && !item.message.actionText) return item.key
  }
  return ''
})

/* ---------------- Scrolling ---------------- */

const scrollerEl = ref<HTMLElement | null>(null)
const messagesEl = ref<HTMLElement | null>(null)
const sentinelEl = ref<HTMLElement | null>(null)
const isAway = ref(false)
const atBottom = ref(true)
const fallbackAway = ref(false)
const missedCount = ref(0)

const supportsScrollState =
  typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('container-type', 'scroll-state')

let pendingInitialScroll = true
let olderAnchor: { scrollHeight: number; scrollTop: number } | null = null
let bottomObserver: IntersectionObserver | null = null
let resizeObserver: ResizeObserver | null = null

function prefersReducedMotion(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

function scrollToBottom(behavior: 'auto' | 'smooth' = 'auto'): void {
  const el = scrollerEl.value
  if (!el) return
  const reduce = prefersReducedMotion()
  const mode = behavior === 'smooth' && !reduce ? 'smooth' : 'auto'
  if (typeof el.scrollTo === 'function') el.scrollTo({ top: el.scrollHeight, behavior: mode })
  else el.scrollTop = el.scrollHeight
  isAway.value = false
  atBottom.value = true
  missedCount.value = 0
}

function handleScroll(): void {
  const el = scrollerEl.value
  if (!el) return
  emit('scroll-position', el.scrollTop)
  const distance = el.scrollHeight - el.scrollTop - el.clientHeight
  const away = distance > 90
  isAway.value = away
  atBottom.value = !away
  if (!away) missedCount.value = 0
  if (el.scrollTop < 80 && props.hasMoreOlder && !props.loadingOlder && !props.loading && props.messages.length > 0) {
    requestOlder()
  }
}

function requestOlder(): void {
  const el = scrollerEl.value
  if (!el || props.loadingOlder || props.loading || !props.hasMoreOlder) return
  olderAnchor = { scrollHeight: el.scrollHeight, scrollTop: el.scrollTop }
  emit('load-older')
}

function jumpToBottom(): void {
  scrollToBottom('smooth')
  scrollerEl.value?.focus({ preventScroll: true })
}

/** If the floating button disappears while focused (scroll-state hides it), keep focus in the scroller. */
function handleJumpFocusOut(event: FocusEvent): void {
  const next = event.relatedTarget as Node | null
  if (next) return
  if (!isAway.value) scrollerEl.value?.focus({ preventScroll: true })
}

watch(
  () => props.loading,
  async (now, before) => {
    if (before && !now && pendingInitialScroll) {
      pendingInitialScroll = false
      await nextTick()
      const el = scrollerEl.value
      if (props.initialScrollTop != null && props.initialScrollTop > 0 && el) {
        el.scrollTop = props.initialScrollTop
        handleScroll()
      } else {
        scrollToBottom('auto')
        window.requestAnimationFrame(() => {
          if (!pendingInitialScroll) scrollToBottom('auto')
        })
      }
    }
  },
)

watch(
  () => props.loadingOlder,
  async (now, before) => {
    if (before && !now && olderAnchor) {
      const anchor = olderAnchor
      olderAnchor = null
      await nextTick()
      const el = scrollerEl.value
      if (el) el.scrollTop = anchor.scrollTop + (el.scrollHeight - anchor.scrollHeight)
    }
  },
)

watch(
  () => props.messages[props.messages.length - 1]?.key,
  async (newKey, oldKey) => {
    if (pendingInitialScroll || !newKey || newKey === oldKey) return
    const last = props.messages[props.messages.length - 1]
    if (!last) return
    if (last.out) {
      await nextTick()
      scrollToBottom('auto')
    } else if (!isAway.value) {
      await nextTick()
      scrollToBottom('auto')
    } else {
      missedCount.value += 1
    }
  },
)

/*
 * Fallback for browsers without container scroll-state queries: a sentinel at the end of
 * the thread toggles the button when it leaves the viewport. Supporting browsers use the
 * CSS @container rule instead, so the class is never applied there.
 */
function setupBottomObserver(): void {
  bottomObserver?.disconnect()
  bottomObserver = null
  if (supportsScrollState || typeof IntersectionObserver === 'undefined') return
  const root = scrollerEl.value
  const sentinel = sentinelEl.value
  if (!root || !sentinel) return
  bottomObserver = new IntersectionObserver(
    (entries) => {
      const entry = entries[entries.length - 1]
      if (entry) fallbackAway.value = !entry.isIntersecting
    },
    { root, rootMargin: '0px 0px 90px 0px', threshold: 0 },
  )
  bottomObserver.observe(sentinel)
}

/*
 * While the reader is at the bottom, keep the thread pinned there when the content
 * changes height (photos, videos and transcripts finishing their layout).
 */
function setupResizeObserver(): void {
  if (typeof ResizeObserver === 'undefined' || !messagesEl.value) return
  resizeObserver = new ResizeObserver(() => {
    if (pendingInitialScroll || props.loading || props.loadingOlder || olderAnchor || isAway.value) return
    scrollToBottom('auto')
  })
  resizeObserver.observe(messagesEl.value)
}

onMounted(async () => {
  await nextTick()
  setupBottomObserver()
  setupResizeObserver()
  if (!props.loading) {
    pendingInitialScroll = false
    const el = scrollerEl.value
    if (props.initialScrollTop != null && props.initialScrollTop > 0 && el) {
      el.scrollTop = props.initialScrollTop
      handleScroll()
    } else {
      scrollToBottom('auto')
    }
  }
})

onBeforeUnmount(() => {
  bottomObserver?.disconnect()
  bottomObserver = null
  resizeObserver?.disconnect()
  resizeObserver = null
})

/* ---------------- Composer ---------------- */

const formEl = ref<HTMLFormElement | null>(null)
const textareaEl = ref<HTMLTextAreaElement | null>(null)

const canSend = computed(() => draftModel.value.trim().length > 0)

function submit(): void {
  const text = draftModel.value.trim()
  if (!text) return
  draftModel.value = ''
  emit('send', text)
  void nextTick(() => textareaEl.value?.focus())
}

/** Enter sends, Shift+Enter adds a line; IME composition confirms are never treated as send. */
function handleKeydown(event: KeyboardEvent): void {
  if (event.key === 'Enter' && !event.shiftKey) {
    event.preventDefault()
    if (event.isComposing || event.keyCode === 229) return
    formEl.value?.requestSubmit()
  }
}
</script>

<template>
  <section class="chat-pane" :aria-label="`Чат із ${dialog.title}`">
    <header class="chat-header">
      <button class="chat-header__back" type="button" aria-label="Назад до списку чатів" @click="emit('back')">
        <UiIcon name="chevron-left" :size="23" />
      </button>

      <span class="avatar" :style="{ background: dialog.gradient }" aria-hidden="true">
        <UiIcon v-if="dialog.kind === 'saved'" name="bookmark" :size="20" />
        <template v-else>{{ dialog.initials }}</template>
      </span>

      <div class="chat-header__text">
        <h1 class="chat-header__title">
          <span class="chat-header__name">{{ dialog.title }}</span>
          <UiIcon v-if="dialog.verified" name="check-circle" :size="15" class="verified-icon" />
        </h1>
        <p class="chat-header__subtitle">
          <span v-if="props.searchQuery" class="chat-header__filter">Пошук: "{{ props.searchQuery }}" · </span>
          {{ dialog.subtitle }}
        </p>
      </div>

      <button
        class="chat-header__action"
        type="button"
        :aria-label="props.infoOpen ? 'Закрити інформацію' : 'Показати інформацію'"
        :aria-pressed="props.infoOpen ? 'true' : 'false'"
        :title="props.infoOpen ? 'Закрити інформацію' : 'Інформація про чат'"
        @click="emit('toggle-info')"
      >
        <UiIcon name="info" :size="20" />
      </button>
    </header>

    <div
      ref="scrollerEl"
      class="chat-scroller"
      :class="{ 'chat-scroller--fallback-away': fallbackAway, 'chat-scroller--at-bottom': atBottom }"
      tabindex="-1"
      role="region"
      :aria-label="`Історія повідомлень: ${dialog.title}`"
      @scroll.passive="handleScroll"
    >
      <div
        ref="messagesEl"
        class="messages"
        role="log"
        aria-live="polite"
        aria-relevant="additions text"
        :aria-busy="loading || loadingOlder"
        :aria-label="`Повідомлення чату ${dialog.title}`"
      >
        <!-- Initial load -->
        <div v-if="loading" class="skeleton-wrap">
          <p class="visually-hidden" role="status">Завантажуємо повідомлення…</p>
          <div class="skeleton" aria-hidden="true">
            <div class="skeleton__row skeleton__row--in"><span class="skeleton__bubble" style="width: 44%"></span></div>
            <div class="skeleton__row skeleton__row--in"><span class="skeleton__bubble" style="width: 56%"></span></div>
            <div class="skeleton__row skeleton__row--out"><span class="skeleton__bubble" style="width: 38%"></span></div>
            <div class="skeleton__row skeleton__row--in"><span class="skeleton__bubble" style="width: 62%"></span></div>
            <div class="skeleton__row skeleton__row--out"><span class="skeleton__bubble" style="width: 48%"></span></div>
            <div class="skeleton__row skeleton__row--in"><span class="skeleton__bubble" style="width: 34%"></span></div>
          </div>
        </div>

        <!-- History error -->
        <div v-else-if="historyError" class="state-card" role="alert">
          <span class="state-card__icon state-card__icon--error" aria-hidden="true">
            <UiIcon name="alert" :size="22" />
          </span>
          <p class="state-card__title">Не вдалося завантажити історію</p>
          <p class="state-card__text">{{ historyError }}</p>
          <button class="state-card__btn" type="button" @click="emit('retry')">
            <UiIcon name="refresh" :size="16" />
            Спробувати ще раз
          </button>
        </div>

        <!-- Empty conversation -->
        <div v-else-if="messages.length === 0" class="empty-chat">
          <span class="empty-chat__icon" aria-hidden="true"><UiIcon name="chat" :size="30" /></span>
          <p class="empty-chat__title">Тут ще немає повідомлень</p>
          <p class="empty-chat__text">
            {{
              dialog.isSelf
                ? 'Збережене — це ваш особистий простір для нотаток і файлів.'
                : 'Напишіть перше повідомлення, щоб почати розмову.'
            }}
          </p>
        </div>

        <!-- Messages -->
        <template v-else>
          <div v-if="hasMoreOlder" class="older-wrap">
            <button class="older-btn" type="button" :disabled="loadingOlder" @click="requestOlder">
              <span v-if="loadingOlder" class="spinner spinner--blue" aria-hidden="true"></span>
              <UiIcon v-else name="chevron-down" :size="15" class="older-btn__icon" />
              {{ loadingOlder ? 'Завантажуємо…' : 'Завантажити старіші повідомлення' }}
            </button>
            <p v-if="olderError" class="older-error" role="alert">{{ olderError }}</p>
          </div>

          <template v-for="item in renderItems" :key="item.key">
            <div
              v-if="item.type === 'day'"
              class="day-sep"
              role="separator"
              :aria-label="`День: ${item.label}`"
            >
              <span>{{ item.label }}</span>
            </div>
            <div
              v-else
              class="msg-row"
              :class="{
                'msg-row--latest': item.key === latestKey,
                'msg-row--service': Boolean(item.message.actionText),
              }"
            >
              <MessageBubble
                :message="item.message"
                :peer-id="dialog.id"
                :show-sender="item.showSender"
                :is-first-in-group="item.isFirstInGroup"
                :is-last-in-group="item.isLastInGroup"
                :read="item.read"
                @session-expired="emit('session-expired')"
              />
            </div>
          </template>
        </template>

        <div ref="sentinelEl" class="scroll-sentinel" aria-hidden="true"></div>
      </div>

      <!-- Floating jump-to-latest control, driven by container scroll-state where supported -->
      <div class="jump-wrap">
        <button
          class="jump-btn"
          type="button"
          :tabindex="isAway ? 0 : -1"
          :aria-hidden="!isAway"
          aria-label="Перейти до останніх повідомлень"
          title="До останніх повідомлень"
          @click="jumpToBottom"
          @focusout="handleJumpFocusOut"
        >
          <UiIcon name="chevron-down" :size="19" />
          <span v-if="missedCount > 0" class="jump-btn__count">
            {{ missedCount > 99 ? '99+' : missedCount }}
          </span>
        </button>
      </div>
    </div>

    <footer class="composer-area">
      <div v-if="sendError" class="alert alert--error composer-error" role="alert">
        <UiIcon name="alert" :size="17" />
        <span>{{ sendError }}</span>
      </div>

      <div v-if="!dialog.canWrite" class="readonly-note">
        <UiIcon name="megaphone" :size="18" />
        <span>У цьому каналі публікує лише адміністрація.</span>
      </div>

      <template v-else>
        <form ref="formEl" class="composer" @submit.prevent="submit">
          <label class="visually-hidden" :for="inputId">Текст повідомлення</label>
          <textarea
            :id="inputId"
            ref="textareaEl"
            v-model="draftModel"
            class="composer__input"
            rows="1"
            maxlength="4096"
            placeholder="Напишіть повідомлення…"
            autocomplete="off"
            enterkeyhint="send"
            @keydown="handleKeydown"
          ></textarea>
          <button
            class="composer__send"
            type="submit"
            :disabled="!canSend"
            aria-label="Надіслати повідомлення"
            title="Надіслати"
          >
            <UiIcon name="send" :size="19" />
          </button>
        </form>
        <p class="composer-hint">Enter — надіслати, Shift+Enter — новий рядок</p>
      </template>
    </footer>
  </section>
</template>

<style scoped>
.chat-pane {
  display: flex;
  flex-direction: column;
  height: 100%;
  min-width: 0;
  min-height: 0;
  background: var(--chat-pane-bg, var(--chat-bg));
}

/* ---------- Header ---------- */

.chat-header {
  flex: none;
  display: flex;
  align-items: center;
  gap: 12px;
  min-height: 66px;
  padding: 10px 20px;
  background: var(--header-bg);
  border-bottom: 1px solid var(--line);
  backdrop-filter: blur(12px);
  z-index: 2;
}

.chat-header__back {
  display: none;
  place-items: center;
  flex: none;
  width: 40px;
  height: 40px;
  margin-left: -6px;
  border: 0;
  border-radius: 12px;
  color: var(--ink-soft);
  background: transparent;
  transition: background-color 0.15s ease;
}

.chat-header__back:hover {
  background: rgba(42, 171, 238, 0.1);
  color: var(--tg-blue-deep);
}

.chat-header__back:focus-visible {
  outline: 3px solid rgba(42, 171, 238, 0.4);
  outline-offset: 1px;
}

.avatar {
  flex: none;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  color: #fff;
  font-size: 15px;
  font-weight: 700;
  letter-spacing: 0.01em;
  box-shadow: 0 6px 14px -8px rgba(15, 73, 128, 0.55);
  user-select: none;
}

.chat-header__text {
  min-width: 0;
  flex: 1;
}

.chat-header__title {
  display: flex;
  align-items: center;
  gap: 5px;
  margin: 0;
  font-size: 16px;
  line-height: 1.25;
  font-weight: 700;
  letter-spacing: -0.01em;
  color: var(--ink);
}

.chat-header__name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.verified-icon {
  color: var(--tg-blue);
}

.chat-header__subtitle {
  margin: 2px 0 0;
  font-size: 12.5px;
  line-height: 1.3;
  color: var(--muted);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.chat-header__filter {
  color: var(--tg-blue-dark);
  font-weight: 600;
}

.chat-header__action {
  display: grid;
  place-items: center;
  flex: none;
  width: 40px;
  height: 40px;
  margin-left: auto;
  border: 1px solid transparent;
  border-radius: 11px;
  background: transparent;
  color: var(--muted);
  transition: background-color var(--transition-ui), color var(--transition-ui), border-color var(--transition-ui);
}

.chat-header__action:hover {
  background: var(--surface-hover);
  color: var(--ink);
}

.chat-header__action[aria-pressed='true'] {
  background: var(--active-item);
  color: var(--tg-blue-dark);
  border-color: var(--active-item-border);
}

.chat-header__action:focus-visible {
  outline: 2px solid rgba(42, 171, 238, 0.5);
  outline-offset: 2px;
}

/* ---------- Scroller ---------- */

.chat-scroller {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  container-type: scroll-state;
  padding: 12px 22px 6px;
  background-color: var(--chat-scroller-bg, var(--chat-bg));
  background-image: var(
    --chat-scroller-image,
    radial-gradient(circle at 22px 26px, var(--chat-pattern-dot2) 0 3px, transparent 4px),
    radial-gradient(circle at 118px 96px, var(--chat-pattern-dot) 0 26px, transparent 27px)
  );
  background-size: 190px 190px;
  scrollbar-width: thin;
  scrollbar-color: rgba(72, 122, 165, 0.35) transparent;
}

.chat-scroller:focus {
  outline: none;
}

.chat-scroller:focus-visible {
  outline: 2px solid rgba(42, 171, 238, 0.55);
  outline-offset: -3px;
}

.chat-scroller::-webkit-scrollbar {
  width: 8px;
}

.chat-scroller::-webkit-scrollbar-thumb {
  border-radius: 999px;
  background: rgba(72, 122, 165, 0.3);
}

.messages {
  display: flex;
  flex-direction: column;
  justify-content: flex-end;
  width: 100%;
  max-width: 980px;
  min-height: 100%;
  margin: 0 auto;
  overflow-anchor: none;
}

.scroll-sentinel {
  width: 1px;
  height: 1px;
  flex: none;
  pointer-events: none;
}

/* ---------- Day separators ---------- */

.day-sep {
  display: flex;
  justify-content: center;
  margin: 12px 0 4px;
}

.day-sep span {
  padding: 4px 12px;
  border-radius: 999px;
  background: var(--day-pill-bg);
  color: #fff;
  font-size: 11.5px;
  font-weight: 600;
  line-height: 1.4;
  letter-spacing: 0.01em;
  backdrop-filter: blur(6px);
}

.msg-row {
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.msg-row--service {
  align-items: center;
}

.msg-row--latest {
  scroll-initial-target: nearest;
}

.older-wrap {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 4px 0 10px;
}

.older-error {
  margin: 0;
  padding: 5px 10px;
  border-radius: 9px;
  color: #8f2a22;
  background: var(--danger-bg);
  font-size: 12px;
  line-height: 1.4;
  text-align: center;
}

.older-btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 34px;
  padding: 0 14px;
  border: 1px solid rgba(42, 171, 238, 0.22);
  border-radius: 999px;
  color: var(--tg-blue-deep);
  background: var(--surface);
  font-size: 12.5px;
  font-weight: 600;
  backdrop-filter: blur(6px);
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease;
}

.older-btn:hover:not(:disabled) {
  background: var(--surface-hover);
  border-color: rgba(42, 171, 238, 0.4);
}

.older-btn:focus-visible {
  outline: 3px solid rgba(42, 171, 238, 0.4);
  outline-offset: 2px;
}

.older-btn:disabled {
  cursor: progress;
}

.older-btn__icon {
  rotate: 180deg;
}

.older-btn .spinner {
  width: 14px;
  height: 14px;
  border-width: 2px;
}

/* ---------- Jump to latest ---------- */

.jump-wrap {
  position: sticky;
  bottom: 14px;
  z-index: 4;
  display: flex;
  justify-content: center;
  height: 0;
  pointer-events: none;
}

.jump-btn {
  position: relative;
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  margin-top: -42px;
  border: 0;
  border-radius: 50%;
  color: var(--tg-blue-deep);
  background: var(--surface);
  box-shadow:
    0 10px 24px -10px rgba(15, 73, 128, 0.5),
    0 0 0 1px rgba(42, 171, 238, 0.14);
  pointer-events: auto;
  visibility: hidden;
  opacity: 0;
  translate: 0 8px;
  transition:
    visibility 0.2s,
    opacity 0.2s ease,
    translate 0.2s ease,
    background-color 0.15s ease;
}

.jump-btn:hover {
  background: var(--surface-hover);
}

.jump-btn:focus-visible {
  outline: 3px solid rgba(42, 171, 238, 0.45);
  outline-offset: 2px;
}

.jump-btn__count {
  position: absolute;
  top: -5px;
  right: -6px;
  min-width: 20px;
  height: 20px;
  padding: 0 5px;
  display: grid;
  place-items: center;
  border-radius: 999px;
  color: #fff;
  background: var(--tg-blue-dark);
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
  box-shadow: 0 0 0 2px var(--chat-bg);
}

/* Fallback: IntersectionObserver adds this class only when scroll-state queries are unsupported. */
.chat-scroller--fallback-away .jump-btn {
  visibility: visible;
  opacity: 1;
  translate: 0 0;
}

/* Modern path: the scroller answers container scroll-state queries by itself. */
@supports (container-type: scroll-state) {
  .jump-btn {
    visibility: hidden;
    opacity: 0;
  }

  @container scroll-state(scrollable: bottom) {
    .jump-btn {
      visibility: visible;
      opacity: 1;
      translate: 0 0;
    }
  }

  /*
   * At some display scaling levels the scroller stays "scrollable" by 1–2px even at the
   * very bottom. The JS tolerance (90px) suppresses the button in that tail so it never
   * flickers while reading the latest messages.
   */
  .chat-scroller--at-bottom .jump-btn {
    visibility: hidden;
    opacity: 0;
    translate: 0 8px;
  }
}

/* ---------- Loading / empty / error states ---------- */

.skeleton-wrap {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 8px 0;
}

.skeleton {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.skeleton__row {
  display: flex;
}

.skeleton__row--in {
  justify-content: flex-start;
}

.skeleton__row--out {
  justify-content: flex-end;
}

.skeleton__bubble {
  height: 42px;
  border-radius: 16px;
  background: linear-gradient(100deg, rgba(255, 255, 255, 0.72) 30%, rgba(255, 255, 255, 0.94) 50%, rgba(255, 255, 255, 0.72) 70%);
  background-size: 220% 100%;
  animation: shimmer 1.3s linear infinite;
}

@keyframes shimmer {
  from {
    background-position: 130% 0;
  }
  to {
    background-position: -90% 0;
  }
}

.state-card {
  align-self: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  max-width: 340px;
  margin: auto;
  padding: 22px 22px 20px;
  border-radius: 20px;
  background: var(--header-bg);
  box-shadow: 0 16px 36px -22px rgba(15, 73, 128, 0.45);
  text-align: center;
}

.state-card__icon {
  display: grid;
  place-items: center;
  width: 46px;
  height: 46px;
  border-radius: 14px;
  background: var(--tg-blue-soft);
  color: var(--tg-blue-dark);
}

.state-card__icon--error {
  color: var(--danger);
  background: var(--danger-bg);
}

.state-card__title {
  margin: 4px 0 0;
  font-size: 15.5px;
  font-weight: 700;
  color: var(--ink);
}

.state-card__text {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.45;
  color: var(--ink-soft);
}

.state-card__btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 38px;
  margin-top: 8px;
  padding: 0 15px;
  border: 0;
  border-radius: 11px;
  color: #fff;
  background: linear-gradient(180deg, #38b3f3 0%, #219ce2 100%);
  font-size: 13.5px;
  font-weight: 600;
}

.state-card__btn:focus-visible {
  outline: 3px solid rgba(42, 171, 238, 0.4);
  outline-offset: 2px;
}

.empty-chat {
  align-self: center;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  max-width: 320px;
  margin: auto;
  padding: 18px;
  text-align: center;
}

.empty-chat__icon {
  display: grid;
  place-items: center;
  width: 66px;
  height: 66px;
  margin-bottom: 6px;
  border-radius: 22px;
  color: #fff;
  background: linear-gradient(150deg, #3ab6f5, #1b8ddd);
  box-shadow: 0 16px 30px -14px rgba(27, 141, 221, 0.7);
}

.empty-chat__title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--ink);
}

.empty-chat__text {
  margin: 0;
  font-size: 13.5px;
  line-height: 1.5;
  color: var(--ink-soft);
}

/* ---------- Composer ---------- */

.composer-area {
  flex: none;
  padding: 10px 18px 8px;
  background: var(--header-bg);
  border-top: 1px solid var(--line);
  backdrop-filter: blur(12px);
}

.composer-error {
  margin-bottom: 9px;
  padding: 9px 12px;
  font-size: 13.5px;
}

.composer {
  display: flex;
  align-items: flex-end;
  gap: 8px;
  width: 100%;
  max-width: 980px;
  margin: 0 auto;
}

.composer__input {
  /* Progressive enhancement: grows with content where supported, scrolls at max height. */
  field-sizing: content;
  flex: 1;
  align-self: start;
  width: 100%;
  height: auto;
  min-block-size: 44px;
  max-block-size: 132px;
  padding: 10px 15px;
  border: 1px solid var(--line);
  border-radius: 21px;
  background: var(--field-bg);
  color: var(--ink);
  font-size: 15px;
  line-height: 1.42;
  resize: none;
  outline: none;
  transition:
    border-color 0.15s ease,
    background-color 0.15s ease,
    box-shadow 0.15s ease;
}

.composer__input::placeholder {
  color: var(--muted);
}

.composer__input:hover {
  border-color: var(--tg-blue);
}

.composer__input:focus {
  border-color: var(--tg-blue);
  background: var(--surface);
  box-shadow: 0 0 0 4px rgba(42, 171, 238, 0.14);
}

.composer__send {
  flex: none;
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 0;
  border-radius: 50%;
  color: #fff;
  background: linear-gradient(180deg, #38b3f3 0%, #219ce2 100%);
  box-shadow: 0 10px 20px -10px rgba(34, 157, 227, 0.85);
  transition:
    transform 0.1s ease,
    opacity 0.15s ease,
    filter 0.15s ease;
}

.composer__send:hover:not(:disabled) {
  filter: brightness(1.05);
}

.composer__send:active:not(:disabled) {
  transform: translateY(1px) scale(0.97);
}

.composer__send:disabled {
  cursor: default;
  opacity: 0.45;
  box-shadow: none;
}

.composer__send:focus-visible {
  outline: 3px solid rgba(42, 171, 238, 0.42);
  outline-offset: 2px;
}

.composer-hint {
  max-width: 980px;
  margin: 5px auto 0;
  padding-left: 16px;
  font-size: 11.5px;
  line-height: 1.3;
  color: var(--muted);
  text-align: left;
}

.readonly-note {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 9px;
  max-width: 980px;
  min-height: 46px;
  margin: 0 auto;
  padding: 8px 14px;
  border-radius: 14px;
  background: var(--surface-3);
  color: var(--ink-soft);
  font-size: 13.5px;
  font-weight: 500;
  text-align: center;
}

.readonly-note .icon {
  color: var(--tg-blue-dark);
}

/* ---------- Mobile ---------- */

@media (max-width: 860px) {
  .chat-header {
    min-height: 60px;
    padding: 8px 12px 8px 8px;
    gap: 8px;
  }

  .chat-header__back {
    display: grid;
  }

  .avatar {
    width: 40px;
    height: 40px;
    font-size: 14px;
  }

  .chat-scroller {
    padding: 10px 12px 4px;
  }

  .composer-area {
    padding: 8px 10px calc(8px + env(safe-area-inset-bottom, 0px));
  }

  .composer-hint {
    display: none;
  }

  .composer__input {
    font-size: 16px;
  }

  .state-card,
  .empty-chat {
    max-width: 86%;
  }
}
</style>
