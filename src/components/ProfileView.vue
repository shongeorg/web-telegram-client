<script setup lang="ts">
import { computed, ref } from 'vue'
import TelegramLogo from './TelegramLogo.vue'
import UiIcon from './UiIcon.vue'
import type { Profile } from '../telegram/client'
import { formatPhone } from '../utils/format'

const props = defineProps<{ profile: Profile }>()
const emit = defineEmits<{ logout: []; back: [] }>()

const leaving = ref(false)

const avatarGradient = computed(() => {
  const gradients = [
    'linear-gradient(135deg, #3ab6f5 0%, #1673c9 100%)',
    'linear-gradient(135deg, #7c6cf6 0%, #4b3fd6 100%)',
    'linear-gradient(135deg, #2fc7b6 0%, #128d96 100%)',
    'linear-gradient(135deg, #f39a4a 0%, #db6a2b 100%)',
    'linear-gradient(135deg, #f26f9c 0%, #c93b78 100%)',
    'linear-gradient(135deg, #59b75c 0%, #2c8a52 100%)',
  ]
  let hash = 0
  for (const char of props.profile.id) hash = (hash * 31 + char.charCodeAt(0)) % 9973
  return gradients[hash % gradients.length]
})

const infoRows = computed(() => [
  {
    icon: 'phone',
    label: 'Телефон',
    value: formatPhone(props.profile.phone),
    muted: false,
    mono: false,
  },
  {
    icon: 'at',
    label: 'Імʼя користувача',
    value: props.profile.username ? `@${props.profile.username}` : 'Не вказано',
    muted: !props.profile.username,
    mono: false,
  },
  {
    icon: 'id',
    label: 'ID акаунта',
    value: props.profile.id,
    muted: false,
    mono: true,
  },
])

function handleLogout() {
  if (leaving.value) return
  leaving.value = true
  emit('logout')
}
</script>

<template>
  <div class="profile-view">
    <header class="topbar">
      <div class="brand">
        <span class="brand__logo"><TelegramLogo :size="24" /></span>
        <span>Telegram Web</span>
      </div>

      <div class="topbar__actions">
        <button class="back-btn" type="button" @click="emit('back')">
          <UiIcon name="chevron-left" :size="18" />
          До чатів
        </button>
        <button class="logout-btn" type="button" :disabled="leaving" @click="handleLogout">
          <span v-if="leaving" class="spinner spinner--blue" aria-hidden="true"></span>
          <UiIcon v-else name="logout" :size="17" />
          {{ leaving ? 'Виходимо…' : 'Вийти' }}
        </button>
      </div>
    </header>

    <main class="profile-main">
      <section class="profile-card" aria-label="Профіль Telegram">
        <div class="profile-cover">
          <div class="profile-avatar" :style="{ background: avatarGradient }" aria-hidden="true">
            {{ profile.initials }}
          </div>
        </div>

        <div class="profile-body">
          <div class="profile-name-row">
            <h1 class="profile-name">{{ profile.displayName }}</h1>
            <span v-if="profile.premium" class="premium">
              <UiIcon name="star" :size="13" />
              Telegram Premium
            </span>
          </div>
          <p class="profile-username" :class="{ 'profile-username--empty': !profile.username }">
            {{ profile.username ? `@${profile.username}` : 'Імʼя користувача не вказано' }}
          </p>

          <div class="status" role="status">
            <span class="status__icon"><UiIcon name="check" :size="15" /></span>
            <span>Ви в акаунті. Сесія збережена в цьому браузері.</span>
          </div>

          <dl class="info-list">
            <div v-for="row in infoRows" :key="row.label" class="info-row">
              <dt class="info-row__icon" aria-hidden="true"><UiIcon :name="row.icon" :size="19" /></dt>
              <dd class="info-row__text">
                <span class="info-row__label">{{ row.label }}</span>
                <span
                  class="info-row__value"
                  :class="{
                    'info-row__value--muted': row.muted,
                    'info-row__value--mono': row.mono,
                  }"
                >
                  {{ row.value }}
                </span>
              </dd>
            </div>
          </dl>

          <div class="profile-tip">
            <span class="profile-tip__icon" aria-hidden="true"><UiIcon name="subtitles" :size="20" /></span>
            <div>
              <p class="profile-tip__title">Чати вже доступні</p>
              <p class="profile-tip__text">
                Поверніться до списку розмов, щоб писати повідомлення, а в голосових і відео —
                вмикати субтитри з перекладом та озвучення тексту.
              </p>
            </div>
          </div>
        </div>
      </section>

      <p class="profile-foot">Vue 3 · Vite · teleproto (MTProto)</p>
    </main>
  </div>
</template>

<style scoped>
.profile-view {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  padding: 0 24px 36px;
}

.topbar {
  width: 100%;
  max-width: 1080px;
  margin: 0 auto;
  padding: 22px 4px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
}

.brand {
  display: flex;
  align-items: center;
  gap: 11px;
  font-size: 18px;
  font-weight: 700;
  letter-spacing: -0.01em;
}

.brand__logo {
  display: grid;
  place-items: center;
  width: 38px;
  height: 38px;
  border-radius: 12px;
  color: #fff;
  background: linear-gradient(150deg, #3ab6f5, #1c8fdf);
  box-shadow: 0 10px 20px -10px rgba(28, 143, 223, 0.7);
}

.topbar__actions {
  display: flex;
  align-items: center;
  gap: 10px;
}

.back-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  min-height: 42px;
  padding: 0 14px 0 9px;
  border-radius: 12px;
  border: 1px solid #cfe6f8;
  background: #eef7fe;
  font-size: 14.5px;
  font-weight: 600;
  color: #16679f;
  transition:
    color 0.15s ease,
    border-color 0.15s ease,
    background-color 0.15s ease;
}

.back-btn:hover {
  color: var(--tg-blue-deep);
  border-color: #b5dcf6;
  background: #e2f2fd;
}

.back-btn:focus-visible {
  outline: 3px solid rgba(42, 171, 238, 0.38);
  outline-offset: 2px;
}

.logout-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  min-height: 42px;
  padding: 0 16px;
  border-radius: 12px;
  border: 1px solid #d9e7f4;
  background: var(--surface);
  font-size: 14.5px;
  font-weight: 600;
  color: var(--ink-soft);
  transition:
    color 0.15s ease,
    border-color 0.15s ease,
    background-color 0.15s ease;
}

.logout-btn:hover:not(:disabled) {
  color: #b03127;
  border-color: #f2c7c2;
  background: #fff5f4;
}

.logout-btn:disabled {
  opacity: 0.7;
  cursor: default;
}

.logout-btn:focus-visible {
  outline: 3px solid rgba(42, 171, 238, 0.38);
  outline-offset: 2px;
}

.profile-main {
  flex: 1;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  padding: 12px 0 24px;
}

.profile-card {
  width: min(680px, 100%);
  overflow: hidden;
  border-radius: 30px;
  border: 1px solid var(--line);
  background: var(--surface);
  box-shadow:
    0 34px 80px -38px rgba(23, 86, 148, 0.4),
    0 2px 8px rgba(23, 86, 148, 0.04);
  animation: fade-up 0.35s ease both;
}

.profile-cover {
  position: relative;
  height: 132px;
  background: linear-gradient(120deg, #3ab6f5 0%, #1f8fe0 55%, #1668c0 100%);
}

.profile-cover::before,
.profile-cover::after {
  content: "";
  position: absolute;
  border-radius: 50%;
  pointer-events: none;
}

.profile-cover::before {
  width: 230px;
  height: 230px;
  right: -44px;
  top: -116px;
  background: rgba(255, 255, 255, 0.13);
}

.profile-cover::after {
  width: 150px;
  height: 150px;
  right: 126px;
  bottom: -84px;
  background: rgba(255, 255, 255, 0.09);
}

.profile-avatar {
  position: absolute;
  left: 36px;
  bottom: -46px;
  z-index: 1;
  display: grid;
  place-items: center;
  width: 104px;
  height: 104px;
  border-radius: 50%;
  border: 5px solid #fff;
  color: #fff;
  font-size: 36px;
  font-weight: 700;
  letter-spacing: 0.01em;
  box-shadow: 0 16px 30px -14px rgba(15, 73, 128, 0.55);
}

.profile-body {
  padding: 62px 38px 34px;
}

.profile-name-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
}

.profile-name {
  margin: 0;
  font-size: clamp(25px, 3vw, 31px);
  line-height: 1.15;
  font-weight: 700;
  letter-spacing: -0.02em;
  overflow-wrap: anywhere;
}

.premium {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid #f0d288;
  background: linear-gradient(135deg, #fff4d6 0%, #ffe2a1 100%);
  color: #855708;
  font-size: 12px;
  font-weight: 700;
  white-space: nowrap;
}

.premium svg {
  fill: currentColor;
}

.profile-username {
  margin: 4px 0 0;
  font-size: 16px;
  font-weight: 500;
  color: var(--tg-blue-dark);
  overflow-wrap: anywhere;
}

.profile-username--empty {
  color: var(--muted);
  font-weight: 400;
}

.status {
  margin-top: 22px;
  display: flex;
  align-items: center;
  gap: 11px;
  padding: 12px 15px;
  border-radius: 15px;
  border: 1px solid var(--success-line);
  background: var(--success-bg);
  color: var(--success);
  font-size: 14.5px;
  font-weight: 500;
  line-height: 1.4;
  text-align: left;
}

.status__icon {
  display: grid;
  place-items: center;
  flex: none;
  width: 26px;
  height: 26px;
  border-radius: 50%;
  background: #2e9d5d;
  color: #fff;
}

.info-list {
  margin: 24px 0 0;
  padding: 0;
  display: grid;
  gap: 10px;
}

.info-row {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 13px 16px;
  border-radius: 16px;
  border: 1px solid var(--line-soft);
  background: var(--surface-2);
  text-align: left;
}

.info-row__icon {
  display: grid;
  place-items: center;
  flex: none;
  width: 40px;
  height: 40px;
  margin: 0;
  border-radius: 13px;
  background: #e6f4fe;
  color: var(--tg-blue-dark);
}

.info-row__text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
  margin: 0;
}

.info-row__label {
  font-size: 12.5px;
  color: var(--muted);
}

.info-row__value {
  font-size: 15.5px;
  font-weight: 600;
  color: var(--ink);
  overflow-wrap: anywhere;
}

.info-row__value--muted {
  color: var(--muted);
  font-weight: 500;
}

.info-row__value--mono {
  font-family: "Cascadia Mono", Consolas, "SF Mono", Menlo, monospace;
  font-size: 14.5px;
  letter-spacing: 0.01em;
}

.profile-tip {
  margin-top: 26px;
  display: flex;
  align-items: flex-start;
  gap: 14px;
  padding: 17px 18px;
  border-radius: 18px;
  border: 1px dashed var(--line);
  background: var(--surface-2);
  text-align: left;
}

.profile-tip__icon {
  display: grid;
  place-items: center;
  flex: none;
  width: 42px;
  height: 42px;
  border-radius: 14px;
  background: linear-gradient(160deg, #e8f5fe 0%, #d9effd 100%);
  color: var(--tg-blue-dark);
}

.profile-tip__title {
  margin: 1px 0 3px;
  font-size: 15.5px;
  font-weight: 600;
  color: var(--ink);
}

.profile-tip__text {
  margin: 0;
  font-size: 14px;
  line-height: 1.5;
  color: var(--muted);
}

.profile-foot {
  margin: 18px 0 0;
  font-size: 13px;
  color: var(--muted);
  text-align: center;
}

@media (max-width: 560px) {
  .profile-view {
    padding: 0 14px 24px;
  }

  .topbar {
    padding: 16px 2px;
  }

  .profile-cover {
    height: 112px;
  }

  .profile-avatar {
    left: 22px;
    bottom: -40px;
    width: 92px;
    height: 92px;
    border-width: 4px;
    font-size: 32px;
  }

  .profile-body {
    padding: 58px 20px 24px;
  }

  .logout-btn {
    padding: 0 13px;
  }

  .info-row {
    gap: 12px;
    padding: 12px;
  }

  .profile-tip {
    padding: 15px;
  }

  .topbar__actions {
    gap: 7px;
  }

  .back-btn,
  .logout-btn {
    padding: 0 11px;
    font-size: 13.5px;
  }
}
</style>
