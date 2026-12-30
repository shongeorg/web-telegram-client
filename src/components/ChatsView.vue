<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, reactive, ref, watch } from 'vue'
import ChatPane from './ChatPane.vue'
import ChatBackground from './ChatBackground.vue'
import BackgroundStudio from './BackgroundStudio.vue'
import UiIcon from './UiIcon.vue'
import TelegramLogo from './TelegramLogo.vue'
import type { Profile } from '../telegram/client'
import {
  downloadMessageMedia,
  fetchDialogAvatar,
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
import { getTheme, toggleTheme, type ThemeName } from '../composables/useTheme'
import { playSound, unlockAudio, isSoundEnabled, toggleSoundEnabled } from '../utils/sounds'
import { usePlayerStore, pausePlayer, playSource, seekPlayer, stopPlayer, nextTrack, prevTrack, setVolume, setQueue, setPlayerResolver, registerSourceUrl } from '../stores/player'
import { backgroundState } from '../stores/background'

const props = defineProps<{ profile: Profile }>()
const emit = defineEmits<{ profile: []; 'session-expired': [] }>()

const PAGE_SIZE = 40

type NavFilter = 'all' | 'channels' | 'bots'
const UI_STATE_KEY = 'tg-ui-state'
function loadUiState(): { navFilter: NavFilter; selectedId: string | null; compact: boolean } {
  try {
    const raw = localStorage.getItem(UI_STATE_KEY)
    if (!raw) return { navFilter: 'all', selectedId: null, compact: false }
    const p = JSON.parse(raw) as { navFilter?: string; selectedId?: string | null; compact?: boolean }
    const navFilter = p.navFilter === 'channels' || p.navFilter === 'bots' ? p.navFilter : 'all'
    return { navFilter, selectedId: typeof p.selectedId === 'string' ? p.selectedId : null, compact: Boolean(p.compact) }
  } catch { return { navFilter: 'all', selectedId: null, compact: false } }
}
const initialUiState = loadUiState()
const navFilter = ref<NavFilter>(initialUiState.navFilter)
const savedSelectedId = ref<string | null>(readChatIdFromUrl() || initialUiState.selectedId)
const compact = ref<boolean>(initialUiState.compact)
function saveUiState(): void {
  try { localStorage.setItem(UI_STATE_KEY, JSON.stringify({ navFilter: navFilter.value, selectedId: selectedId.value, compact: compact.value })) } catch {}
}
function chatPath(id: string): string { return '/' + encodeURIComponent(id) }
function readChatIdFromUrl(): string | null {
  const raw = window.location.pathname
  const p = (raw.startsWith('/') ? raw.slice(1) : raw).trim()
  if (!p) return null
  try { return decodeURIComponent(p) } catch { return p }
}
function syncUrl(id: string | null, replace = false): void {
  const next = id ? chatPath(id) : '/'
  if (window.location.pathname === next) return
  const fn = replace ? window.history.replaceState.bind(window.history) : window.history.pushState.bind(window.history)
  fn({ chatId: id }, '', next)
}

/* ---------------- Theme / UI ---------------- */

const theme = ref<ThemeName>(getTheme())
const soundEnabled = ref<boolean>(isSoundEnabled())
const pwaInstallPrompt = ref<any>(null)
const pwaInstalled = ref<boolean>(false)
function isStandaloneMode(): boolean {
  return window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true
}
const infoOpen = ref(false)
const infoQuery = ref('')
const studioOpen = ref(false)

function openStudio(): void {
  unlockAudio()
  playSound('open')
  studioOpen.value = true
}

function closeStudio(): void {
  playSound('back')
  studioOpen.value = false
}

function handleToggleTheme(): void {
  unlockAudio()
  playSound('toggle')
  theme.value = toggleTheme()
}
function handleToggleSound(): void {
  unlockAudio()
  const next = toggleSoundEnabled()
  soundEnabled.value = next
  if (next) playSound('toggle')
}

async function handleInstallPwa(): Promise<void> {
  unlockAudio()
  const prompt = pwaInstallPrompt.value
  if (!prompt) return
  try {
    playSound('click')
    await prompt.prompt()
    await prompt.userChoice.catch(() => null)
  } catch {
    /* ignore */
  } finally {
    pwaInstallPrompt.value = null
  }
}
function toggleCompact(): void {
  unlockAudio()
  playSound('toggle')
  compact.value = !compact.value
  saveUiState()
}

function handleOpenProfile(): void {
  unlockAudio()
  playSound('tab')
  emit('profile')
}
function setNavFilter(next: NavFilter): void {
  if (navFilter.value === next) return
  unlockAudio()
  playSound('tab')
  navFilter.value = next
  saveUiState()
}

function toggleInfo(): void {
  playSound(infoOpen.value ? 'back' : 'open')
  infoOpen.value = !infoOpen.value
  if (!infoOpen.value) infoQuery.value = ''
}

/* ---------------- Sidebar: dialogs ---------------- */

const dialogs = ref<ChatDialog[]>([])
const dialogsLoading = ref(true)
const dialogsError = ref('')
const searchQuery = ref('')

const visibleDialogs = computed(() => {
  if (navFilter.value === 'channels') return dialogs.value.filter((d) => d.kind === 'channel')
  if (navFilter.value === 'bots') return dialogs.value.filter((d) => d.kind === 'bot')
  return dialogs.value
})
const filteredDialogs = computed(() => {
  const query = searchQuery.value.trim().toLocaleLowerCase('uk').replace(/^@/, '')
  const base = visibleDialogs.value
  if (!query) return base
  return base.filter((dialog) => {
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

type ChatCacheEntry = { messages: ChatMessage[]; hasMoreOlder: boolean; historyError: string; olderError: string; scrollTop: number; loaded: boolean }
const selectedId = ref<string | null>(null)
const messages = ref<ChatMessage[]>([])
const loadingMessages = ref(false)
const historyError = ref('')
const hasMoreOlder = ref(false)
const loadingOlder = ref(false)
const olderError = ref('')
const sendError = ref('')
const drafts = reactive<Record<string, string>>({})
const chatCache = new Map<string, ChatCacheEntry>()
const activeScrollTop = ref(0)
const player = usePlayerStore()
setPlayerResolver(async (src) => {
  try {
    const blob = await downloadMessageMedia(src.peerId, src.messageId)
    const url = URL.createObjectURL(blob)
    registerSourceUrl(src.key, url)
    return url
  } catch {
    return null
  }
})
function toggleGlobalPlayer(): void { if(player.playing) pausePlayer(); else if(player.current) void playSource(player.current) }
function seekGlobalPlayer(e: Event): void { seekPlayer(Number((e.target as HTMLInputElement).value)) }
function closeGlobalPlayer(): void { stopPlayer() }
function nextGlobalTrack(): void { void nextTrack() }
function prevGlobalTrack(): void { void prevTrack() }
function onVolumeChange(e: Event): void { setVolume(Number((e.target as HTMLInputElement).value)) }
function fmtTime(sec: number): string { if(!Number.isFinite(sec) || sec < 0) return '0:00'; const m=Math.floor(sec/60); const ss=Math.floor(sec%60); return m + ':' + String(ss).padStart(2,'0') }
const audioQueue = computed(() => messages.value.filter((m) => (m.media?.kind === 'audio' || m.media?.kind === 'voice') && m.id > 0).map((m) => ({
  key: m.key, peerId: m.peerId, messageId: m.id,
  kind: (m.media?.kind === 'voice' ? 'voice' : 'audio') as 'voice' | 'audio',
  title: m.media?.fileName || m.media?.label || 'Audio', duration: m.media?.duration ?? null,
})))
watch(audioQueue, (q: any[]) => { setQueue(q as any, true) }, { immediate: true })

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
function saveActiveChatState(): void {
  const id = selectedId.value
  if (!id) return
  chatCache.set(id, { messages: messages.value.slice(), hasMoreOlder: hasMoreOlder.value, historyError: historyError.value, olderError: olderError.value, scrollTop: activeScrollTop.value, loaded: !loadingMessages.value && !historyError.value })
}
function restoreChatState(id: string): boolean {
  const cached = chatCache.get(id)
  if (!cached || !cached.loaded) return false
  messages.value = cached.messages.slice(); hasMoreOlder.value = cached.hasMoreOlder; historyError.value = cached.historyError; olderError.value = cached.olderError; sendError.value=''; activeScrollTop.value = cached.scrollTop; return true
}
function handleScrollPosition(top: number): void { activeScrollTop.value = top; const id = selectedId.value; if(!id) return; const c=chatCache.get(id); if(c) c.scrollTop = top }

const visibleMessages = computed(() => {
  const q = infoQuery.value.trim().toLocaleLowerCase('uk')
  if (!q) return messages.value
  return messages.value.filter((m) => {
    const text = (m.text ?? m.actionText ?? m.media?.label ?? '').toLocaleLowerCase('uk')
    const sender = (m.senderName ?? '').toLocaleLowerCase('uk')
    return text.includes(q) || sender.includes(q)
  })
})

const sharedMedia = computed(() =>
  messages.value
    .filter((m) => m.media && (m.media.kind === 'photo' || m.media.kind === 'video' || m.media.kind === 'file' || m.media.kind === 'audio'))
    .slice()
    .reverse()
    .slice(0, 30),
)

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
    chatCache.set(dialog.id, { messages: page.slice(), hasMoreOlder: hasMoreOlder.value, historyError: '', olderError: '', scrollTop: 0, loaded: true })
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
  unlockAudio()
  const dialog = dialogs.value.find((item) => item.id === id)
  if (!dialog) return
  if (selectedId.value === id && !historyError.value) return
  playSound('open')
  saveActiveChatState()
  historySeq += 1; olderSeq += 1
  selectedId.value = id; infoQuery.value = ''; saveUiState(); syncUrl(id); resetChatState()
  if (restoreChatState(id)) { loadingMessages.value = false; if (dialog.unreadCount>0||dialog.unreadMentionsCount>0){dialog.unreadCount=0;dialog.unreadMentionsCount=0} void maybeMarkRead(); return }
  if (dialog.unreadCount>0||dialog.unreadMentionsCount>0){dialog.unreadCount=0;dialog.unreadMentionsCount=0}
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
  playSound('back')
  saveActiveChatState()
  historySeq += 1; olderSeq += 1
  selectedId.value = null; infoOpen.value = false; infoQuery.value = ''; saveUiState(); syncUrl(null); resetChatState(); loadingMessages.value = false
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
    saveActiveChatState()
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
  unlockAudio()
  playSound('send')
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
  saveActiveChatState()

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
      saveActiveChatState()
    }
    const current = dialogs.value.find((item) => item.id === peerId)
    if (current) {
      touchDialogWithMessage(current, real)
      dialogs.value = sortDialogs(dialogs.value)
    }
  } catch (error) {
    if (selectedId.value === peerId) {
      messages.value = messages.value.filter((message) => message.key !== tempId)
      saveActiveChatState()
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
    saveActiveChatState()
    if (!message.out) void maybeMarkRead()
  } else {
    const cached = chatCache.get(dialog.id)
    if (cached && cached.loaded) { const exists = cached.messages.some((m)=>m.key===message.key); if(!exists) cached.messages=[...cached.messages, message] }
    if (!message.out && !dialog.isSelf) dialog.unreadCount += 1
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

async function loadAvatars(list: ChatDialog[]): Promise<void> {
  const slice = list.slice(0, 30)
  await Promise.allSettled(slice.map(async (dialog) => {
    if (dialog.avatarUrl !== undefined) return
    const url = await fetchDialogAvatar(dialog.peer)
    const target = dialogs.value.find((d) => d.id === dialog.id)
    if (target) target.avatarUrl = url ?? ''
  }))
}
async function refreshDialogs(): Promise<void> {
  try {
    const list = await fetchDialogs(props.profile.id, 80)
    dialogs.value = list
    void loadAvatars(list)
    if (selectedId.value && !list.some((dialog) => dialog.id === selectedId.value)) {
      closeChat()
    }
    if (!selectedId.value && !isMobileViewport()) {
      const wanted = savedSelectedId.value && list.some((d)=>d.id===savedSelectedId.value) ? savedSelectedId.value : list[0]?.id
      if (wanted) selectDialog(wanted)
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
    void loadAvatars(list)
    if (!selectedId.value && !isMobileViewport()) {
      const wanted = savedSelectedId.value && list.some((d)=>d.id===savedSelectedId.value) ? savedSelectedId.value : list[0]?.id
      if (wanted) selectDialog(wanted)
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

function handlePopState(): void {
  const id = readChatIdFromUrl()
  if (!id) { if (selectedId.value) closeChat(); return }
  if (id !== selectedId.value) selectDialog(id)
}
function handleBeforeInstallPrompt(e: Event): void {
  e.preventDefault()
  pwaInstallPrompt.value = e as any
}
function handleAppInstalled(): void {
  pwaInstalled.value = true
  pwaInstallPrompt.value = null
}

onMounted(() => {
  pwaInstalled.value = isStandaloneMode()
  window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt)
  window.addEventListener('appinstalled', handleAppInstalled)
  window.addEventListener('popstate', handlePopState)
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
  window.removeEventListener('popstate', handlePopState)
  window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt)
  window.removeEventListener('appinstalled', handleAppInstalled)
})
</script>

<template>
  <div class="chats-view">
    <div class="chat-window" :class="{ 'chat-window--chat-open': Boolean(selectedId), 'chat-window--info-open': infoOpen && Boolean(selectedId), 'chat-window--compact': compact }">
      <nav class="nav-rail" aria-label="Навігація">
        <div class="nav-rail__brand" aria-hidden="true">
          <span class="nav-rail__logo"><TelegramLogo :size="22" /></span>
        </div>

        <div class="nav-rail__main">
          <button class="nav-btn" :class="{ 'nav-btn--active': navFilter === 'all' }" type="button" :aria-current="navFilter === 'all' ? 'page' : undefined" title="Чати" @click="setNavFilter('all')">
            <UiIcon name="chat" :size="20" />
            <span class="nav-btn__label">Чати</span>
          </button>
          <button class="nav-btn" :class="{ 'nav-btn--active': navFilter === 'channels' }" type="button" :aria-current="navFilter === 'channels' ? 'page' : undefined" title="Канали" @click="setNavFilter('channels')">
            <UiIcon name="megaphone" :size="20" />
            <span class="nav-btn__label">Канали</span>
          </button>
          <button class="nav-btn" :class="{ 'nav-btn--active': navFilter === 'bots' }" type="button" :aria-current="navFilter === 'bots' ? 'page' : undefined" title="Боти" @click="setNavFilter('bots')">
            <UiIcon name="bot" :size="20" />
            <span class="nav-btn__label">Боти</span>
          </button>
          <button class="nav-btn" type="button" title="Профіль" @click="handleOpenProfile">
            <UiIcon name="user" :size="20" />
            <span class="nav-btn__label">Профіль</span>
          </button>
        </div>

        <div class="nav-rail__bottom">
          <button v-if="pwaInstallPrompt && !pwaInstalled" class="nav-btn" type="button" title="Встановити застосунок" aria-label="Встановити застосунок" @click="handleInstallPwa">
            <UiIcon name="download" :size="20" />
            <span class="nav-btn__label">Встановити</span>
          </button>
          <button class="nav-btn" :class="{ 'nav-btn--active': studioOpen }" type="button" title="Генератор фону чату" :aria-pressed="studioOpen ? 'true' : 'false'" @click="openStudio">
            <UiIcon name="bg" :size="20" />
            <span class="nav-btn__label">Фон</span>
          </button>
          <button class="nav-btn" type="button" :title="soundEnabled ? 'Вимкнути звуки' : 'Увімкнути звуки'" :aria-pressed="soundEnabled ? 'true' : 'false'" @click="handleToggleSound">
            <UiIcon :name="soundEnabled ? 'volume' : 'volume-x'" :size="20" />
            <span class="nav-btn__label">{{ soundEnabled ? 'Звук' : 'Без звуку' }}</span>
          </button>
          <button class="nav-btn" type="button" :title="theme === 'dracula' ? 'Світла тема' : 'Темна тема (Dracula)'" :aria-label="theme === 'dracula' ? 'Увімкнути світлу тему' : 'Увімкнути темну тему Dracula'" @click="handleToggleTheme">
            <UiIcon :name="theme === 'dracula' ? 'sun' : 'moon'" :size="20" />
            <span class="nav-btn__label">{{ theme === 'dracula' ? 'Світла' : 'Темна' }}</span>
          </button>

          <button class="nav-avatar" type="button" :title="profile.displayName" aria-label="Відкрити профіль" @click="handleOpenProfile">
            <span class="nav-avatar__circle" :style="{ background: profileGradient }" aria-hidden="true">{{ profile.initials }}</span>
          </button>
        </div>
      </nav>

      <aside class="sidebar" aria-label="Список чатів">
        <div class="sidebar__top">
          <div class="sidebar__heading">
            <h1 class="sidebar__title">{{ navFilter === 'channels' ? 'Канали' : navFilter === 'bots' ? 'Боти' : 'Чати' }}</h1>
            <span class="sidebar__count" v-if="filteredDialogs.length > 0">{{ filteredDialogs.length }}</span>
            <button class="sidebar__compact-btn" type="button" :title="compact ? 'Показати список' : 'Тільки аватарки'" :aria-pressed="compact ? 'true' : 'false'" @click="toggleCompact">
              <UiIcon :name="compact ? 'chevron-right' : 'chevron-left'" :size="16" />
            </button>
          </div>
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
          <p v-if="dialogsLoading" class="visually-hidden" role="status">Завантаження списку чатів</p>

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
                  ? 'Спробуй інший запит або очисти пошук.'
                  : 'Тут зʼявляться розмови, коли вони будуть доступні.'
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
                <span class="dialog-avatar" :style="{ background: dialog.avatarUrl ? 'transparent' : dialog.gradient }" aria-hidden="true">
                  <img v-if="dialog.avatarUrl" class="dialog-avatar__img" :src="dialog.avatarUrl" alt="" loading="lazy" />
                  <UiIcon v-else-if="dialog.kind === 'saved'" name="bookmark" :size="20" />
                  <template v-else>{{ dialog.initials }}</template>
                </span>

                <span v-if="!compact" class="dialog-body">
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

      <main class="chat-area" :class="{ 'chat-area--custom-bg': backgroundState.enabled }">
        <ChatBackground />
        <div v-if="player.current" class="global-player" aria-label="Global player">
          <div class="global-player__controls">
            <button class="global-player__btn global-player__btn--ghost" type="button" aria-label="Prev" @click="prevGlobalTrack"><UiIcon name="chevron-left" :size="18" /></button>
            <button class="global-player__btn" type="button" :aria-label="player.playing ? 'Pause' : 'Play'" @click="toggleGlobalPlayer"><UiIcon :name="player.playing ? 'pause' : 'play'" :size="18" /></button>
            <button class="global-player__btn global-player__btn--ghost" type="button" aria-label="Next" @click="nextGlobalTrack"><UiIcon name="chevron-right" :size="18" /></button>
            <button class="global-player__btn global-player__btn--ghost" type="button" aria-label="Stop" @click="closeGlobalPlayer"><UiIcon name="x" :size="16" /></button>
          </div>
          <div class="global-player__meta">
            <div class="global-player__title">{{ player.current.title }}</div>
            <input class="global-player__range" type="range" min="0" :max="Math.max(player.duration || 0, 0.1)" step="0.1" :value="player.currentTime" @input="seekGlobalPlayer" />
          </div>
          <div class="global-player__time">{{ fmtTime(player.currentTime) }} / {{ fmtTime(player.duration) }}</div>
          <label class="global-player__volume" title="Volume">
            <UiIcon name="volume" :size="16" />
            <input class="global-player__volume-range" type="range" min="0" max="1" step="0.01" :value="player.volume" @input="onVolumeChange" />
          </label>
        </div>
        <div class="chat-main" :class="{ 'chat-main--with-info': infoOpen && Boolean(activeDialog) }">
          <ChatPane
            v-if="activeDialog"
            :key="activeDialog.id"
            :dialog="activeDialog"
            :messages="visibleMessages"
            :current-user-id="profile.id"
            :loading="loadingMessages"
            :loading-older="loadingOlder"
            :has-more-older="hasMoreOlder"
            :history-error="historyError"
            :older-error="olderError"
            :send-error="sendError"
            :draft="activeDraft"
            :info-open="infoOpen"
            :search-query="infoQuery"
            :initial-scroll-top="activeScrollTop"
            @update:draft="activeDraft = $event"
            @back="closeChat"
            @send="handleSend"
            @load-older="loadOlder"
            @retry="retryHistory"
            @toggle-info="toggleInfo"
            @scroll-position="handleScrollPosition"
            @session-expired="handleSessionExpired"
          />

          <div v-else class="chat-placeholder">
            <span class="chat-placeholder__icon" aria-hidden="true"><UiIcon name="chat" :size="34" /></span>
            <p class="chat-placeholder__title">Вибери чат</p>
            <p class="chat-placeholder__text">
              Обери розмову зі списку ліворуч, щоб переглянути повідомлення й відповісти.
            </p>
          </div>

          <aside v-if="activeDialog && infoOpen" class="info-panel" aria-label="D+D�D�D_�?D�D��+�-�? D��?D_ ��D��,">
            <div class="info-panel__head">
              <h2 class="info-panel__title">Інформація</h2>
              <button class="info-panel__close" type="button" aria-label="Закрити" @click="toggleInfo">
                <UiIcon name="x" :size="18" />
              </button>
            </div>

            <div class="info-panel__body">
              <div class="info-hero">
                <span class="info-hero__avatar" :style="{ background: activeDialog.avatarUrl ? 'transparent' : activeDialog.gradient }" aria-hidden="true">
                  <img v-if="activeDialog.avatarUrl" class="info-hero__img" :src="activeDialog.avatarUrl" alt="" loading="lazy" />
                  <UiIcon v-else-if="activeDialog.kind === 'saved'" name="bookmark" :size="28" />
                  <template v-else>{{ activeDialog.initials }}</template>
                </span>
                <p class="info-hero__name">{{ activeDialog.title }}</p>
                <p class="info-hero__sub">{{ activeDialog.subtitle }}</p>
                <p v-if="activeDialog.username" class="info-hero__username">@{{ activeDialog.username }}</p>
              </div>

              <label class="info-search">
                <span class="info-search__icon" aria-hidden="true"><UiIcon name="search" :size="16" /></span>
                <input
                  v-model="infoQuery"
                  class="info-search__input"
                  type="text"
                  placeholder="Пошук у повідомленнях"
                  autocomplete="off"
                  spellcheck="false"
                />
              </label>

              <section class="info-section" aria-label="Медіа">
                <div class="info-section__head">
                  <span class="info-section__title">Медіа та файли</span>
                  <span class="info-section__count">{{ sharedMedia.length }}</span>
                </div>
                <p v-if="sharedMedia.length === 0" class="info-section__empty">
                  У завантажених повідомленнях поки немає медіа.
                </p>
                <ul v-else class="media-list">
                  <li v-for="item in sharedMedia" :key="item.key" class="media-list__item">
                    <span class="media-list__icon" aria-hidden="true">
                      <UiIcon
                        :name="item.media?.kind === 'photo' ? 'image' : item.media?.kind === 'video' ? 'video' : item.media?.kind === 'audio' ? 'music' : 'file'"
                        :size="16"
                      />
                    </span>
                    <span class="media-list__text">
                      <span class="media-list__name">{{ item.media?.fileName || item.media?.label || item.media?.kind }}</span>
                      <span class="media-list__meta">{{ item.text ? item.text.slice(0, 48) : (item.out ? 'Ви' : (item.senderName || activeDialog?.title || '')) }}</span>
                    </span>
                  </li>
                </ul>
              </section>
            </div>
          </aside>
        </div>
      </main>
    </div>
    <BackgroundStudio v-if="studioOpen" @close="closeStudio" />
  </div>
</template>



<style scoped>
.chats-view {
  display: flex;
  height: 100vh;
  height: 100dvh;
  padding: 14px;
}

.chat-window {
  display: grid;
  grid-template-columns: 76px 340px minmax(0, 1fr);
  grid-template-rows: minmax(0, 1fr);
  width: 100%;
  max-width: 1680px;
  height: 100%;
  margin: 0 auto;
  overflow: hidden;
  border-radius: 22px;
  border: 1px solid var(--line);
  background: var(--surface);
  box-shadow: var(--shadow-lg);
  animation: fade-up 0.25s ease both;
}

/* ---------- Nav rail ---------- */

.nav-rail {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 14px 10px 12px;
  background: var(--sidebar-rail-bg);
  border-right: 1px solid var(--line);
  min-width: 0;
}

.nav-rail__brand {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  margin-bottom: 8px;
}

.nav-rail__logo {
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  border-radius: 14px;
  color: #fff;
  background: linear-gradient(150deg, #3ab6f5, #1a86d8);
  box-shadow: 0 10px 20px -10px rgba(26, 134, 216, 0.7);
}

.nav-rail__main {
  display: flex;
  flex-direction: column;
  gap: 8px;
  width: 100%;
}

.nav-rail__bottom {
  margin-top: auto;
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
  align-items: center;
}

.nav-btn {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  width: 100%;
  min-height: 56px;
  padding: 8px 4px;
  border: 1px solid transparent;
  border-radius: 14px;
  background: transparent;
  color: var(--muted);
  transition: background-color var(--transition-ui), color var(--transition-ui), border-color var(--transition-ui);
}

.nav-btn:hover {
  background: var(--surface-hover);
  color: var(--ink);
}

.nav-btn--active {
  background: var(--active-item);
  color: var(--tg-blue-dark);
  border-color: var(--active-item-border);
}

.nav-btn__label {
  font-size: 10.5px;
  font-weight: 600;
  line-height: 1.1;
}

.nav-btn:focus-visible,
.nav-avatar:focus-visible,
.info-panel__close:focus-visible {
  outline: 2px solid rgba(42, 171, 238, 0.5);
  outline-offset: 2px;
}

.nav-avatar {
  display: grid;
  place-items: center;
  width: 44px;
  height: 44px;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: transparent;
}

.nav-avatar__circle {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  border-radius: 50%;
  color: #fff;
  font-size: 13px;
  font-weight: 700;
  box-shadow: var(--shadow-sm);
}

/* ---------- Sidebar ---------- */

.sidebar {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  background: var(--sidebar-bg);
  border-right: 1px solid var(--line);
}

.sidebar__top {
  flex: none;
  padding: 18px 16px 10px;
}

.sidebar__heading {
  display: flex;
  align-items: center;
  gap: 10px;
}

.sidebar__title {
  margin: 0;
  font-size: 22px;
  line-height: 1.2;
  font-weight: 700;
  letter-spacing: -0.02em;
  color: var(--ink);
}

.sidebar__count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 22px;
  height: 22px;
  padding: 0 7px;
  border-radius: 999px;
  background: var(--surface-3);
  color: var(--muted);
  font-size: 11px;
  font-weight: 700;
}

.sidebar__search {
  position: relative;
  flex: none;
  display: flex;
  align-items: center;
  margin: 0 14px 10px;
}

.sidebar__search-icon {
  position: absolute;
  left: 13px;
  display: grid;
  place-items: center;
  color: var(--muted);
  pointer-events: none;
}

.sidebar__search-input {
  width: 100%;
  height: 42px;
  padding: 0 40px 0 40px;
  border: 1px solid transparent;
  border-radius: 12px;
  background: var(--surface-3);
  color: var(--ink);
  font-size: 14px;
  outline: none;
  transition:
    background-color var(--transition-ui),
    border-color var(--transition-ui),
    box-shadow var(--transition-ui);
}

.sidebar__search-input::placeholder {
  color: var(--muted);
}

.sidebar__search-input:hover {
  background: var(--surface-hover);
}

.sidebar__search-input:focus {
  border-color: var(--tg-blue);
  background: var(--surface);
  box-shadow: 0 0 0 4px rgba(42, 171, 238, 0.12);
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
  color: var(--muted);
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}

.sidebar__search-clear:hover {
  background: var(--tg-blue-soft);
  color: var(--tg-blue-deep);
}

.sidebar__list {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 2px 8px 10px;
  scrollbar-width: thin;
  scrollbar-color: rgba(120, 140, 170, 0.35) transparent;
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
  padding: 10px 10px;
  border: 1px solid transparent;
  border-radius: 14px;
  background: transparent;
  text-align: left;
  transition: background-color var(--transition-ui), border-color var(--transition-ui);
}

.dialog-item:hover {
  background: var(--surface-hover);
}

.dialog-item--active,
.dialog-item--active:hover {
  background: var(--active-item);
  border-color: var(--active-item-border);
}

.sidebar__compact-btn { margin-left:auto; display:grid; place-items:center; width:30px; height:30px; border:1px solid var(--line); border-radius:9px; background:var(--surface-2); color:var(--muted); }
.sidebar__compact-btn:hover { background:var(--surface-hover); color:var(--ink); }
.chat-window--compact { grid-template-columns: 76px 84px minmax(0, 1fr); }
.chat-window--compact .sidebar__title, .chat-window--compact .sidebar__count, .chat-window--compact .sidebar__search { display:none; }
.chat-window--compact .sidebar__top { padding:14px 10px 8px; }
.chat-window--compact .sidebar__heading { justify-content:center; }
.chat-window--compact .sidebar__compact-btn { margin-left:0; }
.chat-window--compact .dialog-item { justify-content:center; padding:8px; }
.chat-window--compact .dialog-avatar { width:44px; height:44px; }
.dialog-avatar {
  flex: none;
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  border-radius: 50%;
  color: #fff;
  font-size: 16px;
  font-weight: 700;
  letter-spacing: 0.01em;
  box-shadow: var(--shadow-sm);
  user-select: none;
  overflow: hidden;
}
.dialog-avatar__img { width:100%; height:100%; object-fit:cover; display:block; }

.dialog-body {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 4px;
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
  font-weight: 700;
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
  color: var(--muted);
  rotate: 28deg;
}

.dialog-time {
  font-size: 12px;
  font-weight: 500;
  line-height: 1.2;
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.dialog-item--unread .dialog-time {
  color: var(--tg-blue-dark);
  font-weight: 600;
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
  font-weight: 500;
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
  background: var(--unread-badge);
  font-size: 11px;
  font-weight: 700;
  line-height: 1;
  font-variant-numeric: tabular-nums;
  box-shadow: 0 6px 12px -6px rgba(33, 156, 226, 0.7);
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
  width: 48px;
  height: 48px;
  border-radius: 50%;
  background: linear-gradient(100deg, var(--surface-3) 30%, var(--surface-2) 50%, var(--surface-3) 70%);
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
  background: linear-gradient(100deg, var(--surface-3) 30%, var(--surface-2) 50%, var(--surface-3) 70%);
  background-size: 220% 100%;
  animation: sidebar-shimmer 1.3s linear infinite;
}

.dialog-skeleton__line--short {
  height: 9px;
}

@keyframes sidebar-shimmer {
  from { background-position: 130% 0; }
  to { background-position: -90% 0; }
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
  background: var(--tg-blue-soft);
}

.sidebar-state__icon--error {
  color: var(--danger);
  background: var(--danger-bg);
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
  border-radius: 10px;
  color: #fff;
  background: linear-gradient(180deg, #38b3f3 0%, #219ce2 100%);
  font-size: 13px;
  font-weight: 600;
}

/* ---------- Chat area ---------- */

.chat-area {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  overflow: hidden;
  background: var(--chat-bg);
}

.chat-area--custom-bg {
  --chat-pane-bg: transparent;
  --chat-scroller-bg: transparent;
  --chat-scroller-image: none;
}

.chat-area--custom-bg .chat-placeholder {
  background-color: transparent;
  background-image: none;
}

.chat-main {
  position: relative;
  z-index: 1;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  min-height: 0;
  height: 100%;
}

.chat-main--with-info {
  grid-template-columns: minmax(0, 1fr) 320px;
}

.chat-placeholder {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 100%;
  padding: 24px;
  text-align: center;
  background-color: var(--chat-bg);
  background-image:
    radial-gradient(circle at 22px 26px, var(--chat-pattern-dot2) 0 3px, transparent 4px),
    radial-gradient(circle at 118px 96px, var(--chat-pattern-dot) 0 26px, transparent 27px);
  background-size: 190px 190px;
}

.chat-placeholder__icon {
  display: grid;
  place-items: center;
  width: 78px;
  height: 78px;
  margin-bottom: 8px;
  border-radius: 24px;
  color: #fff;
  background: linear-gradient(150deg, #3ab6f5, #1b8ddd);
  box-shadow: 0 18px 34px -16px rgba(27, 141, 221, 0.65);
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

/* ---------- Info panel ---------- */

.info-panel {
  display: flex;
  flex-direction: column;
  min-width: 0;
  min-height: 0;
  border-left: 1px solid var(--line);
  background: var(--sidebar-bg);
  overflow: hidden;
}

.info-panel__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  padding: 16px 16px 12px;
  border-bottom: 1px solid var(--line);
}

.info-panel__title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--ink);
}

.info-panel__close {
  display: grid;
  place-items: center;
  width: 34px;
  height: 34px;
  border: 0;
  border-radius: 10px;
  background: transparent;
  color: var(--muted);
}

.info-panel__close:hover {
  background: var(--surface-hover);
  color: var(--ink);
}

.info-panel__body {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  padding: 18px 16px;
  display: flex;
  flex-direction: column;
  gap: 16px;
}

.info-hero {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 8px 8px 4px;
  text-align: center;
}

.info-hero__avatar {
  display: grid;
  place-items: center;
  width: 72px;
  height: 72px;
  margin-bottom: 6px;
  border-radius: 50%;
  color: #fff;
  font-size: 24px;
  font-weight: 700;
  box-shadow: var(--shadow-md);
  overflow: hidden;
}
.info-hero__img { width:100%; height:100%; object-fit:cover; display:block; }

.info-hero__name {
  margin: 0;
  font-size: 17px;
  font-weight: 700;
  color: var(--ink);
  overflow-wrap: anywhere;
}

.info-hero__sub,
.info-hero__username {
  margin: 0;
  font-size: 13px;
  color: var(--muted);
  overflow-wrap: anywhere;
}

.info-hero__username {
  color: var(--tg-blue-dark);
}

.info-search {
  position: relative;
  display: flex;
  align-items: center;
}

.info-search__icon {
  position: absolute;
  left: 12px;
  color: var(--muted);
  pointer-events: none;
}

.info-search__input {
  width: 100%;
  height: 40px;
  padding: 0 12px 0 36px;
  border: 1px solid var(--line);
  border-radius: 11px;
  background: var(--surface-2);
  color: var(--ink);
  font-size: 13.5px;
  outline: none;
}

.info-search__input:focus {
  border-color: var(--tg-blue);
  box-shadow: 0 0 0 4px rgba(42, 171, 238, 0.1);
}

.info-section {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.info-section__head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.info-section__title {
  font-size: 13px;
  font-weight: 700;
  color: var(--ink);
}

.info-section__count {
  font-size: 12px;
  color: var(--muted);
}

.info-section__empty {
  margin: 0;
  font-size: 13px;
  line-height: 1.45;
  color: var(--muted);
}

.media-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.media-list__item {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 10px;
  border-radius: 10px;
  background: var(--surface-2);
  border: 1px solid var(--line-soft);
}

.media-list__icon {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 9px;
  background: var(--tg-blue-soft);
  color: var(--tg-blue-dark);
  flex: none;
}

.media-list__text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.media-list__name,
.media-list__meta {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.media-list__name {
  font-size: 13px;
  font-weight: 600;
  color: var(--ink);
}

.media-list__meta {
  font-size: 11.5px;
  color: var(--muted);
}

/* ---------- Responsive ---------- */

@media (max-width: 1280px) {
  .chat-main--with-info {
    grid-template-columns: minmax(0, 1fr) 280px;
  }
}

@media (max-width: 1080px) {
  .chat-window {
    grid-template-columns: 72px 300px minmax(0, 1fr);
  }
  .chat-window.chat-window--compact {
    grid-template-columns: 72px 84px minmax(0, 1fr);
  }
  .chat-main--with-info {
    grid-template-columns: minmax(0, 1fr);
  }
  .info-panel {
    position: absolute;
    top: 0;
    right: 0;
    bottom: 0;
    width: min(340px, 100%);
    z-index: 20;
    box-shadow: var(--shadow-lg);
  }
  .chat-area {
    position: relative;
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

  .nav-rail {
    display: none;
  }

  .chat-window:not(.chat-window--chat-open) .chat-area {
    display: none;
  }

  .chat-window--chat-open .sidebar {
    display: none;
  }

  .chat-window.chat-window--compact {
    grid-template-columns: 84px minmax(0, 1fr);
  }
  .chat-window.chat-window--compact:not(.chat-window--chat-open) {
    grid-template-columns: 84px;
  }
  .chat-window--compact:not(.chat-window--chat-open) .chat-area {
    display: none;
  }
  .chat-window--compact.chat-window--chat-open .sidebar {
    display: flex;
  }
  .chat-window--compact.chat-window--chat-open .chat-area {
    display: flex;
  }

  .sidebar {
    border-right: 0;
  }
  .chat-window--compact .sidebar {
    border-right: 1px solid var(--line);
  }

  .sidebar__top {
    padding: 14px 14px 8px;
  }

  .sidebar__search {
    margin: 0 12px 8px;
  }

  .sidebar__list {
    padding: 2px 6px calc(10px + env(safe-area-inset-bottom, 0px));
  }

  .info-panel {
    width: 100%;
  }
}
.global-player { display:flex; align-items:center; gap:12px; padding:10px 14px; border-bottom:1px solid var(--line); background:var(--surface); min-height:68px; position:sticky; top:0; z-index:5; }
.global-player__controls { display:flex; align-items:center; gap:6px; flex:none; }
.global-player__btn { width:36px; height:36px; border:0; border-radius:10px; display:grid; place-items:center; background:var(--tg-blue); color:#fff; flex:none; }
.global-player__btn--ghost { background:transparent; color:var(--muted); }
.global-player__btn--ghost:hover { background:var(--surface-3); color:var(--ink); }
.global-player__meta { min-width:0; flex:1; display:flex; flex-direction:column; gap:4px; }
.global-player__title { font-size:13px; font-weight:600; color:var(--ink); white-space:nowrap; overflow:hidden; text-overflow:ellipsis; }
.global-player__range { width:100%; }
.global-player__time { font-size:12px; color:var(--muted); font-variant-numeric: tabular-nums; white-space:nowrap; min-width:84px; text-align:right; }
.global-player__volume { display:flex; align-items:center; gap:8px; color:var(--muted); min-width:140px; }
.global-player__volume-range { width:100%; }
</style>
