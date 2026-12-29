import { markRaw } from 'vue'
import { Api, utils } from 'teleproto'
import { MessageRead, NewMessage } from 'teleproto/events'
import { ensureClient } from './client'
import { UiError, isSessionInvalidError } from './errors'
import { avatarGradient, initialsOf } from '../utils/avatar'

export type DialogKind = 'saved' | 'user' | 'bot' | 'group' | 'channel'

export interface ChatDialog {
  id: string
  /** Opaque MTProto input peer used by the data layer only. */
  peer: Api.TypeInputPeer
  title: string
  subtitle: string
  username: string | null
  initials: string
  gradient: string
  avatarUrl?: string
  kind: DialogKind
  isSelf: boolean
  isGroup: boolean
  isChannel: boolean
  verified: boolean
  /** Broadcast channels are read-only unless the current account may post there. */
  canWrite: boolean
  pinned: boolean
  unreadCount: number
  unreadMentionsCount: number
  lastMessageDate: number
  lastMessagePreview: string
  lastMessageOut: boolean
  lastMessageId: number
  readOutboxMaxId: number
  readInboxMaxId: number
}

export type MediaKind = 'photo' | 'video' | 'videoNote' | 'voice' | 'audio' | 'sticker' | 'gif' | 'file'

export interface MediaInfo {
  kind: MediaKind
  label: string
  mime: string
  fileName: string | null
  duration: number | null
  size: number | null
  width: number | null
  height: number | null
  /** Can be rendered in an audio/video element. */
  canPlay: boolean
  /** Contains a speech track that can be transcribed. */
  hasAudio: boolean
  /** Safe to show inline as an image once downloaded. */
  isImage: boolean
  spoiler: boolean
}

export interface ChatMessage {
  key: string
  id: number
  peerId: string
  senderId: string | null
  senderName: string
  out: boolean
  date: number
  text: string
  media: MediaInfo | null
  actionText: string | null
  pending?: boolean
}

export interface ReadEvent {
  peerId: string
  maxId: number
  outbox: boolean
  inbox: boolean
}

export interface ChatUpdateHandlers {
  onMessage: (message: ChatMessage) => void
  onRead: (event: ReadEvent) => void
}

// Raw messages are kept outside reactive state so media can be downloaded on demand.
const rawMessages = new Map<string, Api.Message>()
const mediaCache = new Map<string, Blob>()
const MAX_RAW_MESSAGES = 800
const MAX_CACHED_MEDIA = 24

function rawKey(peerId: string, messageId: number): string {
  return `${peerId}:${messageId}`
}

function registerRaw(peerId: string, message: Api.Message): void {
  const key = rawKey(peerId, message.id)
  rawMessages.delete(key)
  rawMessages.set(key, message)
  if (rawMessages.size > MAX_RAW_MESSAGES) {
    const oldest = rawMessages.keys().next().value
    if (oldest) rawMessages.delete(oldest)
  }
}

function rememberMedia(key: string, blob: Blob): void {
  mediaCache.delete(key)
  mediaCache.set(key, blob)
  if (mediaCache.size > MAX_CACHED_MEDIA) {
    const oldest = mediaCache.keys().next().value
    if (oldest) mediaCache.delete(oldest)
  }
}

function entityDisplayName(entity: unknown): string {
  if (entity instanceof Api.User || entity instanceof Api.Chat || entity instanceof Api.Channel) {
    return utils.getDisplayName(entity as never) || 'Без назви'
  }
  return 'Без назви'
}

function actionText(action: Api.TypeMessageAction | undefined): string | null {
  if (!action) return null
  if (action instanceof Api.MessageActionChatCreate) return `Групу «${action.title}» створено`
  if (action instanceof Api.MessageActionChannelCreate) return `Канал «${action.title}» створено`
  if (action instanceof Api.MessageActionChatEditTitle) return `Назву змінено на «${action.title}»`
  if (action instanceof Api.MessageActionChatAddUser) return 'Учасників додано до групи'
  if (action instanceof Api.MessageActionChatDeleteUser) return 'Учасника видалено з групи'
  if (action instanceof Api.MessageActionChatJoinedByLink) return 'Новий учасник приєднався за посиланням'
  if (action instanceof Api.MessageActionPinMessage) return 'Повідомлення закріплено'
  if (action instanceof Api.MessageActionHistoryClear) return 'Історію очищено'
  return 'Системне повідомлення'
}

function photoDimensions(media: Api.MessageMediaPhoto): { width: number | null; height: number | null } {
  const photo = media.photo
  if (!(photo instanceof Api.Photo)) return { width: null, height: null }
  let best: { width: number; height: number } | null = null
  for (const size of photo.sizes ?? []) {
    const candidate = size as unknown as { w?: number; h?: number }
    if (typeof candidate.w === 'number' && typeof candidate.h === 'number') {
      if (!best || candidate.w * candidate.h > best.width * best.height) {
        best = { width: candidate.w, height: candidate.h }
      }
    }
  }
  return best ?? { width: null, height: null }
}

function mediaInfoFrom(media: Api.TypeMessageMedia | undefined | null): MediaInfo | null {
  if (!media || media instanceof Api.MessageMediaEmpty) return null
  if (media instanceof Api.MessageMediaWebPage || media instanceof Api.MessageMediaUnsupported) return null

  const spoiler = Boolean((media as { spoiler?: boolean }).spoiler)

  if (media instanceof Api.MessageMediaPhoto) {
    const dims = photoDimensions(media)
    return {
      kind: 'photo',
      label: 'Фото',
      mime: 'image/jpeg',
      fileName: null,
      duration: null,
      size: null,
      width: dims.width,
      height: dims.height,
      canPlay: false,
      hasAudio: false,
      isImage: true,
      spoiler,
    }
  }

  if (media instanceof Api.MessageMediaDocument && media.document instanceof Api.Document) {
    const doc = media.document
    const attrs = doc.attributes ?? []
    const audio = attrs.find((a): a is Api.DocumentAttributeAudio => a instanceof Api.DocumentAttributeAudio)
    const video = attrs.find((a): a is Api.DocumentAttributeVideo => a instanceof Api.DocumentAttributeVideo)
    const sticker = attrs.find((a): a is Api.DocumentAttributeSticker => a instanceof Api.DocumentAttributeSticker)
    const animated = attrs.some((a) => a instanceof Api.DocumentAttributeAnimated)
    const fileNameAttr = attrs.find(
      (a): a is Api.DocumentAttributeFilename => a instanceof Api.DocumentAttributeFilename,
    )
    const mime = doc.mimeType || 'application/octet-stream'
    const base = {
      mime,
      size: Number(doc.size) || null,
      spoiler,
    }

    if (sticker) {
      return {
        ...base,
        kind: 'sticker',
        label: 'Стікер',
        fileName: null,
        duration: null,
        width: null,
        height: null,
        canPlay: false,
        hasAudio: false,
        isImage: mime.startsWith('image/'),
      }
    }

    if (audio) {
      const voice = Boolean(audio.voice)
      const title = [audio.performer, audio.title].filter(Boolean).join(' — ')
      return {
        ...base,
        kind: voice ? 'voice' : 'audio',
        label: voice ? 'Голосове повідомлення' : 'Аудіо',
        fileName: title || fileNameAttr?.fileName || null,
        duration: audio.duration ?? null,
        width: null,
        height: null,
        canPlay: true,
        hasAudio: true,
        isImage: false,
      }
    }

    if (video) {
      const round = Boolean(video.roundMessage)
      return {
        ...base,
        kind: round ? 'videoNote' : 'video',
        label: round ? 'Відеоповідомлення' : 'Відео',
        fileName: fileNameAttr?.fileName || null,
        duration: video.duration ?? null,
        width: video.w ?? null,
        height: video.h ?? null,
        canPlay: true,
        hasAudio: true,
        isImage: false,
      }
    }

    if (animated) {
      return {
        ...base,
        kind: 'gif',
        label: 'GIF',
        fileName: fileNameAttr?.fileName || null,
        duration: null,
        width: null,
        height: null,
        canPlay: true,
        hasAudio: false,
        isImage: false,
      }
    }

    return {
      ...base,
      kind: 'file',
      label: 'Файл',
      fileName: fileNameAttr?.fileName || null,
      duration: null,
      width: null,
      height: null,
      canPlay: false,
      hasAudio: false,
      isImage: mime.startsWith('image/'),
    }
  }

  if (media instanceof Api.MessageMediaGeo || media instanceof Api.MessageMediaGeoLive) {
    return {
      kind: 'file',
      label: 'Геолокація',
      mime: '',
      fileName: null,
      duration: null,
      size: null,
      width: null,
      height: null,
      canPlay: false,
      hasAudio: false,
      isImage: false,
      spoiler: false,
    }
  }
  if (media instanceof Api.MessageMediaContact) {
    return {
      kind: 'file',
      label: 'Контакт',
      mime: '',
      fileName: [media.firstName, media.lastName].filter(Boolean).join(' ') || null,
      duration: null,
      size: null,
      width: null,
      height: null,
      canPlay: false,
      hasAudio: false,
      isImage: false,
      spoiler: false,
    }
  }
  if (media instanceof Api.MessageMediaPoll) {
    return {
      kind: 'file',
      label: 'Опитування',
      mime: '',
      fileName: media.poll?.question?.text ?? null,
      duration: null,
      size: null,
      width: null,
      height: null,
      canPlay: false,
      hasAudio: false,
      isImage: false,
      spoiler: false,
    }
  }
  if (media instanceof Api.MessageMediaDice) {
    return {
      kind: 'file',
      label: 'Гра',
      mime: '',
      fileName: media.emoticon ?? null,
      duration: null,
      size: null,
      width: null,
      height: null,
      canPlay: false,
      hasAudio: false,
      isImage: false,
      spoiler: false,
    }
  }
  if (media instanceof Api.MessageMediaStory) {
    return {
      kind: 'file',
      label: 'Історія',
      mime: '',
      fileName: null,
      duration: null,
      size: null,
      width: null,
      height: null,
      canPlay: false,
      hasAudio: false,
      isImage: false,
      spoiler: false,
    }
  }

  return {
    kind: 'file',
    label: 'Вкладення',
    mime: '',
    fileName: null,
    duration: null,
    size: null,
    width: null,
    height: null,
    canPlay: false,
    hasAudio: false,
    isImage: false,
    spoiler: false,
  }
}

function collapse(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

/** Short preview for the dialog list. */
export function previewOfMessage(message: Api.TypeMessage | undefined | null): string {
  if (!message || message instanceof Api.MessageEmpty) return ''
  if (message instanceof Api.MessageService) return actionText(message.action) ?? 'Системне повідомлення'
  const text = collapse(message.message ?? '')
  if (text) return text
  const media = mediaInfoFrom(message.media)
  return media?.label ?? 'Повідомлення'
}

function senderLabel(raw: Api.Message, currentUserId: string): { name: string; id: string | null } {
  const sender = raw.sender
  const senderId = raw.senderId ? String(raw.senderId) : null
  const isSelf = currentUserId !== '' && senderId === currentUserId
  if (isSelf) return { name: 'Ви', id: senderId }
  if (sender) return { name: entityDisplayName(sender), id: senderId }
  return { name: '', id: senderId }
}

export function toChatMessage(raw: Api.Message | Api.MessageService, peerId: string, currentUserId: string): ChatMessage {
  if (raw instanceof Api.MessageService) {
    return {
      key: `${peerId}:${raw.id}`,
      id: raw.id,
      peerId,
      senderId: raw.fromId ? String(raw.senderId ?? '') || null : null,
      senderName: '',
      out: Boolean(raw.out),
      date: raw.date,
      text: '',
      media: null,
      actionText: actionText(raw.action) ?? 'Системне повідомлення',
    }
  }

  registerRaw(peerId, raw)
  const media = mediaInfoFrom(raw.media)
  const { name, id } = senderLabel(raw, currentUserId)
  const isOwnChat = peerId === currentUserId
  const text = raw.message ?? ''

  return {
    key: `${peerId}:${raw.id}`,
    id: raw.id,
    peerId,
    senderId: currentUserId && isOwnChat ? currentUserId : id,
    senderName: currentUserId && isOwnChat ? 'Ви' : name,
    out: Boolean(raw.out),
    date: raw.date,
    text,
    media,
    actionText: null,
  }
}

/** Dialog-list preview line for a live or freshly sent message. */
export function previewForDialog(dialog: Pick<ChatDialog, 'isGroup' | 'isSelf'>, message: ChatMessage): string {
  if (message.actionText) return message.actionText
  const base = collapse(message.text) || message.media?.label || 'Повідомлення'
  const sender = !message.out && dialog.isGroup && message.senderName && message.senderName !== 'Ви' ? message.senderName : ''
  const prefix = message.out ? 'Ви: ' : sender ? `${sender}: ` : ''
  return collapse(prefix + base)
}

function dialogKind(entity: unknown, isSelf: boolean): DialogKind {
  if (isSelf) return 'saved'
  if (entity instanceof Api.User) return entity.bot ? 'bot' : 'user'
  if (entity instanceof Api.Channel) {
    return entity.broadcast ? 'channel' : 'group'
  }
  return 'group'
}

function dialogSubtitle(entity: unknown, kind: DialogKind): string {
  if (kind === 'saved') return 'Збережені повідомлення'
  if (entity instanceof Api.User) {
    if (kind === 'bot') return 'бот'
    if (entity.status instanceof Api.UserStatusOnline) return 'в мережі'
    if (entity.status instanceof Api.UserStatusRecently) return 'нещодавно'
    return entity.username ? `@${entity.username}` : 'користувач Telegram'
  }
  if (entity instanceof Api.Channel) {
    const count = entity.participantsCount
    const suffix = count ? ` · ${count} ${kind === 'channel' ? 'підписників' : 'учасників'}` : ''
    return (kind === 'channel' ? 'канал' : 'група') + suffix
  }
  if (entity instanceof Api.Chat) {
    const count = entity.participantsCount
    return 'група' + (count ? ` · ${count} учасників` : '')
  }
  return ''
}

/** Pinned dialogs stay on top; everything else is ordered by the latest message. */
export function sortDialogs(dialogs: ChatDialog[]): ChatDialog[] {
  return dialogs.slice().sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.lastMessageDate - a.lastMessageDate)
}

export async function fetchDialogs(currentUserId: string, limit = 80): Promise<ChatDialog[]> {
  const tg = await ensureClient()
  const rawDialogs = await tg.getDialogs({ limit })
  const dialogs: ChatDialog[] = []

  for (const raw of rawDialogs) {
    if (raw.archived || !raw.entity || !raw.inputEntity) continue
    const entity = raw.entity
    const id = String(raw.id ?? utils.getPeerId(entity))
    const isSelf =
      entity instanceof Api.User && (Boolean(entity.self) || (currentUserId !== '' && id === currentUserId))
    const kind = dialogKind(entity, isSelf)
    const title = isSelf ? 'Збережене' : raw.name || entityDisplayName(entity)
    const username =
      entity instanceof Api.User || entity instanceof Api.Channel ? (entity.username ?? null) : null
    const verified =
      (entity instanceof Api.User || entity instanceof Api.Channel) && Boolean(entity.verified)
    const top = raw.message
    const topMessage = top instanceof Api.Message && !(top instanceof Api.MessageService) ? top : null
    const isGroup = kind === 'group'
    const senderName =
      isGroup && topMessage && !topMessage.out ? senderLabel(topMessage, currentUserId).name : ''

    let preview = previewOfMessage(top)
    if (preview) {
      const prefix = topMessage?.out ? 'Ви: ' : senderName && senderName !== 'Ви' ? `${senderName}: ` : ''
      preview = collapse(prefix + preview)
    }

    const canWrite =
      entity instanceof Api.Channel && entity.broadcast
        ? Boolean(entity.creator || entity.adminRights?.postMessages)
        : true

    const unreadCount = isSelf ? 0 : (raw.unreadCount ?? 0)
    const unreadMentionsCount = isSelf ? 0 : (raw.unreadMentionsCount ?? 0)
    const dialogData = raw.dialog
    const readOutboxMaxId =
      dialogData instanceof Api.Dialog ? Number(dialogData.readOutboxMaxId ?? 0) : 0
    const readInboxMaxId = dialogData instanceof Api.Dialog ? Number(dialogData.readInboxMaxId ?? 0) : 0

    dialogs.push({
      id,
      peer: markRaw(raw.inputEntity),
      title,
      subtitle: dialogSubtitle(entity, kind),
      username,
      initials: isSelf ? '★' : initialsOf(title),
      gradient: isSelf ? 'linear-gradient(135deg, #3ab6f5 0%, #1467c4 100%)' : avatarGradient(id),
      kind,
      isSelf,
      isGroup,
      isChannel: entity instanceof Api.Channel,
      verified,
      canWrite,
      pinned: Boolean(raw.pinned),
      unreadCount,
      unreadMentionsCount,
      lastMessageDate: top?.date ?? raw.date ?? 0,
      lastMessagePreview: preview || 'Немає повідомлень',
      lastMessageOut: Boolean(topMessage?.out),
      lastMessageId: top?.id ?? 0,
      readOutboxMaxId,
      readInboxMaxId,
    })
  }

  return sortDialogs(dialogs)
}

export interface FetchMessagesOptions {
  limit?: number
  offsetId?: number
}

/** Returns a chronological page (oldest first). */
export async function fetchMessages(
  peer: Api.TypeInputPeer,
  peerId: string,
  currentUserId: string,
  options: FetchMessagesOptions = {},
): Promise<ChatMessage[]> {
  const tg = await ensureClient()
  const rawList = await tg.getMessages(peer, {
    limit: options.limit ?? 40,
    offsetId: options.offsetId ?? 0,
  })

  // getMessages is typed as Api.Message[] but may also return service messages and empties at runtime.
  const usable: Array<Api.Message | Api.MessageService> = []
  for (const item of rawList as unknown[]) {
    if (item instanceof Api.Message || item instanceof Api.MessageService) usable.push(item)
  }

  for (const message of usable) {
    if (message instanceof Api.Message && message.fromId && !message.sender) {
      try {
        await message.getSender()
      } catch {
        // Sender may be unavailable (deleted account); the bubble just omits the name.
      }
    }
  }

  return usable.map((message) => toChatMessage(message, peerId, currentUserId)).reverse()
}

export async function sendChatMessage(
  peer: Api.TypeInputPeer,
  peerId: string,
  text: string,
  currentUserId: string,
): Promise<ChatMessage> {
  const tg = await ensureClient()
  const raw = await tg.sendMessage(peer, { message: text, parseMode: false })
  return toChatMessage(raw, peerId, currentUserId)
}

/** Tells Telegram the dialog was read up to `maxId` (the latest known message by default). */
export async function markDialogRead(peer: Api.TypeInputPeer, maxId: number): Promise<void> {
  if (!peer || maxId <= 0) return
  const tg = await ensureClient()
  await tg.markAsRead(peer, undefined, { maxId })
}

function mediaMimeFor(raw: Api.Message): string | null {
  const info = mediaInfoFrom(raw.media)
  return info?.mime || null
}

export interface DownloadOptions {
  onProgress?: (loaded: number, total: number) => void
  signal?: AbortSignal
}

/** Downloads (or reuses) the attachment of a message as a Blob. */
export async function downloadMessageMedia(
  peerId: string,
  messageId: number,
  options: DownloadOptions = {},
): Promise<Blob> {
  const key = rawKey(peerId, messageId)
  const cached = mediaCache.get(key)
  if (cached) return cached

  const raw = rawMessages.get(key)
  if (!raw) throw new UiError('Повідомлення більше недоступне. Оновіть історію чату.')
  if (!raw.media) throw new UiError('У цього повідомлення немає вкладення.')

  const tg = await ensureClient()
  let result: string | Uint8Array | undefined
  try {
    result = await tg.downloadMedia(raw, {
      signal: options.signal,
      progressCallback: (loaded, total) => {
        options.onProgress?.(Number(loaded), Number(total))
      },
    })
  } catch (error) {
    if (options.signal?.aborted || isSessionInvalidError(error)) throw error
    throw new UiError('Не вдалося завантажити вкладення. Перевірте з’єднання й спробуйте ще раз.')
  }

  if (!result || typeof result === 'string') {
    throw new UiError('Не вдалося завантажити вкладення. Спробуйте ще раз.')
  }

  const bytes = new Uint8Array(result)
  const blob = new Blob([bytes], { type: mediaMimeFor(raw) ?? 'application/octet-stream' })
  rememberMedia(key, blob)
  return blob
}

/** Subscribes to live messages and read receipts. Returns an unsubscribe function. */
export function subscribeChatUpdates(
  currentUserId: string,
  handlers: ChatUpdateHandlers,
): () => void {
  let disposed = false
  let tg: Awaited<ReturnType<typeof ensureClient>> | null = null
  const newMessageBuilder = new NewMessage({})
  const readBuilder = new MessageRead({})

  const onNewMessage = (event: { message: Api.Message }) => {
    if (disposed) return
    const raw = event.message
    try {
      const peerId = String(utils.getPeerId(raw.peerId))
      registerRaw(peerId, raw)
      handlers.onMessage(toChatMessage(raw, peerId, currentUserId))
    } catch {
      // A malformed update should never break the chat UI.
    }
  }

  const onRead = (event: { chatId?: unknown; maxId: number; outbox: boolean; inbox: boolean; contents?: boolean }) => {
    if (disposed || event.contents) return
    const chatId = event.chatId
    if (chatId === undefined || chatId === null) return
    try {
      handlers.onRead({
        peerId: String(utils.getPeerId(chatId as never)),
        maxId: event.maxId,
        outbox: Boolean(event.outbox),
        inbox: Boolean(event.inbox),
      })
    } catch {
      // Ignore updates for peers we cannot resolve.
    }
  }

  void ensureClient()
    .then((client) => {
      if (disposed) return
      tg = client
      client.addEventHandler(onNewMessage, newMessageBuilder)
      client.addEventHandler(onRead, readBuilder)
    })
    .catch(() => {
      // The caller shows a connection error from fetchDialogs; live updates simply stay off.
    })

  return () => {
    disposed = true
    if (!tg) return
    try {
      tg.removeEventHandler(onNewMessage, newMessageBuilder)
      tg.removeEventHandler(onRead, readBuilder)
    } catch {
      // The client may already be disconnected during logout.
    }
  }
}


export async function fetchDialogAvatar(peer: Api.TypeEntityLike): Promise<string | null> {
  try {
    const { downloadProfilePhoto } = await import('./client')
    return await downloadProfilePhoto(peer)
  } catch {
    return null
  }
}
