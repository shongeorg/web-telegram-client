<script setup lang="ts">
import { onMounted, ref } from 'vue'
import LoginView from './components/LoginView.vue'
import ProfileView from './components/ProfileView.vue'
import ChatsView from './components/ChatsView.vue'
import TelegramLogo from './components/TelegramLogo.vue'
import { destroyClient, logout, restoreSession, type Profile } from './telegram/client'
import { clearSession } from './telegram/storage'
import { describeError, isSessionInvalidError } from './telegram/errors'

type Phase = 'booting' | 'login' | 'chats' | 'profile'

const phase = ref<Phase>('booting')
const profile = ref<Profile | null>(null)
const bootError = ref('')
// Forces a fresh LoginView (clean form state) after every logout.
const loginKey = ref(0)

async function boot() {
  try {
    const restored = await restoreSession()
    if (restored) {
      profile.value = restored
      phase.value = 'chats'
      return
    }
  } catch (error) {
    if (isSessionInvalidError(error)) {
      clearSession()
    } else {
      bootError.value = describeError(error)
    }
    await destroyClient()
  }
  phase.value = 'login'
}

onMounted(boot)

function handleAuthorized(next: Profile) {
  profile.value = next
  bootError.value = ''
  phase.value = 'chats'
}

function handleOpenProfile() {
  phase.value = 'profile'
}

function handleBackToChats() {
  phase.value = 'chats'
}

async function handleLogout() {
  try {
    await logout()
  } finally {
    profile.value = null
    bootError.value = ''
    loginKey.value += 1
    phase.value = 'login'
  }
}

async function handleSessionExpired() {
  clearSession()
  await destroyClient()
  profile.value = null
  bootError.value = 'Сесія завершилася. Увійдіть у Telegram ще раз.'
  loginKey.value += 1
  phase.value = 'login'
}
</script>

<template>
  <div class="app-shell">
    <div v-if="phase === 'booting'" class="boot" role="status">
      <div class="boot__logo"><TelegramLogo :size="52" /></div>
      <span class="spinner spinner--blue" aria-hidden="true"></span>
      <p class="boot__text">Відновлюємо сесію…</p>
    </div>

    <LoginView
      v-else-if="phase === 'login'"
      :key="loginKey"
      :initial-error="bootError"
      @authorized="handleAuthorized"
    />

    <template v-else-if="profile">
      <ChatsView
        v-if="phase === 'chats'"
        :profile="profile"
        @profile="handleOpenProfile"
        @session-expired="handleSessionExpired"
      />
      <ProfileView
        v-else-if="phase === 'profile'"
        :profile="profile"
        @back="handleBackToChats"
        @logout="handleLogout"
      />
    </template>
  </div>
</template>

<style scoped>
.app-shell {
  min-height: 100vh;
}

.boot {
  min-height: 100vh;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 18px;
}

.boot__logo {
  display: grid;
  place-items: center;
  width: 92px;
  height: 92px;
  border-radius: 28px;
  color: #fff;
  background: linear-gradient(150deg, #3ab6f5, #1a86d8);
  box-shadow: 0 24px 44px -20px rgba(26, 134, 216, 0.75);
  animation: boot-pulse 1.6s ease-in-out infinite;
}

.boot__text {
  margin: 0;
  font-size: 15px;
  color: var(--ink-soft);
}

@keyframes boot-pulse {
  0%,
  100% {
    transform: translateY(0) scale(1);
  }
  50% {
    transform: translateY(-5px) scale(1.02);
  }
}
</style>
