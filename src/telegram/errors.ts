/** An error whose message is already written for the user. */
export class UiError extends Error {}

interface RpcLikeError extends Error {
  errorMessage?: string
  seconds?: number
  code?: number
}

function asRpcError(error: unknown): RpcLikeError | null {
  return error instanceof Error ? (error as RpcLikeError) : null
}

/** Telegram RPC error code such as `PHONE_CODE_INVALID`, or null for local/network errors. */
export function rpcCode(error: unknown): string | null {
  const rpc = asRpcError(error)
  return typeof rpc?.errorMessage === 'string' ? rpc.errorMessage : null
}

export function isSessionInvalidError(error: unknown): boolean {
  const code = rpcCode(error)
  if (!code) return false
  return (
    code.startsWith('AUTH_KEY_') ||
    code.startsWith('SESSION_') ||
    code === 'USER_DEACTIVATED' ||
    code === 'USER_DEACTIVATED_BAN'
  )
}

const MESSAGES: Record<string, string> = {
  API_ID_INVALID: 'Невірний api_id або api_hash. Перевірте дані на my.telegram.org.',
  API_ID_PUBLISHED_FLOOD: 'Цей api_id забагато використовується. Створіть власний застосунок на my.telegram.org.',
  API_HASH_INVALID: 'Невірний api_id або api_hash. Перевірте дані на my.telegram.org.',
  PHONE_NUMBER_INVALID: 'Невірний номер телефону. Перевірте формат: +380501234567.',
  PHONE_NUMBER_BANNED: 'Цей номер заблоковано в Telegram.',
  PHONE_CODE_INVALID: 'Невірний код підтвердження. Спробуйте ще раз.',
  PHONE_CODE_EMPTY: 'Введіть код підтвердження.',
  PHONE_CODE_EXPIRED: 'Термін дії коду минув. Надішліть код ще раз.',
  SESSION_PASSWORD_NEEDED: 'Потрібен хмарний пароль.',
  PASSWORD_HASH_INVALID: 'Невірний хмарний пароль. Спробуйте ще раз.',
  EMAIL_INVALID: 'Введіть коректну email-адресу.',
  EMAIL_VERIFY_EXPIRED: 'Термін дії коду минув. Надішліть код на email ще раз.',
  EMAIL_CODE_INVALID: 'Невірний код із листа. Спробуйте ще раз.',
  CODE_INVALID: 'Невірний код підтвердження. Спробуйте ще раз.',
  AUTH_RESTART: 'Процес входу перервано. Спробуйте надіслати код ще раз.',
  AUTH_USER_CANCEL: 'Дію скасовано.',
  SEND_CODE_UNAVAILABLE: 'Надсилання коду зараз недоступне. Спробуйте трохи пізніше.',
  USER_DEACTIVATED: 'Цей акаунт видалено або заблоковано.',
  USER_DEACTIVATED_BAN: 'Цей акаунт заблоковано.',
  AUTH_KEY_UNREGISTERED: 'Сесія застаріла. Увійдіть ще раз.',
  AUTH_KEY_INVALID: 'Сесія застаріла. Увійдіть ще раз.',
  SESSION_REVOKED: 'Сесію завершено. Увійдіть ще раз.',
  SESSION_EXPIRED: 'Сесія застаріла. Увійдіть ще раз.',
  RPC_CALL_FAIL: 'Telegram тимчасово недоступний. Спробуйте ще раз.',
  INTERNAL: 'Telegram тимчасово недоступний. Спробуйте ще раз.',
  TIMEOUT: 'Telegram не відповідає. Перевірте інтернет і спробуйте ще раз.',
}

/** Turns any thrown value into a message that can be shown in the UI. */
export function describeError(error: unknown): string {
  if (error instanceof UiError) return error.message

  const rpc = asRpcError(error)
  const code = rpc?.errorMessage

  if (code) {
    const flood = code.match(/^FLOOD_(?:PREMIUM_)?WAIT_(\d+)$/)
    if (flood) {
      const seconds = rpc?.seconds ?? Number(flood[1])
      return `Забагато спроб. Спробуйте через ${seconds} с.`
    }
    if (MESSAGES[code]) return MESSAGES[code]
  }

  const text = rpc?.message ?? ''
  if (
    !code &&
    (rpc instanceof TypeError ||
      /timeout|timed out|websocket|disconnect|network|fetch|econn|socket/i.test(text))
  ) {
    return "Немає з'єднання з Telegram. Перевірте інтернет і спробуйте ще раз."
  }

  return `Не вдалося виконати дію${code ? ` (${code})` : ''}. Спробуйте ще раз.`
}
