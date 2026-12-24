export const now = () => Date.now()
export const MIN = 60_000, HOUR = 60 * MIN, DAY = 24 * HOUR

const formatters = new Map<string, Intl.DateTimeFormat>()
function fmt(tz: string, opts: Intl.DateTimeFormatOptions) {
  const key = tz + JSON.stringify(opts)
  let f = formatters.get(key)
  if (!f) formatters.set(key, (f = new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...opts })))
  return f
}

export const dateTime = (ms: number, tz: string) =>
  fmt(tz, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).format(ms).replace(/ (am|pm)/, ' $1')
export const clock = (ms: number, tz: string) => fmt(tz, { hour: 'numeric', minute: '2-digit', hour12: true }).format(ms)
export const shortDate = (ms: number, tz = 'UTC') => fmt(tz, { day: 'numeric', month: 'short', year: 'numeric' }).format(ms)
export const dayName = (ms: number, tz: string) => fmt(tz, { weekday: 'long', day: 'numeric', month: 'long' }).format(ms)

/** YYYY-MM-DD in the given zone. */
export function isoDay(ms: number, tz: string) {
  const p = Object.fromEntries(fmt(tz, { year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(ms).map((x) => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day}`
}
export function isoTime(ms: number, tz: string) {
  const p = Object.fromEntries(fmt(tz, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(ms).map((x) => [x.type, x.value]))
  return `${p.hour}:${p.minute}`
}
export const dayLabel = (iso: string) => shortDate(Date.parse(iso + 'T00:00:00Z'))

/** Wall-clock date and time in a zone, to UTC ms. NaN when invalid. */
export function zonedToUtc(date: string, time: string, tz: string): number {
  if (!isDate(date) || !/^([01]\d|2[0-3]):[0-5]\d$/.test(time)) return NaN
  const wanted = Date.parse(`${date}T${time}:00Z`)
  let guess = wanted
  // Twice, because the first correction can cross a daylight-saving change.
  for (let i = 0; i < 2; i++) guess += wanted - Date.parse(`${isoDay(guess, tz)}T${isoTime(guess, tz)}:00Z`)
  return guess
}

export function isDate(s: string) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const ms = Date.parse(s + 'T00:00:00Z')
  return !Number.isNaN(ms) && new Date(ms).toISOString().slice(0, 10) === s
}

export function ago(ms: number) {
  const d = now() - ms
  if (d < MIN) return 'just now'
  if (d < HOUR) return `${Math.floor(d / MIN)} min ago`
  if (d < DAY) return `${Math.floor(d / HOUR)} hr ago`
  if (d < 7 * DAY) return Math.floor(d / DAY) === 1 ? 'yesterday' : `${Math.floor(d / DAY)} days ago`
  return shortDate(ms)
}

export function money(cents: number, currency: string) {
  const n = (cents / 100).toLocaleString('en-US', { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })
  return currency === 'LRD' ? `L$${n}` : `US$${n}`
}

export const plural = (n: number, one: string, many = one + 's') => `${n.toLocaleString('en-US')} ${n === 1 ? one : many}`
export const kb = (bytes: number) => `${Math.max(1, Math.round(bytes / 1024))} KB`
export const slug = (s: string) => s.toLowerCase().replace(/[^a-z]+/g, '-')
export const excerpt = (s: string, n = 140) => (s.length > n ? s.slice(0, n).replace(/\s+\S*$/, '') + '…' : s)
export const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean)
