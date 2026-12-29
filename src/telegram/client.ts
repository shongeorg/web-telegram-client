import { Api, TelegramClient } from 'teleproto'
import { StringSession } from 'teleproto/sessions'
import { sendVerifyEmailCode, verifyEmail } from 'teleproto/client/auth'
import { clearSession, loadCredentials, loadSession, saveSession } from './storage'
import { UiError } from './errors'

export interface Profile {
  id: string
  firstName: string
  lastName: string
  username: string | null
  phone: string | null
  premium: boolean
  displayName: string
  initials: string
}

let client: TelegramClient | null = null
let clientKey = ''

/**
 * Returns a connected client for the stored credentials and session.
 * The client is created lazily and reused between login steps.
 */
export async function ensureClient(): Promise<TelegramClient> {
  const credentials = loadCredentials()
  if (!credentials) throw new UiError('Спочатку вкажіть api_id та api_hash.')

  const session = loadSession()
  const key = `${credentials.apiId}:${credentials.apiHash}:${session}`
  if (client && clientKey === key && client.connected) return client

  await destroyClient()

  const next = new TelegramClient(new StringSession(session), credentials.apiId, credentials.apiHash, {
    connectionRetries: 3,
    requestRetries: 3,
    timeout: 20,
    deviceModel: 'Chrome',
    systemVersion: 'Web',
    appVersion: '1.0.0',
    langCode: 'uk',
    systemLangCode: 'uk',
  })

  try {
    await next.connect()
  } catch (error) {
    try {
      await next.destroy()
    } catch {
      // ignore cleanup errors
    }
    throw error
  }

  client = next
  clientKey = key
  return next
}

export async function destroyClient(): Promise<void> {
  const current = client
  client = null
  clientKey = ''
  if (!current) return
  try {
    await current.destroy()
  } catch {
    try {
      await current.disconnect()
    } catch {
      // ignore cleanup errors
    }
  }
}

function toProfile(user: Api.User): Profile {
  const firstName = user.firstName ?? ''
  const lastName = user.lastName ?? ''
  const username = user.username ?? null
  const displayName =
    [firstName, lastName].filter(Boolean).join(' ') || (username ? `@${username}` : 'Користувач Telegram')
  const initials =
    ((firstName[0] ?? '') + (lastName[0] ?? '')).toUpperCase() ||
    displayName.replace('@', '').slice(0, 1).toUpperCase() ||
    'T'

  return {
    id: String(user.id),
    firstName,
    lastName,
    username,
    phone: user.phone ?? null,
    premium: Boolean(user.premium),
    displayName,
    initials,
  }
}

/** Restores the saved session on app start. Returns null when there is nothing to restore. */
export async function restoreSession(): Promise<Profile | null> {
  if (!loadCredentials() || !loadSession()) return null
  const tg = await ensureClient()
  const me = await tg.getMe()
  const serialized = tg.session.save()
  if (serialized && serialized !== loadSession()) saveSession(serialized)
  return toProfile(me)
}

/** Call after a successful sign-in: reads the account, persists the session and returns the profile. */
export async function completeLogin(): Promise<Profile> {
  const tg = await ensureClient()
  const serialized = tg.session.save()
  if (!serialized) throw new UiError('Не вдалося зберегти сесію. Спробуйте увійти ще раз.')
  saveSession(serialized)
  const me = await tg.getMe()
  return toProfile(me)
}

/** Ends the session both on this device and on Telegram's servers (when possible). */
export async function logout(): Promise<void> {
  const current = client
  client = null
  clientKey = ''
  clearSession()
  if (!current) return
  try {
    if (current.connected) await current.logOut()
  } catch {
    // The local session is already cleared, so the user is signed out either way.
  }
  try {
    await current.destroy()
  } catch {
    // ignore cleanup errors
  }
}

export function requestLoginCode(phoneNumber: string): Promise<Api.auth.TypeSentCode> {
  const credentials = loadCredentials()
  if (!credentials) return Promise.reject(new UiError('Спочатку вкажіть api_id та api_hash.'))
  return ensureClient().then((tg) =>
    tg.invoke(
      new Api.auth.SendCode({
        phoneNumber,
        apiId: credentials.apiId,
        apiHash: credentials.apiHash,
        settings: new Api.CodeSettings({}),
      }),
    ),
  )
}

export async function resendLoginCode(
  phoneNumber: string,
  phoneCodeHash: string,
): Promise<Api.auth.TypeSentCode> {
  const tg = await ensureClient()
  return tg.invoke(new Api.auth.ResendCode({ phoneNumber, phoneCodeHash }))
}

export async function signInWithPhoneCode(
  phoneNumber: string,
  phoneCodeHash: string,
  phoneCode: string,
): Promise<Api.auth.TypeAuthorization> {
  const tg = await ensureClient()
  return tg.invoke(new Api.auth.SignIn({ phoneNumber, phoneCodeHash, phoneCode }))
}

export async function signInWithLoginEmailCode(
  phoneNumber: string,
  phoneCodeHash: string,
  code: string,
): Promise<Api.auth.TypeAuthorization> {
  const tg = await ensureClient()
  return tg.invoke(
    new Api.auth.SignIn({
      phoneNumber,
      phoneCodeHash,
      emailVerification: new Api.EmailVerificationCode({ code }),
    }),
  )
}

/** Hint of the 2FA cloud password, or an empty string when the account has no hint. */
export async function requestPasswordHint(): Promise<string> {
  const tg = await ensureClient()
  const password = await tg.invoke(new Api.account.GetPassword())
  return password.hint ?? ''
}

/** Completes the 2FA step. Throws the original Telegram error when the password is wrong. */
export async function submitPassword(password: string): Promise<void> {
  const credentials = loadCredentials()
  if (!credentials) throw new UiError('Спочатку вкажіть api_id та api_hash.')

  const tg = await ensureClient()
  let lastError: unknown = null
  try {
    await tg.signInWithPassword(credentials, {
      password: async () => password,
      onError: async (error) => {
        lastError = error
        return true
      },
    })
  } catch (error) {
    throw lastError ?? error
  }
  if (lastError) throw lastError
}

/** Starts the "set up login email" flow required by Telegram on some accounts. */
export async function sendLoginEmailCode(
  phoneNumber: string,
  phoneCodeHash: string,
  email: string,
): Promise<{ emailPattern: string; length: number }> {
  const tg = await ensureClient()
  return sendVerifyEmailCode(tg, phoneNumber, phoneCodeHash, email)
}

/** Confirms the login email and returns the next sent-code step. */
export async function confirmLoginEmail(
  phoneNumber: string,
  phoneCodeHash: string,
  code: string,
): Promise<Api.auth.TypeSentCode> {
  const tg = await ensureClient()
  const result = await verifyEmail(tg, phoneNumber, phoneCodeHash, code)
  return result.sentCode
}


/** Downloads a small profile photo and returns an object URL, or null when absent. */
export async function downloadProfilePhoto(peer: Api.TypeEntityLike): Promise<string | null> {
  const tg = await ensureClient()
  try {
    const data = await tg.downloadProfilePhoto(peer, { isBig: false })
    if (!data) return null
    const bytes = data instanceof Uint8Array ? new Uint8Array(data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength) as ArrayBuffer) : new Uint8Array(data as ArrayBuffer)
    if (!bytes.length) return null
    const blob = new Blob([bytes as BlobPart], { type: 'image/jpeg' })
    return URL.createObjectURL(blob)
  } catch {
    return null
  }
}
