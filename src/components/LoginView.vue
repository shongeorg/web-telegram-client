<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue'
import { Api } from 'teleproto'
import TelegramLogo from './TelegramLogo.vue'
import UiIcon from './UiIcon.vue'
import AuthBrandPanel from './AuthBrandPanel.vue'
import {
  DEFAULT_CREDENTIALS,
  clearStoredCredentials,
  credentialsAreEditable,
  loadCredentials,
  saveCredentials,
  type Credentials,
} from '../telegram/storage'
import * as tg from '../telegram/client'
import type { Profile } from '../telegram/client'
import { UiError, describeError, rpcCode } from '../telegram/errors'
import { formatCountdown, formatPhone, normalizePhone } from '../utils/format'

const props = defineProps<{ initialError?: string }>()
const emit = defineEmits<{ authorized: [profile: Profile] }>()

type Step = 'api' | 'phone' | 'code' | 'password' | 'email'
type CodeMode = 'phone' | 'emailLogin' | 'emailSetupCode'
type DeliveryType =
  | 'app'
  | 'sms'
  | 'call'
  | 'flashCall'
  | 'missedCall'
  | 'fragment'
  | 'email'
  | 'smsWord'
  | 'smsPhrase'
  | 'unknown'

interface DeliveryInfo {
  type: DeliveryType
  pattern?: string
  url?: string
  prefix?: string
  beginning?: string
}

interface EmailSetup {
  email: string
  pattern: string
  length?: number
}

interface BusyOptions {
  /** Return true when the error was handled here (e.g. the step was changed). */
  onError?: (error: unknown) => boolean
  /** Put the cursor back into the active field after a failed request. */
  focusOnError?: boolean
}

const credentials = ref<Credentials | null>(loadCredentials())
const step = ref<Step>(credentials.value ? 'phone' : 'api')
const busy = ref(false)
const error = ref(props.initialError ?? '')
const canEditCredentials = credentialsAreEditable()

// ---- form fields ----
const apiIdInput = ref('')
const apiHashInput = ref('')
const phoneInput = ref('+380')
const codeInput = ref('')
const passwordInput = ref('')
const showPassword = ref(false)
const emailInput = ref('')

const apiIdEl = ref<HTMLInputElement | null>(null)
const apiHashEl = ref<HTMLInputElement | null>(null)
const phoneEl = ref<HTMLInputElement | null>(null)
const codeEl = ref<HTMLInputElement | null>(null)
const passwordEl = ref<HTMLInputElement | null>(null)
const emailEl = ref<HTMLInputElement | null>(null)

// ---- pending login state ----
const loginPhone = ref('')
const codeMode = ref<CodeMode>('phone')
const phoneCodeHash = ref('')
const delivery = ref<DeliveryInfo>({ type: 'unknown' })
const codeLength = ref<number | undefined>(undefined)
const emailPattern = ref('')
const emailSetup = ref<EmailSetup | null>(null)
const passwordHint = ref('')

const now = ref(Date.now())
const resendAt = ref(0)
let timer: number | undefined

// ---- derived texts ----
const stepIcon = computed(
  () =>
    ({
      api: 'key',
      phone: 'phone',
      code: 'shield',
      password: 'lock',
      email: 'mail',
    })[step.value],
)

const stepTitle = computed(() => {
  switch (step.value) {
    case 'api':
      return 'Підключення до Telegram'
    case 'phone':
      return 'Вхід у Telegram'
    case 'code':
      if (codeMode.value === 'emailSetupCode') return 'Підтвердьте email'
      if (codeMode.value === 'emailLogin') return 'Код із листа'
      return 'Введіть код підтвердження'
    case 'password':
      return 'Хмарний пароль'
    case 'email':
      return 'Потрібен email для входу'
  }
  return ''
})

const codeSubtitle = computed(() => {
  if (codeMode.value === 'emailSetupCode') {
    return `Ми надіслали код на ${emailSetup.value?.pattern ?? 'вашу пошту'}. Введіть його, щоб підтвердити email.`
  }
  if (codeMode.value === 'emailLogin' || delivery.value.type === 'email') {
    return `Telegram надіслав код для входу на email ${emailPattern.value}. Введіть його нижче.`
  }

  const phone = formatPhone(loginPhone.value)
  switch (delivery.value.type) {
    case 'app':
      return `Ми надіслали код у застосунок Telegram на номер ${phone}. Його також видно в чаті з офіційним сервісом Telegram.`
    case 'sms':
      return `Ми надіслали SMS із кодом на номер ${phone}.`
    case 'call':
      return `Telegram зателефонує на номер ${phone} й продиктує код.`
    case 'flashCall':
      return `На номер ${phone} надійде дзвінок, у номері якого буде код підтвердження.`
    case 'missedCall':
      return `На номер ${phone} надійде пропущений дзвінок. Код — останні цифри номера, з якого телефонували.`
    case 'fragment':
      return `Код надіслано через Fragment на номер ${phone}.`
    case 'smsWord':
      return `У SMS на номер ${phone} надіслано слово${delivery.value.beginning ? `, яке починається з «${delivery.value.beginning}»` : ''}. Введіть його повністю.`
    case 'smsPhrase':
      return `У SMS на номер ${phone} надіслано фразу${delivery.value.beginning ? `, яка починається з «${delivery.value.beginning}»` : ''}. Введіть її повністю.`
    default:
      return `Ми надіслали код підтвердження на номер ${phone}. Введіть його нижче.`
  }
})

const stepSubtitle = computed(() => {
  switch (step.value) {
    case 'api':
      return 'MTProto потребує api_id та api_hash. За замовчуванням уже підставлено публічні ключі відкритого клієнта Telegram Desktop — можете залишити їх або вказати власні з my.telegram.org → API development tools.'
    case 'phone':
      return 'Введіть номер телефону, привʼязаний до акаунта. Ми надішлемо код підтвердження в Telegram.'
    case 'code':
      return codeSubtitle.value
    case 'password':
      return 'На цьому акаунті увімкнено двоетапну перевірку. Введіть хмарний пароль, який ви задали в налаштуваннях Telegram.'
    case 'email':
      return 'Telegram просить додати email, щоб підтвердити вхід на новому пристрої. Ми надішлемо на нього код підтвердження.'
  }
  return ''
})

const busyLabel = computed(() => {
  switch (step.value) {
    case 'api':
      return 'Зберігаємо…'
    case 'phone':
      return 'Надсилаємо код…'
    case 'code':
      return codeMode.value === 'emailSetupCode' ? 'Підтверджуємо…' : 'Перевіряємо код…'
    case 'password':
      return 'Перевіряємо пароль…'
    case 'email':
      return 'Надсилаємо код…'
  }
  return 'Зачекайте…'
})

const resendLeft = computed(() => Math.max(0, Math.ceil((resendAt.value - now.value) / 1000)))
const resendLabel = computed(() =>
  resendLeft.value > 0
    ? `Надіслати ще раз через ${formatCountdown(resendLeft.value)}`
    : 'Надіслати код ще раз',
)

const codeIsAlphanumeric = computed(
  () =>
    codeMode.value !== 'phone' ||
    delivery.value.type === 'smsWord' ||
    delivery.value.type === 'smsPhrase',
)

const codeFieldLabel = computed(() => {
  if (delivery.value.type === 'smsWord' || delivery.value.type === 'smsPhrase') {
    return 'Слово або фраза з SMS'
  }
  return 'Код підтвердження'
})

const codePlaceholder = computed(() => {
  if (codeMode.value !== 'phone') return 'Код із листа'
  if (delivery.value.type === 'smsWord') return 'Слово з SMS'
  if (delivery.value.type === 'smsPhrase') return 'Фраза з SMS'
  return '•'.repeat(Math.min(Math.max(codeLength.value ?? 5, 4), 8))
})

const backFromCodeLabel = computed(() =>
  codeMode.value === 'emailSetupCode' ? 'Змінити email' : 'Змінити номер телефону',
)

// ---- helpers ----
function startCountdown(seconds: number) {
  resendAt.value = Date.now() + Math.max(0, seconds) * 1000
  now.value = Date.now()
  if (timer === undefined) {
    timer = window.setInterval(() => {
      now.value = Date.now()
    }, 250)
  }
}

function stopCountdown() {
  if (timer !== undefined) {
    window.clearInterval(timer)
    timer = undefined
  }
  resendAt.value = 0
  now.value = Date.now()
}

function focusField(el: HTMLInputElement | null, select = false) {
  if (!el) return
  el.focus({ preventScroll: true })
  if (select) el.select()
}

/** Called after a step transition finishes (the new form is already mounted). */
function focusCurrentStep() {
  if (step.value === 'api') focusField(apiIdEl.value)
  else if (step.value === 'phone') focusField(phoneEl.value)
  else if (step.value === 'code') focusField(codeEl.value, true)
  else if (step.value === 'password') focusField(passwordEl.value)
  else if (step.value === 'email') focusField(emailEl.value)
}

async function withBusy(action: () => Promise<void>, options: BusyOptions = {}) {
  if (busy.value) return
  busy.value = true
  error.value = ''
  let failed = false
  try {
    await action()
  } catch (caught) {
    if (!options.onError?.(caught)) {
      error.value = describeError(caught)
      failed = true
    }
  } finally {
    busy.value = false
    // Wait for the inputs to be enabled again before restoring focus.
    await nextTick()
    if (!failed || options.focusOnError) focusCurrentStep()
  }
}

// ---- input sanitizers ----
function onApiIdInput(event: Event) {
  const input = event.target as HTMLInputElement
  const digits = input.value.replace(/\D/g, '').slice(0, 12)
  apiIdInput.value = digits
  input.value = digits
}

function onApiHashInput(event: Event) {
  const input = event.target as HTMLInputElement
  const hex = input.value
    .replace(/[^0-9a-fA-F]/g, '')
    .slice(0, 32)
    .toLowerCase()
  apiHashInput.value = hex
  input.value = hex
}

function onPhoneInput(event: Event) {
  const input = event.target as HTMLInputElement
  const digits = input.value.replace(/\D/g, '').slice(0, 15)
  phoneInput.value = digits ? `+${digits}` : ''
  input.value = phoneInput.value
}

function onCodeInput(event: Event) {
  const input = event.target as HTMLInputElement
  const cleaned = codeIsAlphanumeric.value
    ? input.value
        .replace(/\s+/g, ' ')
        .replace(/^\s+/, '')
        .slice(0, 32)
    : input.value.replace(/\D/g, '').slice(0, 8)
  codeInput.value = cleaned
  input.value = cleaned
}

// ---- API credentials step ----
const usingDefaultCredentials = computed(
  () =>
    Number(apiIdInput.value) === DEFAULT_CREDENTIALS.apiId &&
    apiHashInput.value.toLowerCase() === DEFAULT_CREDENTIALS.apiHash,
)

function openApiStep(clearError = true) {
  const current = credentials.value
  apiIdInput.value = current ? String(current.apiId) : ''
  apiHashInput.value = current?.apiHash ?? ''
  if (clearError) error.value = ''
  step.value = 'api'
}

function useDefaultCredentials() {
  clearStoredCredentials()
  apiIdInput.value = String(DEFAULT_CREDENTIALS.apiId)
  apiHashInput.value = DEFAULT_CREDENTIALS.apiHash
  credentials.value = { ...DEFAULT_CREDENTIALS }
  error.value = ''
  focusField(apiHashEl.value)
}

async function submitApi() {
  error.value = ''
  const apiId = Number(apiIdInput.value)
  const apiHash = apiHashInput.value.toLowerCase()

  if (!Number.isInteger(apiId) || apiId <= 0) {
    error.value = 'api_id — це додатне число з розділу API development tools на my.telegram.org.'
    focusField(apiIdEl.value)
    return
  }
  if (!/^[0-9a-f]{32}$/.test(apiHash)) {
    error.value = 'api_hash складається з 32 символів (0–9, a–f). Перевірте його на my.telegram.org.'
    focusField(apiHashEl.value)
    return
  }

  await withBusy(async () => {
    const next: Credentials = { apiId, apiHash }
    await tg.destroyClient()
    saveCredentials(next)
    credentials.value = next
    step.value = 'phone'
  })
}

// ---- phone step ----
function isCredentialError(caught: unknown): boolean {
  const code = rpcCode(caught)
  return (
    code === 'API_ID_INVALID' ||
    code === 'API_ID_PUBLISHED_FLOOD' ||
    code === 'API_HASH_INVALID'
  )
}

async function submitPhone() {
  error.value = ''
  const phone = normalizePhone(phoneInput.value)
  if (phone.replace(/\D/g, '').length < 7) {
    error.value = 'Введіть номер телефону у міжнародному форматі, наприклад +380501234567.'
    focusField(phoneEl.value)
    return
  }

  await withBusy(
    async () => {
      const sent = await tg.requestLoginCode(phone)
      await applySentCode(sent, phone)
    },
    {
      focusOnError: true,
      onError: (caught) => {
        if (canEditCredentials && isCredentialError(caught)) {
          error.value = describeError(caught)
          openApiStep(false)
          return true
        }
        return false
      },
    },
  )
}

// ---- sent code handling ----
function enterCodeStep(mode: CodeMode, info: DeliveryInfo, length: number | undefined, timeout: number) {
  // When the form stays on screen (e.g. after a resend) there is no transition to focus the field.
  const staysOnCodeStep = step.value === 'code'
  codeMode.value = mode
  delivery.value = info
  codeLength.value = length
  codeInput.value = ''
  step.value = 'code'
  startCountdown(timeout)
  if (staysOnCodeStep) void nextTick(() => focusField(codeEl.value))
}

async function applySentCode(sent: Api.auth.TypeSentCode, targetPhone: string) {
  loginPhone.value = targetPhone

  if (sent instanceof Api.auth.SentCodeSuccess) {
    await completeLoginAndEmit()
    return
  }
  if (sent instanceof Api.auth.SentCodePaymentRequired) {
    throw new UiError(
      'Telegram вимагає платний спосіб надсилання коду для цього номера. Він доступний лише в офіційних застосунках.',
    )
  }

  const code = sent as Api.auth.SentCode
  phoneCodeHash.value = code.phoneCodeHash
  const type = code.type
  const timeout = typeof code.timeout === 'number' ? code.timeout : 30

  if (type instanceof Api.auth.SentCodeTypeSetUpEmailRequired) {
    stopCountdown()
    emailSetup.value = null
    step.value = 'email'
    return
  }
  if (type instanceof Api.auth.SentCodeTypeEmailCode) {
    emailPattern.value = type.emailPattern
    enterCodeStep('emailLogin', { type: 'email' }, type.length, timeout)
    return
  }
  if (type instanceof Api.auth.SentCodeTypeApp) {
    enterCodeStep('phone', { type: 'app' }, type.length, timeout)
    return
  }
  if (type instanceof Api.auth.SentCodeTypeSms || type instanceof Api.auth.SentCodeTypeFirebaseSms) {
    enterCodeStep('phone', { type: 'sms' }, type.length, timeout)
    return
  }
  if (type instanceof Api.auth.SentCodeTypeCall) {
    enterCodeStep('phone', { type: 'call' }, type.length, timeout)
    return
  }
  if (type instanceof Api.auth.SentCodeTypeFlashCall) {
    enterCodeStep('phone', { type: 'flashCall', pattern: type.pattern }, undefined, timeout)
    return
  }
  if (type instanceof Api.auth.SentCodeTypeMissedCall) {
    enterCodeStep('phone', { type: 'missedCall', prefix: type.prefix }, type.length, timeout)
    return
  }
  if (type instanceof Api.auth.SentCodeTypeFragmentSms) {
    enterCodeStep('phone', { type: 'fragment', url: type.url }, type.length, timeout)
    return
  }
  if (type instanceof Api.auth.SentCodeTypeSmsWord) {
    enterCodeStep('phone', { type: 'smsWord', beginning: type.beginning ?? undefined }, undefined, timeout)
    return
  }
  if (type instanceof Api.auth.SentCodeTypeSmsPhrase) {
    enterCodeStep('phone', { type: 'smsPhrase', beginning: type.beginning ?? undefined }, undefined, timeout)
    return
  }
  enterCodeStep('phone', { type: 'unknown' }, undefined, timeout)
}

async function completeLoginAndEmit() {
  stopCountdown()
  const profile = await tg.completeLogin()
  emit('authorized', profile)
}

async function handleAuthorization(auth: Api.auth.TypeAuthorization) {
  if (auth instanceof Api.auth.Authorization) {
    await completeLoginAndEmit()
    return
  }
  if (auth instanceof Api.auth.AuthorizationSignUpRequired) {
    throw new UiError(
      'До цього номера не привʼязано акаунт Telegram. Зареєструйтеся в офіційному застосунку, а потім увійдіть тут.',
    )
  }
  throw new UiError('Telegram повернув неочікувану відповідь. Спробуйте ще раз.')
}

// ---- code step ----
async function enterPasswordStep() {
  stopCountdown()
  passwordInput.value = ''
  showPassword.value = false
  passwordHint.value = ''
  step.value = 'password'
  try {
    passwordHint.value = await tg.requestPasswordHint()
  } catch {
    // The hint is optional; real errors will be shown when the password is submitted.
  }
}

async function submitCode() {
  error.value = ''
  const code = codeInput.value.trim()
  if (!code) {
    error.value = codeMode.value === 'phone' ? 'Введіть код підтвердження.' : 'Введіть код із листа.'
    focusField(codeEl.value)
    return
  }
  if (!codeIsAlphanumeric.value && code.length < 4) {
    error.value = 'Код складається з цифр. Введіть його повністю.'
    focusField(codeEl.value)
    return
  }

  await withBusy(async () => {
    try {
      if (codeMode.value === 'emailSetupCode') {
        const sent = await tg.confirmLoginEmail(loginPhone.value, phoneCodeHash.value, code)
        await applySentCode(sent, loginPhone.value)
        return
      }
      const auth =
        codeMode.value === 'emailLogin'
          ? await tg.signInWithLoginEmailCode(loginPhone.value, phoneCodeHash.value, code)
          : await tg.signInWithPhoneCode(loginPhone.value, phoneCodeHash.value, code)
      await handleAuthorization(auth)
    } catch (caught) {
      if (codeMode.value !== 'emailSetupCode' && rpcCode(caught) === 'SESSION_PASSWORD_NEEDED') {
        await enterPasswordStep()
        return
      }
      throw caught
    }
  }, { focusOnError: true })
}

async function resend() {
  if (resendLeft.value > 0) return
  await withBusy(async () => {
    if (codeMode.value === 'emailSetupCode') {
      const setup = emailSetup.value
      if (!setup) throw new UiError('Сесію підтвердження email втрачено. Почніть вхід заново.')
      const result = await tg.sendLoginEmailCode(loginPhone.value, phoneCodeHash.value, setup.email)
      setup.pattern = result.emailPattern
      startCountdown(45)
      return
    }
    const sent = await tg.resendLoginCode(loginPhone.value, phoneCodeHash.value)
    await applySentCode(sent, loginPhone.value)
  }, { focusOnError: true })
}

// ---- password step ----
async function submitPassword() {
  error.value = ''
  const password = passwordInput.value
  if (!password) {
    error.value = 'Введіть хмарний пароль.'
    focusField(passwordEl.value)
    return
  }

  await withBusy(
    async () => {
      await tg.submitPassword(password)
      await completeLoginAndEmit()
    },
    { focusOnError: true },
  )
}

// ---- email setup step ----
function enterEmailSetupCodeStep() {
  const setup = emailSetup.value
  codeMode.value = 'emailSetupCode'
  delivery.value = { type: 'email' }
  codeLength.value = setup?.length
  codeInput.value = ''
  step.value = 'code'
  startCountdown(45)
}

async function submitEmail() {
  error.value = ''
  const email = emailInput.value.trim()
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
    error.value = 'Введіть коректну email-адресу, наприклад name@example.com.'
    focusField(emailEl.value)
    return
  }

  await withBusy(async () => {
    const result = await tg.sendLoginEmailCode(loginPhone.value, phoneCodeHash.value, email)
    emailSetup.value = { email, pattern: result.emailPattern, length: result.length }
    enterEmailSetupCodeStep()
  }, { focusOnError: true })
}

// ---- navigation ----
function resetPending() {
  stopCountdown()
  loginPhone.value = ''
  phoneCodeHash.value = ''
  codeInput.value = ''
  emailInput.value = ''
  emailPattern.value = ''
  emailSetup.value = null
  passwordInput.value = ''
  passwordHint.value = ''
  showPassword.value = false
  codeMode.value = 'phone'
  codeLength.value = undefined
  delivery.value = { type: 'unknown' }
}

function backToPhone() {
  resetPending()
  error.value = ''
  step.value = 'phone'
}

function backFromCode() {
  if (codeMode.value === 'emailSetupCode') {
    stopCountdown()
    codeInput.value = ''
    error.value = ''
    step.value = 'email'
    return
  }
  backToPhone()
}

onMounted(() => {
  focusCurrentStep()
})

onBeforeUnmount(() => {
  stopCountdown()
  void tg.destroyClient()
})
</script>

<template>
  <div class="login">
    <AuthBrandPanel class="login__brand" />

    <main class="login__main">
      <div class="mobile-brand">
        <span class="mobile-brand__logo"><TelegramLogo :size="26" /></span>
        <span>Telegram Web</span>
      </div>

      <section class="auth-card">
        <header class="auth-head">
          <div class="auth-head__icon"><UiIcon :name="stepIcon" :size="26" /></div>
          <h1 class="auth-head__title">{{ stepTitle }}</h1>
          <p class="auth-head__subtitle">{{ stepSubtitle }}</p>
        </header>

        <div v-if="error" class="alert alert--error" role="alert">
          <UiIcon name="alert" :size="18" />
          <span>{{ error }}</span>
        </div>

        <Transition name="step" mode="out-in" @after-enter="focusCurrentStep">
          <!-- API credentials -->
          <form v-if="step === 'api'" key="api" class="form" novalidate @submit.prevent="submitApi">
            <label class="field">
              <span class="field__label">API ID</span>
              <div class="field__control">
                <UiIcon name="id" :size="18" class="field__icon" />
                <input
                  ref="apiIdEl"
                  class="input input--with-icon"
                  type="text"
                  inputmode="numeric"
                  autocomplete="off"
                  placeholder="Наприклад, 1234567"
                  :value="apiIdInput"
                  :disabled="busy"
                  @input="onApiIdInput"
                />
              </div>
            </label>

            <label class="field">
              <span class="field__label">API Hash</span>
              <div class="field__control">
                <UiIcon name="key" :size="18" class="field__icon" />
                <input
                  ref="apiHashEl"
                  class="input input--with-icon input--mono"
                  type="text"
                  autocomplete="off"
                  autocapitalize="none"
                  spellcheck="false"
                  placeholder="32 символи: 0123456789abcdef…"
                  :value="apiHashInput"
                  :disabled="busy"
                  @input="onApiHashInput"
                />
              </div>
            </label>

            <a
              class="link-row"
              href="https://my.telegram.org/apps"
              target="_blank"
              rel="noopener noreferrer"
            >
              <UiIcon name="globe" :size="16" />
              Відкрити my.telegram.org/apps
              <span aria-hidden="true">↗</span>
            </a>

            <button
              v-if="canEditCredentials && !usingDefaultCredentials"
              type="button"
              class="link-btn link-btn--left"
              :disabled="busy"
              @click="useDefaultCredentials"
            >
              Використати стандартні ключі
            </button>

            <button class="btn btn--primary" type="submit" :disabled="busy">
              <span v-if="busy" class="spinner" aria-hidden="true"></span>
              {{ busy ? busyLabel : 'Зберегти й продовжити' }}
            </button>

            <p class="note">API-дані зберігаються лише в цьому браузері.</p>
          </form>

          <!-- Phone number -->
          <form
            v-else-if="step === 'phone'"
            key="phone"
            class="form"
            novalidate
            @submit.prevent="submitPhone"
          >
            <label class="field">
              <span class="field__label">Номер телефону</span>
              <div class="field__control">
                <UiIcon name="phone" :size="18" class="field__icon" />
                <input
                  ref="phoneEl"
                  class="input input--with-icon"
                  type="tel"
                  inputmode="tel"
                  autocomplete="tel"
                  placeholder="+380 50 123 45 67"
                  :value="phoneInput"
                  :disabled="busy"
                  @input="onPhoneInput"
                />
              </div>
            </label>

            <p class="hint">Міжнародний формат, наприклад +380501234567.</p>

            <button class="btn btn--primary" type="submit" :disabled="busy">
              <span v-if="busy" class="spinner" aria-hidden="true"></span>
              {{ busy ? busyLabel : 'Отримати код' }}
            </button>

            <button
              v-if="canEditCredentials"
              type="button"
              class="btn btn--ghost"
              :disabled="busy"
              @click="openApiStep()"
            >
              <UiIcon name="key" :size="16" />
              Змінити API-ключі
            </button>
          </form>

          <!-- Confirmation code (phone, email login, email setup) -->
          <form
            v-else-if="step === 'code'"
            key="code"
            class="form"
            novalidate
            @submit.prevent="submitCode"
          >
            <label class="field">
              <span class="field__label">{{ codeFieldLabel }}</span>
              <div class="field__control">
                <input
                  ref="codeEl"
                  class="input input--code"
                  :class="{ 'input--code-text': codeIsAlphanumeric }"
                  type="text"
                  :inputmode="codeIsAlphanumeric ? 'text' : 'numeric'"
                  autocomplete="one-time-code"
                  autocapitalize="off"
                  spellcheck="false"
                  :placeholder="codePlaceholder"
                  :value="codeInput"
                  :disabled="busy"
                  @input="onCodeInput"
                />
              </div>
            </label>

            <div class="resend-row">
              <span>Не надійшов код?</span>
              <button
                type="button"
                class="link-btn"
                :disabled="busy || resendLeft > 0"
                @click="resend"
              >
                {{ resendLabel }}
              </button>
            </div>

            <button class="btn btn--primary" type="submit" :disabled="busy">
              <span v-if="busy" class="spinner" aria-hidden="true"></span>
              {{ busy ? busyLabel : 'Увійти' }}
            </button>

            <button type="button" class="btn btn--ghost" :disabled="busy" @click="backFromCode">
              <UiIcon name="arrow-left" :size="16" />
              {{ backFromCodeLabel }}
            </button>
          </form>

          <!-- 2FA cloud password -->
          <form
            v-else-if="step === 'password'"
            key="password"
            class="form"
            novalidate
            @submit.prevent="submitPassword"
          >
            <label class="field">
              <span class="field__label">Хмарний пароль</span>
              <div class="field__control">
                <UiIcon name="lock" :size="18" class="field__icon" />
                <input
                  ref="passwordEl"
                  v-model="passwordInput"
                  class="input input--with-icon input--with-action"
                  :type="showPassword ? 'text' : 'password'"
                  autocomplete="current-password"
                  placeholder="Введіть пароль"
                  :disabled="busy"
                />
                <button
                  type="button"
                  class="field__action"
                  :aria-label="showPassword ? 'Сховати пароль' : 'Показати пароль'"
                  :aria-pressed="showPassword"
                  @click="showPassword = !showPassword"
                >
                  <UiIcon :name="showPassword ? 'eye-off' : 'eye'" :size="18" />
                </button>
              </div>
            </label>

            <p v-if="passwordHint" class="hint hint--hint">
              <UiIcon name="info" :size="15" />
              <span>Підказка: {{ passwordHint }}</span>
            </p>

            <button class="btn btn--primary" type="submit" :disabled="busy">
              <span v-if="busy" class="spinner" aria-hidden="true"></span>
              {{ busy ? busyLabel : 'Увійти' }}
            </button>

            <button type="button" class="btn btn--ghost" :disabled="busy" @click="backToPhone">
              <UiIcon name="arrow-left" :size="16" />
              Повернутися до входу
            </button>
          </form>

          <!-- Login email setup -->
          <form
            v-else-if="step === 'email'"
            key="email"
            class="form"
            novalidate
            @submit.prevent="submitEmail"
          >
            <label class="field">
              <span class="field__label">Email</span>
              <div class="field__control">
                <UiIcon name="mail" :size="18" class="field__icon" />
                <input
                  ref="emailEl"
                  v-model="emailInput"
                  class="input input--with-icon"
                  type="email"
                  inputmode="email"
                  autocomplete="email"
                  autocapitalize="none"
                  spellcheck="false"
                  placeholder="name@example.com"
                  :disabled="busy"
                />
              </div>
            </label>

            <p class="hint">
              На цю адресу Telegram надішле код підтвердження. Її можна буде використовувати для входу
              на нових пристроях.
            </p>

            <button class="btn btn--primary" type="submit" :disabled="busy">
              <span v-if="busy" class="spinner" aria-hidden="true"></span>
              {{ busy ? busyLabel : 'Надіслати код на email' }}
            </button>

            <button type="button" class="btn btn--ghost" :disabled="busy" @click="backToPhone">
              <UiIcon name="arrow-left" :size="16" />
              Змінити номер телефону
            </button>
          </form>
        </Transition>

        <p class="auth-card__foot">
          <UiIcon name="lock" :size="14" />
          Дані входу зберігаються лише у вашому браузері
        </p>
      </section>
    </main>
  </div>
</template>

<style scoped>
.login {
  width: 100%;
  max-width: 1200px;
  min-height: 100vh;
  margin: 0 auto;
  padding: 28px;
  display: grid;
  grid-template-columns: minmax(0, 1.04fr) minmax(0, 0.96fr);
  gap: 28px;
  align-items: stretch;
}

.login__brand {
  min-height: 0;
}

.login__main {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 20px;
  padding: 12px 0;
}

.mobile-brand {
  display: none;
  align-items: center;
  gap: 10px;
  font-size: 19px;
  font-weight: 700;
  letter-spacing: -0.01em;
  color: var(--ink);
}

.mobile-brand__logo {
  display: grid;
  place-items: center;
  width: 42px;
  height: 42px;
  border-radius: 14px;
  color: #fff;
  background: linear-gradient(150deg, #3ab6f5, #1c8fdf);
  box-shadow: 0 10px 20px -10px rgba(28, 143, 223, 0.7);
}

.auth-card {
  width: min(452px, 100%);
  display: flex;
  flex-direction: column;
  gap: 18px;
  padding: 34px 34px 24px;
  border-radius: 30px;
  border: 1px solid rgba(215, 231, 246, 0.9);
  background: rgba(255, 255, 255, 0.95);
  box-shadow:
    0 30px 70px -34px rgba(23, 86, 148, 0.35),
    0 2px 8px rgba(23, 86, 148, 0.04);
  animation: fade-up 0.35s ease both;
}

.auth-head {
  display: flex;
  flex-direction: column;
  gap: 8px;
  text-align: left;
}

.auth-head__icon {
  display: grid;
  place-items: center;
  width: 52px;
  height: 52px;
  margin-bottom: 6px;
  border-radius: 16px;
  color: var(--tg-blue-dark);
  background: linear-gradient(160deg, #e8f5fe 0%, #d9effd 100%);
  box-shadow: inset 0 0 0 1px rgba(42, 171, 238, 0.16);
}

.auth-head__title {
  margin: 0;
  font-size: clamp(23px, 2vw, 27px);
  line-height: 1.18;
  font-weight: 700;
  letter-spacing: -0.02em;
}

.auth-head__subtitle {
  margin: 0;
  font-size: 14.8px;
  line-height: 1.55;
  color: var(--ink-soft);
}

.form {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.hint {
  margin: -4px 2px 0;
  font-size: 13.2px;
  line-height: 1.5;
  color: var(--muted);
  text-align: left;
}

.hint--hint {
  display: flex;
  align-items: flex-start;
  gap: 7px;
  margin-top: -2px;
  padding: 9px 12px;
  border-radius: 11px;
  background: #f3f8fd;
  color: var(--ink-soft);
}

.hint--hint svg {
  margin-top: 2px;
  color: var(--tg-blue-dark);
}

.note {
  margin: 0;
  text-align: center;
  font-size: 12.6px;
  line-height: 1.4;
  color: #93a5b8;
}

.link-row {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: 7px;
  padding: 2px;
  border-radius: 6px;
  font-size: 14px;
  font-weight: 600;
  color: var(--tg-blue-deep);
  text-decoration: none;
  transition: color 0.15s ease;
}

.link-row:hover {
  color: var(--tg-blue-dark);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.link-row:focus-visible {
  outline: 2px solid rgba(42, 171, 238, 0.5);
  outline-offset: 3px;
}

.resend-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 4px 12px;
  padding: 0 2px;
  font-size: 13.8px;
  color: var(--muted);
}

.link-btn {
  padding: 2px 0;
  border: 0;
  border-radius: 5px;
  background: transparent;
  font-size: 13.8px;
  font-weight: 600;
  color: var(--tg-blue-deep);
  transition: color 0.15s ease;
}

.link-btn:hover:not(:disabled) {
  color: var(--tg-blue-dark);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.link-btn:disabled {
  color: var(--muted);
  font-weight: 500;
  cursor: default;
}

.link-btn:focus-visible {
  outline: 2px solid rgba(42, 171, 238, 0.5);
  outline-offset: 2px;
}

.link-btn--left {
  align-self: flex-start;
}

.auth-card__foot {
  margin: 0;
  padding-top: 2px;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  font-size: 12.6px;
  line-height: 1.4;
  color: #93a5b8;
  text-align: center;
}

.step-enter-active,
.step-leave-active {
  transition:
    opacity 0.16s ease,
    transform 0.16s ease;
}

.step-enter-from {
  opacity: 0;
  transform: translateY(8px);
}

.step-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}

@media (max-width: 1020px) {
  .login {
    grid-template-columns: 1fr;
    max-width: 600px;
    padding: 20px;
  }

  .login__brand {
    display: none;
  }

  .mobile-brand {
    display: flex;
  }

  .login__main {
    padding: 12px 0 24px;
  }
}

@media (max-width: 480px) {
  .login {
    padding: 14px;
  }

  .login__main {
    gap: 16px;
  }

  .auth-card {
    padding: 26px 20px 18px;
    border-radius: 26px;
  }
}
</style>
