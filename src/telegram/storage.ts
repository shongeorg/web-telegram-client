export interface Credentials {
  apiId: number
  apiHash: string
}

const SESSION_KEY = 'tgweb.session.v1'
const CREDENTIALS_KEY = 'tgweb.credentials.v1'

/**
 * Public API credentials of the open-source Telegram Desktop client.
 * They are used as a zero-setup default so that login starts with the phone number right away.
 * Override them with VITE_TELEGRAM_API_ID / VITE_TELEGRAM_API_HASH or via "Змінити API-ключі".
 */
export const DEFAULT_CREDENTIALS: Credentials = {
  apiId: 2040,
  apiHash: 'b18441a1ff607e10a989891a5462e627',
}

function readStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Storage can be unavailable (private mode, quota). The app still works for the current tab.
  }
}

function removeStorage(key: string): void {
  try {
    window.localStorage.removeItem(key)
  } catch {
    // ignore
  }
}

/** Credentials baked in at build time via VITE_TELEGRAM_API_ID / VITE_TELEGRAM_API_HASH. */
export function envCredentials(): Credentials | null {
  const rawId = import.meta.env.VITE_TELEGRAM_API_ID
  const rawHash = import.meta.env.VITE_TELEGRAM_API_HASH
  if (!rawId || !rawHash) return null
  const apiId = Number(rawId)
  if (!Number.isInteger(apiId) || apiId <= 0) return null
  const apiHash = String(rawHash).trim()
  if (!apiHash) return null
  return { apiId, apiHash }
}

export function loadCredentials(): Credentials | null {
  const fromEnv = envCredentials()
  if (fromEnv) return fromEnv

  const raw = readStorage(CREDENTIALS_KEY)
  if (raw) {
    try {
      const parsed = JSON.parse(raw) as Partial<Credentials>
      if (
        typeof parsed.apiId === 'number' &&
        Number.isInteger(parsed.apiId) &&
        parsed.apiId > 0 &&
        typeof parsed.apiHash === 'string' &&
        parsed.apiHash.length > 0
      ) {
        return { apiId: parsed.apiId, apiHash: parsed.apiHash }
      }
    } catch {
      // corrupted value — fall back to the defaults
    }
  }
  return { ...DEFAULT_CREDENTIALS }
}

export function saveCredentials(credentials: Credentials): void {
  writeStorage(CREDENTIALS_KEY, JSON.stringify(credentials))
}

export function clearStoredCredentials(): void {
  removeStorage(CREDENTIALS_KEY)
}

export function credentialsAreEditable(): boolean {
  return envCredentials() === null
}

export function loadSession(): string {
  return readStorage(SESSION_KEY) ?? ''
}

export function saveSession(session: string): void {
  if (session) writeStorage(SESSION_KEY, session)
}

export function clearSession(): void {
  removeStorage(SESSION_KEY)
}
