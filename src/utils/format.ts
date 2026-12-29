/** Keeps only digits and a single leading plus sign: "+380 50 123-45-67" -> "+380501234567". */
export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, '')
  return digits ? `+${digits}` : ''
}

/** Human-friendly phone representation for the UI. */
export function formatPhone(phone: string | null): string {
  if (!phone) return 'Не вказано'
  const digits = phone.replace(/\D/g, '')
  if (digits.length === 12 && digits.startsWith('380')) {
    return `+380 ${digits.slice(3, 5)} ${digits.slice(5, 8)} ${digits.slice(8, 10)} ${digits.slice(10, 12)}`
  }
  const grouped = digits.replace(/(\d{2})(?=\d)/g, '$1 ').trim()
  return `+${grouped}`
}

/** "0:45" style countdown. */
export function formatCountdown(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds))
  const minutes = Math.floor(safe / 60)
  const seconds = safe % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

const timeFormatter = new Intl.DateTimeFormat('uk-UA', { hour: '2-digit', minute: '2-digit' })
const shortDateFormatter = new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'short' })
const longDateFormatter = new Intl.DateTimeFormat('uk-UA', { day: 'numeric', month: 'long', year: 'numeric' })
const weekdayFormatter = new Intl.DateTimeFormat('uk-UA', { weekday: 'long' })

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

/** Stable local-calendar key: "2026-12-29". */
export function dayKey(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1000)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

/** "14:05" in the user's locale. */
export function formatMessageTime(unixSeconds: number): string {
  return timeFormatter.format(new Date(unixSeconds * 1000))
}

/** Time for today, "Вчора", a short date within this year, or dd.MM.yy. */
export function formatDialogTime(unixSeconds: number): string {
  if (!unixSeconds) return ''
  const date = new Date(unixSeconds * 1000)
  const now = new Date()
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000)
  if (days === 0) return formatMessageTime(unixSeconds)
  if (days === 1) return 'Вчора'
  if (date.getFullYear() === now.getFullYear()) return shortDateFormatter.format(date).replace('.', '')
  const dd = String(date.getDate()).padStart(2, '0')
  const mm = String(date.getMonth() + 1).padStart(2, '0')
  return `${dd}.${mm}.${String(date.getFullYear()).slice(-2)}`
}

/** Separator label between days of messages. */
export function formatDayLabel(unixSeconds: number): string {
  const date = new Date(unixSeconds * 1000)
  const now = new Date()
  const days = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000)
  if (days === 0) return 'Сьогодні'
  if (days === 1) return 'Вчора'
  if (days > 1 && days < 7) {
    const weekday = weekdayFormatter.format(date)
    return weekday.charAt(0).toLocaleUpperCase('uk') + weekday.slice(1)
  }
  return longDateFormatter.format(date).replace(/\s?р\.$/, '')
}

/** "0:45", "12:03" or "1:02:03" for media duration. */
export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds || 0))
  const hours = Math.floor(safe / 3600)
  const minutes = Math.floor((safe % 3600) / 60)
  const seconds = safe % 60
  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`
  }
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}

/** Human-readable file size: "2,4 МБ". */
export function formatBytes(bytes: number | null): string {
  if (!bytes || bytes <= 0) return ''
  if (bytes < 1024) return `${bytes} Б`
  const kb = bytes / 1024
  if (kb < 1024) return `${Math.round(kb)} КБ`
  const mb = kb / 1024
  if (mb < 1024) return `${mb.toFixed(1).replace('.', ',')} МБ`
  return `${(mb / 1024).toFixed(2).replace('.', ',')} ГБ`
}
