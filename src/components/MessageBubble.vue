<script setup lang="ts">
import { computed, ref } from 'vue'
import UiIcon from './UiIcon.vue'
import MediaContent from './MediaContent.vue'
import { useSpeechSynthesis } from '../composables/useSpeechSynthesis'
import type { ChatMessage } from '../telegram/chat'
import { formatMessageTime } from '../utils/format'

const props = defineProps<{
  message: ChatMessage
  peerId: string
  showSender: boolean
  isFirstInGroup: boolean
  isLastInGroup: boolean
  /** For outgoing messages: the peer has read this message. */
  read: boolean
}>()

const emit = defineEmits<{ 'session-expired': [] }>()

const textEl = ref<HTMLElement | null>(null)
const speech = useSpeechSynthesis(textEl, { lang: () => 'uk-UA' })

const isoDate = computed(() => {
  const seconds = props.message.date > 0 ? props.message.date : Math.floor(Date.now() / 1000)
  return new Date(seconds * 1000).toISOString()
})

const speakLabel = computed(() => {
  if (speech.speaking.value) return 'Зупинити озвучення повідомлення'
  return 'Озвучити текст повідомлення'
})
</script>

<template>
  <article
    class="msg"
    :class="{
      'msg--out': message.out,
      'msg--in': !message.out,
      'msg--service': Boolean(message.actionText),
      'msg--first': isFirstInGroup,
      'msg--last': isLastInGroup,
      'msg--pending': message.pending,
    }"
    :aria-busy="message.pending ? 'true' : undefined"
  >
    <div v-if="message.actionText" class="msg-service" role="note">
      <span class="msg-service__text">{{ message.actionText }}</span>
    </div>

    <div
      v-else
      class="bubble"
      :class="{
        'bubble--has-media': Boolean(message.media),
        'bubble--media-only': Boolean(message.media) && !message.text,
        'bubble--text-only': !message.media && Boolean(message.text),
      }"
    >
      <p v-if="showSender && message.senderName" class="bubble__sender">{{ message.senderName }}</p>

      <MediaContent
        v-if="message.media"
        :message="message"
        :peer-id="peerId"
        :out="message.out"
        @session-expired="emit('session-expired')"
      />

      <p v-if="message.text" ref="textEl" class="bubble__text">{{ message.text }}</p>

      <div class="bubble__meta">
        <button
          v-if="message.text"
          class="bubble__speak"
          type="button"
          :aria-label="speakLabel"
          :aria-pressed="speech.speaking.value"
          :title="speech.speaking.value ? 'Зупинити озвучення' : 'Озвучити текст'"
          @click="speech.toggle()"
        >
          <UiIcon :name="speech.speaking.value ? 'volume-x' : 'volume'" :size="14" />
        </button>
        <time class="bubble__time" :datetime="isoDate">{{ formatMessageTime(message.date) }}</time>
        <span v-if="message.pending" class="bubble__status" role="status" aria-label="Надсилається">
          <UiIcon name="clock" :size="13" />
        </span>
        <span
          v-else-if="message.out"
          class="bubble__status"
          :class="{ 'bubble__status--read': read }"
          :aria-label="read ? 'Прочитано' : 'Надіслано'"
          :title="read ? 'Прочитано' : 'Надіслано'"
        >
          <UiIcon :name="read ? 'check-check' : 'check'" :size="15" />
        </span>
      </div>
    </div>

    <p
      v-if="!message.actionText && speech.error.value"
      class="msg-speech-hint"
      :class="{ 'msg-speech-hint--out': message.out }"
      role="status"
    >
      {{ speech.error.value }}
    </p>
  </article>
</template>

<style scoped>
.msg {
  display: flex;
  flex-direction: column;
  gap: 2px;
  max-width: 100%;
}

.msg--in {
  align-items: flex-start;
}

.msg--out {
  align-items: flex-end;
}

.msg--first:not(.msg--service) {
  margin-top: 9px;
}

.msg:not(.msg--first):not(.msg--service) {
  margin-top: 6px;
}

.msg--service {
  align-items: center;
  margin: 8px 0;
}

.msg-speech-hint {
  max-width: min(78%, 580px);
  margin: 2px 6px 0;
  font-size: 11.5px;
  line-height: 1.35;
  color: var(--muted);
  text-align: left;
}

.msg--out .msg-speech-hint {
  text-align: right;
}

.msg-speech-hint--out {
  text-align: right;
}

/* ---------- Service pill ---------- */

.msg-service {
  max-width: min(86%, 460px);
  padding: 5px 12px;
  border-radius: 999px;
  background: var(--day-pill-bg);
  color: #fff;
  font-size: 12px;
  line-height: 1.4;
  text-align: center;
  backdrop-filter: blur(6px);
}

.msg-service__text {
  overflow-wrap: anywhere;
}

/* ---------- Bubble ---------- */

.bubble {
  position: relative;
  max-width: min(78%, 580px);
  padding: 7px 11px 5px;
  border-radius: 17px;
  font-size: 14.5px;
  line-height: 1.42;
  text-align: left;
  overflow-wrap: anywhere;
  animation: bubble-in 0.18s ease both;
}

.bubble::after {
  content: '';
  display: block;
  clear: both;
}

.msg--in .bubble {
  color: var(--bubble-in-text);
  background: var(--bubble-in);
  border-bottom-left-radius: 5px;
  box-shadow: var(--shadow-sm);
}

.msg--out .bubble {
  color: var(--bubble-out-text);
  background: var(--bubble-out);
  border-bottom-right-radius: 5px;
  box-shadow: 0 8px 18px -12px rgba(21, 130, 205, 0.75);
}

.msg--out:not(.msg--last) .bubble,
.msg--in:not(.msg--last) .bubble {
  border-bottom-left-radius: 17px;
  border-bottom-right-radius: 17px;
}

.bubble--has-media {
  padding: 5px;
}

.bubble--has-media .bubble__text {
  margin: 4px 6px 0;
}

.bubble--has-media .bubble__meta {
  margin: 1px 4px 1px 8px;
}

.bubble--media-only .bubble__meta {
  margin-top: 2px;
}

.bubble--text-only {
  padding-bottom: 4px;
}

.bubble__sender {
  margin: 0 2px 3px;
  font-size: 12.5px;
  font-weight: 700;
  line-height: 1.25;
  color: var(--tg-blue-dark);
}

.msg--out .bubble__sender {
  color: rgba(255, 255, 255, 0.92);
}

.bubble__text {
  margin: 0;
  white-space: pre-wrap;
  overflow-wrap: anywhere;
  word-break: break-word;
  font-size: 14.5px;
  line-height: 1.42;
}

@supports (text-wrap: pretty) {
  .bubble__text {
    text-wrap: pretty;
  }
}

.bubble__meta {
  float: right;
  display: inline-flex;
  align-items: center;
  gap: 3px;
  margin: 2px 0 0 8px;
  min-height: 19px;
  line-height: 1;
  white-space: nowrap;
  user-select: none;
}

.bubble__speak {
  display: grid;
  place-items: center;
  width: 24px;
  height: 24px;
  margin: 0 1px 0 0;
  padding: 0;
  border: 0;
  border-radius: 7px;
  color: var(--tg-blue-dark);
  background: transparent;
  transition:
    background-color 0.15s ease,
    color 0.15s ease;
}

.bubble__speak:hover {
  background: var(--tg-blue-soft);
}

.msg--out .bubble__speak {
  color: rgba(255, 255, 255, 0.92);
}

.msg--out .bubble__speak:hover {
  background: rgba(255, 255, 255, 0.2);
  color: #fff;
}

.bubble__speak[aria-pressed='true'] {
  background: rgba(255, 226, 122, 0.95);
  color: #152536;
}

.bubble__speak:focus-visible {
  outline: 2px solid rgba(42, 171, 238, 0.6);
  outline-offset: 1px;
}

.msg--out .bubble__speak:focus-visible {
  outline-color: rgba(255, 255, 255, 0.85);
}

.bubble__time {
  font-size: 10.5px;
  font-weight: 500;
  font-variant-numeric: tabular-nums;
  opacity: 0.72;
}

.msg--out .bubble__time {
  opacity: 0.86;
}

.bubble__status {
  display: inline-grid;
  place-items: center;
  margin-left: 1px;
  margin-top: -2px;
  opacity: 0.8;
}

.msg--out .bubble__status {
  color: rgba(255, 255, 255, 0.86);
  opacity: 1;
}

.msg--out .bubble__status--read {
  color: #fff;
}

.msg--pending .bubble {
  opacity: 0.7;
}

@keyframes bubble-in {
  from {
    opacity: 0;
    transform: translateY(5px) scale(0.985);
  }
  to {
    opacity: 1;
    transform: none;
  }
}

@media (max-width: 640px) {
  .bubble {
    max-width: 86%;
    font-size: 15px;
  }

  .bubble__text {
    font-size: 15px;
  }

  .msg-service {
    max-width: 92%;
  }
}
</style>
