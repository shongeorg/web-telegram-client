<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref } from 'vue'
import ChatPane from './ChatPane.vue'
import UiIcon from './UiIcon.vue'
import type { Profile } from '../telegram/client'
import {
  fetchDialogs,
  fetchMessages,
  markDialogRead,
  previewForDialog,
  sendChatMessage,
  sortDialogs,
  subscribeChatUpdates,
  type ChatDialog,
  type ChatMessage,
  type ReadEvent,
} from '../telegram/chat'
import { describeError, isSessionInvalidError } from '../telegram/errors'
import { formatDialogTime } from '../utils/format'
import { avatarGradient } from '../utils/avatar'

const props = defineProps<{ profile: Profile }>()
const emit = defineEmits<{ profile: []; 'session-expired': [] }>()

const PAGE_SIZE = 40

/* ---------------- Sidebar: dialogs ---------------- */

const dialogs = ref<ChatDialog[]>([])
const dialogsLoading = ref(true)
const dialogsError = ref('')
const searchQuery = ref('')

const filteredDialogs = computed(() => {
  const query = searchQuery.value.trim().toLocaleLowerCase('uk').replace(/^@/, '')
  if (!query) return dialogs.value
  return dialogs.value.filter((dialog) => {
    const haystack = `${dialog.title}\n${dialog.username ?? ''}\n${dialog.lastMessagePreview}`.toLocaleLowerCase('uk')
    return haystack.includes(query)
  })
})

const profileGradient = computed(() => avatarGradient(props.profile.id))

function unreadLabel(dialog: ChatDialog): string {
  const count = dialog.unreadCount
  if (count > 99) return '99+'
  return String(count)
}

function dialogAriaLabel(dialog: ChatDialog): string {
  const parts = [dialog.title]
  if (dialog.unreadCount > 0) parts.push(`непрочитаних: ${dialog.unreadCount}`)
  if (dialog.lastMessagePreview) parts.push(dialog.lastMessagePreview)
  return parts.join(', ')
}

/* ---------------- Active chat: messages ---------------- */

const selectedId = ref<string | null>(null)
const messages = ref<ChatMessage[]>([])
const loadingMessages = ref(false)
const historyError = ref('')
const hasMoreOlder = ref(false)
const loadingOlder = ref(false)
const olderError = ref('')
const sendError = ref('')
const drafts = reactive<Record<string, string>>({})

const activeDialog = computed<ChatDialog | null>(() => {
  if (!selectedId.value) return null
  return dialogs.value.find((dialog) => dialog.id === selectedId.value) ?? null
})

const activeDraft = computed({
  get: () => (selectedId.value ? (drafts[selectedId.value] ?? '') : ''),
  set: (value: string) => {
    if (selectedId.value) drafts[selectedId.value] = value
  },
})

const isMobileViewport = (): boolean =>
  typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(max-width: 860px)').matches

let historySeq = 0
let olderSeq = 0

function resetChatState(): void {
  messages.value = []
  historyError.value = ''
  hasMoreOlder.value = false
  loadingOlder.value = false
  olderError.value = ''
  sendError.value = ''
}

async function loadHistory(dialog: ChatDialog, seq: number): Promise<void> {
  loadingMessages.value = true
  historyError.value = ''
  try {
    const page = await fetchMessages(dialog.peer, dialog.id, props.profile.id, { limit: PAGE_SIZE })
    if (seq !== historySeq) return
    messages.value = page
    hasMoreOlder.value = page.length >= PAGE_SIZE
    loadingMessages.value = false
    void maybeMarkRead()
  } catch (error) {
    if (seq !== historySeq) return
    loadingMessages.value = false
    if (isSessionInvalidError(error)) {
      handleSessionExpired()
      return
    }
    historyError.value = describeError(error)
  }
}

function selectDialog(id: string): void {
  const dialog = dialogs.value.find((item) => item.id === id)
  if (!dialog) return
  if (selectedId.value === id && !historyError.value) return
  historySeq += 1
  olderSeq += 1
  selectedId.value = id
  resetChatState()
  // Opening a conversation clears its unread state right away; the server call follows.
  if (dialog.unreadCount > 0 || dialog.unreadMentionsCount > 0) {
    dialog.unreadCount = 0
    dialog.unreadMentionsCount = 0
  }
  void loadHistory(dialog, historySeq)
}

function retryHistory(): void {
  const dialog = activeDialog.value
  if (!dialog) return
  historySeq += 1
  resetChatState()
  void loadHistory(dialog, historySeq)
}

function closeChat(): void {
  historySeq += 1
  olderSeq += 1
  selectedId.value = null
  resetChatState()
  loadingMessages.value = false
}

async function loadOlder(): Promise<void> {
  const dialog = activeDialog.value
  if (!dialog || loadingOlder.value || loadingMessages.value || !hasMoreOlder.value) return
  const oldest = messages.value.find((message) => !message.pending && message.id > 0)
  if (!oldest) {
    hasMoreOlder.value = false
    return
  }
  const seq = olderSeq
  loadingOlder.value = true
  olderError.value = ''
  try {
    const page = await fetchMessages(dialog.peer, dialog.id, props.profile.id, {
      limit: PAGE_SIZE,
      offsetId: oldest.id,
    })
    if (seq !== olderSeq || selectedId.value !== dialog.id) return
    const known = new Set(messages.value.map((message) => message.key))
    const fresh = page.filter((message) => !known.has(message.key))
    messages.value = [...fresh, ...messages.value]
    hasMoreOlder.value = page.length >= PAGE_SIZE && fresh.length > 0
    loadingOlder.value = false
  } catch (error) {
    if (seq !== olderSeq || selectedId.value !== dialog.id) return
    loadingOlder.value = false
    if (isSessionInvalidError(error)) {
      handleSessionExpired()
      return
    }
    olderError.value = describeError(error)
  }
}

/* ---------------- Read receipts ---------------- */

let sessionExpiredSent = false

function handleSessionExpired(): void {
  if (sessionExpiredSent) return
  sessionExpiredSent = true
  emit('session-expired')
}

function canAutoRead(): boolean {
  return (
    typeof document !== 'undefined' &&
    typeof document.hasFocus === 'function' &&
    document.visibilityState === 'visible' &&
    document.hasFocus()
  )
}

async function maybeMarkRead(): Promise<void> {
  const dialog = activeDialog.value
  if (!dialog || dialog.isSelf || !canAutoRead()) return
  const unread = messages.value.filter((message) => !message.out && message.id > dialog.readInboxMaxId)
  const targetId = unread.reduce((max, message) => Math.max(max, message.id), dialog.readInboxMaxId)
  if (targetId <= dialog.readInboxMaxId) {
    if (dialog.unreadCount > 0) {
      dialog.unreadCount = 0
      dialog.unreadMentionsCount = 0
    }
    return
  }
  dialog.readInboxMaxId = targetId
  dialog.unreadCount = 0
  dialog.unreadMentionsCount = 0
  try {
    await markDialogRead(dialog.peer, targetId)
  } catch (error) {
    if (isSessionInvalidError(error)) handleSessionExpired()
  }
}

function handleVisibilityOrFocus(): void {
  if (document.visibilityState === 'visible') void maybeMarkRead()
}

/* ---------------- Sending ---------------- */

let tempCounter = 0

function appendMessage(message: ChatMessage): void {
  const list = messages.value
  const existing = list.findIndex((item) => item.key === message.key)
  if (existing !== -1) {
    list[existing] = message
    return
  }
  // Keep optimistic (pending) bubbles at the very end.
  let index = list.length
  while (index > 0 && list[index - 1].pending) index -= 1
  list.splice(index, 0, message)
}

function touchDialogWithMessage(dialog: ChatDialog, message: ChatMessage, preview = previewForDialog(dialog, message)): void {
  dialog.lastMessageDate = Math.max(dialog.lastMessageDate, message.date)
  dialog.lastMessagePreview = preview
  dialog.lastMessageOut = message.out
  dialog.lastMessageId = Math.max(dialog.lastMessageId, message.id)
}

async function handleSend(text: string): Promise<void> {
  const dialog = activeDialog.value
  if (!dialog) return
  const peerId = dialog.id
  const userId = props.profile.id
  sendError.value = ''

  const previous = {
    lastMessageDate: dialog.lastMessageDate,
    lastMessagePreview: dialog.lastMessagePreview,
    lastMessageOut: dialog.lastMessageOut,
    lastMessageId: dialog.lastMessageId,
  }

  const tempId = `pending:${++tempCounter}`
  const optimistic: ChatMessage = {
    key: tempId,
    id: 0,
    peerId,
    senderId: userId,
    senderName: 'Ви',
    out: true,
    date: Math.floor(Date.now() / 1000),
    text,
    media: null,
    actionText: null,
    pending: true,
  }
  messages.value = [...messages.value, optimistic]
  touchDialogWithMessage(dialog, optimistic)
  dialogs.value = sortDialogs(dialogs.value)

  try {
    const real = await sendChatMessage(dialog.peer, peerId, text, userId)
    if (selectedId.value === peerId) {
      const list = messages.value.slice()
      const pendingIndex = list.findIndex((message) => message.key === tempId)
      if (pendingIndex !== -1) list.splice(pendingIndex, 1)
      // The live NewMessage event may have delivered the same message before this promise resolved.
      if (!list.some((message) => message.key === real.key)) {
        let index = list.length
        while (index > 0 && list[index - 1].pending) index -= 1
        list.splice(index, 0, real)
      }
      messages.value = list
    }
    const current = dialogs.value.find((item) => item.id === peerId)
    if (current) {
      touchDialogWithMessage(current, real)
      dialogs.value = sortDialogs(dialogs.value)
    }
  } catch (error) {
    if (selectedId.value === peerId) {
      messages.value = messages.value.filter((message) => message.key !== tempId)
    }
    if (isSessionInvalidError(error)) {
      handleSessionExpired()
      return
    }
    const current = dialogs.value.find((item) => item.id === peerId)
    if (current && current.lastMessageId === previous.lastMessageId) {
      // No newer message arrived meanwhile, so roll the optimistic preview back.
      current.lastMessageDate = previous.lastMessageDate
      current.lastMessagePreview = previous.lastMessagePreview
      current.lastMessageOut = previous.lastMessageOut
    }
    if (!drafts[peerId]?.trim()) drafts[peerId] = text
    sendError.value = describeError(error)
  }
}

/* ---------------- Real-time updates ---------------- */

let refreshTimer: number | null = null

function scheduleDialogRefresh(): void {
  if (refreshTimer !== null) return
  refreshTimer = window.setTimeout(() => {
    refreshTimer = null
    void refreshDialogs()
  }, 400)
}

function handleIncomingMessage(message: ChatMessage): void {
  const dialog = dialogs.value.find((item) => item.id === message.peerId)
  if (!dialog) {
    scheduleDialogRefresh()
    return
  }
  const isActive = selectedId.value === dialog.id && selectedId.value === message.peerId
  touchDialogWithMessage(dialog, message)

  if (isActive) {
    appendMessage(message)
    if (!message.out) void maybeMarkRead()
  } else if (!message.out && !dialog.isSelf) {
    dialog.unreadCount += 1
  }
  dialogs.value = sortDialogs(dialogs.value)
}

function handleReadEvent(event: ReadEvent): void {
  const dialog = dialogs.value.find((item) => item.id === event.peerId)
  if (!dialog) return
  if (event.outbox) {
    if (event.maxId > dialog.readOutboxMaxId) dialog.readOutboxMaxId = event.maxId
  } else if (event.inbox) {
    if (event.maxId > dialog.readInboxMaxId) dialog.readInboxMaxId = event.maxId
    if (event.maxId >= dialog.lastMessageId) {
      dialog.unreadCount = 0
      dialog.unreadMentionsCount = 0
    }
  }
}

/* ---------------- Bootstrap ---------------- */

async function refreshDialogs(): Promise<void> {
  try {
    const list = await fetchDialogs(props.profile.id, 80)
    dialogs.value = list
    if (selectedId.value && !list.some((dialog) => dialog.id === selectedId.value)) {
      closeChat()
    }
    if (!selectedId.value && !isMobileViewport() && list.length > 0) {
      selectDialog(list[0].id)
    }
  } catch (error) {
    if (isSessionInvalidError(error)) {
      handleSessionExpired()
      return
    }
    if (dialogs.value.length === 0) dialogsError.value = describeError(error)
  }
}

async function loadDialogs(): Promise<void> {
  dialogsLoading.value = true
  dialogsError.value = ''
  try {
    const list = await fetchDialogs(props.profile.id, 80)
    dialogs.value = list
    if (!selectedId.value && !isMobileViewport() && list.length > 0) {
      selectDialog(list[0].id)
    }
  } catch (error) {
    if (isSessionInvalidError(error)) {
      handleSessionExpired()
      return
    }
    dialogsError.value = describeError(error)
  } finally {
    dialogsLoading.value = false
  }
}

let unsubscribe: (() => void) | null = null

onMounted(() => {
  void loadDialogs()
  unsubscribe = subscribeChatUpdates(props.profile.id, {
    onMessage: handleIncomingMessage,
    onRead: handleReadEvent,
  })
  document.addEventListener('visibilitychange', handleVisibilityOrFocus)
  window.addEventListener('focus', handleVisibilityOrFocus)
})

onBeforeUnmount(() => {
  historySeq += 1
  olderSeq += 1
  if (refreshTimer !== null) {
    window.clearTimeout(refreshTimer)
    refreshTimer = null
  }
  unsubscribe?.()
  unsubscribe = null
  document.removeEventListener('visibilitychange', handleVisibilityOrFocus)
  window.removeEventListener('focus', handleVisibilityOrFocus)
})
</script>

<template>
  <div class="chats-view">
    <div class="chat-window" :class="{ 'chat-window--chat-open': Boolean(selectedId) }">
      <aside class="sidebar" aria-label="Список чатів">
        <div class="sidebar__top">
          <button
            class="user-chip"
            type="button"
            aria-label="Відкрити профіль"
            title="Профіль"
            @click="emit('profile')"
          >
            <span class="user-chip__avatar" :style="{ background: profileGradient }" aria-hidden="true">
              {{ profile.initials }}
            </span>
            <span class="user-chip__text">
              <span class="user-chip__name">{{ profile.displayName }}</span>
              <span class="user-chip__hint">Профіль і вихід</span>
            </span>
            <UiIcon name="chevron-right" :size="17" />
          </button>
        </div>

        <div class="sidebar__search" role="search">
          <label class="visually-hidden" for="chat-search">Пошук чатів</label>
          <span class="sidebar__search-icon" aria-hidden="true"><UiIcon name="search" :size="17" /></span>
          <input
            id="chat-search"
            v-model="searchQuery"
            class="sidebar__search-input"
            type="text"
            inputmode="search"
            enterkeyhint="search"
            placeholder="Пошук чатів"
            autocomplete="off"
            spellcheck="false"
            @keydown.esc="searchQuery = ''"
          />
          <button
            v-if="searchQuery"
            class="sidebar__search-clear"
            type="button"
            aria-label="Очистити пошук"
            @click="searchQuery = ''"
          >
            <UiIcon name="x" :size="16" />
          </button>
        </div>

        <div class="sidebar__list">
          <!-- Loading skeleton -->
          <div v-if="dialogsLoading" class="dialog-skeleton" aria-hidden="true">
            <div v-for="index in 7" :key="index" class="dialog-skeleton__row">
              <span class="dialog-skeleton__avatar"></span>
              <span class="dialog-skeleton__lines">
                <span class="dialog-skeleton__line" style="width: 46%"></span>
                <span class="dialog-skeleton__line dialog-skeleton__line--short" style="width: 72%"></span>
              </span>
            </div>
          </div>
          <p v-if="dialogsLoading" class="visually-hidden" role="status">Завантажуємо список чатів…</p>

          <!-- Error -->
          <div v-else-if="dialogsError" class="sidebar-state" role="alert">
            <span class="sidebar-state__icon sidebar-state__icon--error" aria-hidden="true">
              <UiIcon name="alert" :size="22" />
            </span>
            <p class="sidebar-state__title">Не вдалося завантажити чати</p>
            <p class="sidebar-state__text">{{ dialogsError }}</p>
            <button class="sidebar-state__btn" type="button" @click="loadDialogs">
              <UiIcon name="refresh" :size="16" />
              Спробувати ще раз
            </button>
          </div>

          <!-- Empty account / empty search -->
          <div v-else-if="filteredDialogs.length === 0" class="sidebar-state">
            <span class="sidebar-state__icon" aria-hidden="true">
              <UiIcon :name="searchQuery ? 'search' : 'chat'" :size="22" />
            </span>
            <p class="sidebar-state__title">
              {{ searchQuery ? 'Нічого не знайдено' : 'Чатів поки немає' }}
            </p>
            <p class="sidebar-state__text">
              {{
                searchQuery
                  ? 'Спробуйте інший запит або очистіть пошук.'
                  : 'Щойно в Telegram з’явиться розмова, вона показана тут.'
              }}
            </p>
            <button v-if="searchQuery" class="sidebar-state__btn" type="button" @click="searchQuery = ''">
              Очистити пошук
            </button>
          </div>

          <!-- Dialog list -->
          <ul v-else class="dialog-list">
            <li v-for="dialog in filteredDialogs" :key="dialog.id">
              <button
                class="dialog-item"
                :class="{
                  'dialog-item--active': dialog.id === selectedId,
                  'dialog-item--unread': dialog.unreadCount > 0,
                }"
                type="button"
                :aria-current="dialog.id === selectedId ? 'true' : undefined"
                :aria-label="dialogAriaLabel(dialog)"
                @click="selectDialog(dialog.id)"
              >
                <span class="dialog-avatar" :style="{ background: dialog.gradient }" aria-hidden="true">
                  <UiIcon v-if="dialog.kind === 'saved'" name="bookmark" :size="20" />
                  <template v-else>{{ dialog.initials }}</template>
                </span>

                <span class="dialog-body">
                  <span class="dialog-row dialog-row--top">
                    <span class="dialog-title">
                      <span class="dialog-title__text">{{ dialog.title }}</span>
                      <UiIcon v-if="dialog.verified" name="check-circle" :size="14" class="dialog-verified" />
                    </span>
                    <span class="dialog-meta">
                      <UiIcon v-if="dialog.pinned" name="pin" :size="13" class="dialog-pin" />
                      <time class="dialog-time" :datetime="dialog.lastMessageDate ? new Date(dialog.lastMessageDate * 1000).toISOString() : undefined">
                        {{ formatDialogTime(dialog.lastMessageDate) }}
                      </time>
                    </span>
                  </span>

                  <span class="dialog-row dialog-row--bottom">
                    <span class="dialog-preview">
                      <UiIcon
                        v-if="dialog.lastMessageOut"
                        name="check-check"
                        :size="15"
                        class="dialog-preview__tick"
                      />
                      <span class="dialog-preview__text">{{ dialog.lastMessagePreview }}</span>
                    </span>
                    <span v-if="dialog.unreadCount > 0" class="unread-badge">
                      {{ unreadLabel(dialog) }}
                    </span>
                  </span>
                </span>
              </button>
            </li>
          </ul>
        </div>
      </aside>

      <main class="chat-area">
        <ChatPane
          v-if="activeDialog"
          :key="activeDialog.id"
          :dialog="activeDialog"
          :messages="messages"
          :current-user-id="profile.id"
          :loading="loadingMessages"
          :loading-older="loadingOlder"
          :has-more-older="hasMoreOlder"
          :history-error="historyError"
          :older-error="olderError"
          :send-error="sendError"
          :draft="activeDraft"
          @update:draft="activeDraft = $event"
          @back="closeChat"
          @send="handleSend"
          @load-older="loadOlder"
          @retry="retryHistory"
          @session-expired="handleSessionExpired"
        />

        <div v-else class="chat-placeholder">
          <span class="chat-placeholder__icon" aria-hidden="true"><UiIcon name="chat" :size="34" /></span>
          <p class="chat-placeholder__title">Виберіть чат</p>
          <p class="chat-placeholder__text">
            Оберіть розмову зі списку ліворуч, щоб переглянути повідомлення й відповісти.
          </p>
        </div>
      </main>
    </div>
  </div>
</template>

<style scoped>
.chats-view {
  display: flex;
  height: 100vh;
  height: 100dvh;
  padding: 16px;
}

.chat-window {
  display: grid;
  grid-template-columns: 380px minmax(0, 1fr);
  width: 100%;
  max-width: 1440px;
  height: 100%;
  margin: 0 auto;
  overflow: hidden;
  border-radius: 26px;
  border: 1px solid rgba(210, 227, 243, 0.9);
  background: #fff;
  box-shadow:
    0 36px 80px -44px rgba(20, 75, 130, 0.45),
    0 2px 10px rgba(20, 75, 130, 0.05);
  animation: fade-up 0.3s ease both;
}

/* ---------- Sidebar ---------- */

.sidebar {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: #fff;
  border-right: 1px solid var(--line);
}

.sidebar__top {
  flex: none;
  padding: 12px 12px 8px;
}

.user-chip {
  display: flex;
  align-items: center;
  gap: 11px;
  width: 100%;
  padding: 8px 10px;
  border: 1px solid transparent;
  border-radius: 16px;
  background: #f5f9fd;
  text-align: left;
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease;
}

.user-chip:hover {
  background: #edf6fe;
  border-color: #d6eafb;
}

.user-chip:focus-visible {
  outline: 3px solid rgba(42, 171, 238, 0.4);
  outline-offset: 1px;
}

.user-chip > .icon {
  color: #94a9be;
}

.user-chip__avatar {
  flex: none;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  border-radius: 50%;
  color: #fff;
  font-size: 14px;
  font-weight: 700;
  box-shadow: 0 6px 14px -8px rgba(15, 73, 128, 0.55);
  user-select: none;
}

.user-chip__text {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.user-chip__name {
  font-size: 14.5px;
  font-weight: 700;
  line-height: 1.25;
  color: var(--ink);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.user-chip__hint {
  font-size: 12px;
  line-height: 1.25;
  color: var(--muted);
}

.sidebar__search {
  position: relative;
  flex: none;
  display: flex;
  align-items: center;
  margin: 2px 16px 8px;
}

.sidebar__search-icon {
  position: absolute;
  left: 13px;
  display: grid;
  place-items: center;
  color: #93a7bb;
  pointer-events: none;
}

.sidebar__search-input {
  width: 100%;
  height: 42px;
  padding: 0 40px 0 40px;
  border: 1.5px solid transparent;
  border-radius: 13px;
  background: #f1f6fb;
  color: var(--ink);
  font-size: 14.5px;
  outline: none;
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease,
    box-shadow 0.15s ease;
}

.sidebar__search-input::placeholder {
  color: #93a7bb;
}

.sidebar__search-input:hover {
  background: #eaf3fb;
}

.sidebar__search-input:focus {
  border-color: var(--tg-blue);
  background: #fff;
  box-shadow: 0 0 0 4px rgba(42, 171, 238, 0.13);
}

.sidebar__search-clear {
  position: absolute;
  right: 5px;
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border: 0;
  border-radius: 9px;
  background: transparent;
  color: #8397ab;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}

.sidebar__search-clear:hover {
  background: rgba(42, 171, 238, 0.12);
  color: var(--tg-blue-deep);
}

.sidebar__search-clear:focus-visible {
  outline: 2px solid rgba(42, 171, 238, 0.5);
  outline-offset: 1px;
}

.sidebar__list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 2px 8px 10px;
  scrollbar-width: thin;
  scrollbar-color: rgba(72, 122, 165, 0.3) transparent;
}

.sidebar__list::-webkit-scrollbar {
  width: 7px;
}

.sidebar__list::-webkit-scrollbar-thumb {
  border-radius: 999px;
  background: rgba(72, 122, 165, 0.26);
}

/* ---------- Dialog list ---------- */

.dialog-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.dialog-item {
  display: flex;
  align-items: center;
  gap: 12px;
  width: 100%;
  padding: 9px 10px;
  border: 0;
  border-radius: 15px;
  background: transparent;
  text-align: left;
  transition: background-color 0.14s ease;
}

.dialog-item:hover {
  background: #f2f8fd;
}

.dialog-item:focus-visible {
  outline: 3px solid rgba(42, 171, 238, 0.4);
  outline-offset: -2px;
}

.dialog-item--active,
.dialog-item--active:hover {
  background: linear-gradient(120deg, #e3f3fe 0%, #d8edfc 100%);
}

.dialog-avatar {
  flex: none;
  display: grid;
  place-items: center;
  width: 50px;
  height: 50px;
  border-radius: 50%;
  color: #fff;
  font-size: 16px;
  font-weight: 700;
  letter-spacing: 0.01em;
  box-shadow: 0 8px 16px -10px rgba(15, 73, 128, 0.55);
  user-select: none;
}

.dialog-body {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.dialog-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-width: 0;
}

.dialog-title {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  font-size: 14.5px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--ink);
}

.dialog-title__text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dialog-item--unread .dialog-title {
  font-weight: 750;
}

.dialog-verified {
  color: var(--tg-blue);
}

.dialog-meta {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 5px;
  color: var(--muted);
}

.dialog-pin {
  color: #9fb1c4;
  rotate: 28deg;
}

.dialog-time {
  font-size: 11.5px;
  font-weight: 500;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dialog-item--unread .dialog-time {
  color: var(--tg-blue-dark);
  font-weight: 650;
}

.dialog-preview {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  min-width: 0;
  font-size: 13px;
  line-height: 1.35;
  color: var(--muted);
}

.dialog-preview__tick {
  flex: none;
  color: var(--tg-blue);
}

.dialog-preview__text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dialog-item--unread .dialog-preview__text {
  color: var(--ink-soft);
  font-weight: 550;
}

.unread-badge {
  flex: none;
  display: grid;
  place-items: center;
  min-width: 22px;
  height: 22px;
  padding: 0 6px;
  border-radius: 999px;
  color: #fff;
  background: linear-gradient(180deg, #3bb5f4 0%, #219ce2 100%);
  font-size: 11.5px;
  font-weight: 700;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  box-shadow: 0 6px 12px -6px rgba(33, 156, 226, 0.8);
}

/* ---------- Sidebar states ---------- */

.dialog-skeleton {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 4px 2px;
}

.dialog-skeleton__row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 9px 8px;
}

.dialog-skeleton__avatar {
  flex: none;
  width: 50px;
  height: 50px;
  border-radius: 50%;
  background: linear-gradient(100deg, #edf4fb 30%, #f7fbff 50%, #edf4fb 70%);
  background-size: 220% 100%;
  animation: sidebar-shimmer 1.3s linear infinite;
}

.dialog-skeleton__lines {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.dialog-skeleton__line {
  height: 11px;
  border-radius: 999px;
  background: linear-gradient(100deg, #edf4fb 30%, #f7fbff 50%, #edf4fb 70%);
  background-size: 220% 100%;
  animation: sidebar-shimmer 1.3s linear infinite;
}

.dialog-skeleton__line--short {
  height: 9px;
}

@keyframes sidebar-shimmer {
  from {
    background-position: 130% 0;
  }
  to {
    background-position: -90% 0;
  }
}

.sidebar-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  max-width: 280px;
  margin: 44px auto 0;
  padding: 16px;
  text-align: center;
}

.sidebar-state__icon {
  display: grid;
  place-items: center;
  width: 46px;
  height: 46px;
  margin-bottom: 4px;
  border-radius: 14px;
  color: var(--tg-blue-dark);
  background: #e7f4fe;
}

.sidebar-state__icon--error {
  color: #a2322a;
  background: #fdeeec;
}

.sidebar-state__title {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  color: var(--ink);
}

.sidebar-state__text {
  margin: 0;
  font-size: 13px;
  line-height: 1.45;
  color: var(--ink-soft);
}

.sidebar-state__btn {
  display: inline-flex;
  align-items: center;
  gap: 7px;
  min-height: 36px;
  margin-top: 8px;
  padding: 0 14px;
  border: 0;
  border-radius: 11px;
  color: #fff;
  background: linear-gradient(180deg, #38b3f3 0%, #219ce2 100%);
  font-size: 13px;
  font-weight: 600;
}

.sidebar-state__btn:focus-visible {
  outline: 3px solid rgba(42, 171, 238, 0.4);
  outline-offset: 2px;
}

/* ---------- Chat area ---------- */

.chat-area {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: #eaf3fb;
}

.chat-placeholder {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  padding: 24px;
  text-align: center;
  background-color: #e9f3fb;
  background-image:
    radial-gradient(circle at 22px 26px, rgba(255, 255, 255, 0.75) 0 3px, transparent 4px),
    radial-gradient(circle at 118px 96px, rgba(42, 171, 238, 0.09) 0 26px, transparent 27px),
    radial-gradient(circle at 58px 142px, rgba(42, 171, 238, 0.07) 0 10px, transparent 11px);
  background-size: 190px 190px;
}

.chat-placeholder__icon {
  display: grid;
  place-items: center;
  width: 78px;
  height: 78px;
  margin-bottom: 8px;
  border-radius: 26px;
  color: #fff;
  background: linear-gradient(150deg, #3ab6f5, #1b8ddd);
  box-shadow: 0 18px 34px -16px rgba(27, 141, 221, 0.7);
}

.chat-placeholder__title {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
  color: var(--ink);
}

.chat-placeholder__text {
  max-width: 300px;
  margin: 0;
  font-size: 14px;
  line-height: 1.5;
  color: var(--ink-soft);
}

/* ---------- Responsive ---------- */

@media (max-width: 1080px) {
  .chat-window {
    grid-template-columns: 332px minmax(0, 1fr);
  }
}

@media (max-width: 860px) {
  .chats-view {
    padding: 0;
  }

  .chat-window {
    grid-template-columns: minmax(0, 1fr);
    max-width: none;
    border: 0;
    border-radius: 0;
    box-shadow: none;
    animation: none;
  }

  /* On small screens the list and the conversation are separate full-screen views. */
  .chat-window:not(.chat-window--chat-open) .chat-area {
    display: none;
  }

  .chat-window--chat-open .sidebar {
    display: none;
  }

  .sidebar {
    border-right: 0;
  }

  .sidebar__top {
    padding: 10px 10px 6px;
  }

  .sidebar__search {
    margin: 2px 12px 8px;
  }

  .sidebar__list {
    padding: 2px 6px calc(10px + env(safe-area-inset-bottom, 0px));
  }

  .dialog-item {
    padding: 10px;
  }
}
</style>
