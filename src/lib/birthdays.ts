import { all, run, type Row } from '../db.ts'
import { notBlocked } from './access.ts'
import { DAY, isDate, isoDay, isoTime, now } from './format.ts'
import { notify } from './notify.ts'

export const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
  .map((m, i) => [String(i + 1).padStart(2, '0'), m] as [string, string])
/** "03-12" to "12 March". */
export const birthdayText = (b: string) => (b ? `${Number(b.slice(3))} ${MONTHS[Number(b.slice(0, 2)) - 1]![1]}` : '')

/** The stored birthdays celebrated on a date. Someone born on 29 February is remembered on the 28th in other years. */
export function celebrated(iso: string) {
  const day = iso.slice(5)
  return day === '02-28' && !isDate(iso.slice(0, 4) + '-02-29') ? ['02-28', '02-29'] : [day]
}

/** People close to this member with a birthday in the coming week, soonest first. */
export function upcomingBirthdays(meId: number, tz: string, days = 7): (Row & { inDays: number })[] {
  return Array.from({ length: days }, (_, inDays) => {
    const keys = celebrated(new Date(Date.parse(isoDay(now(), tz)) + inDays * DAY).toISOString().slice(0, 10))
    return all(`SELECT u.id, u.name, u.county, u.photo_id, u.birthday FROM links l JOIN users u ON u.id=l.other
      WHERE l.me=@me AND u.birthday IN (@a,@b) AND u.status='active' AND (l.kind='family' OR u.birthday_vis='connections') AND ${notBlocked('u.id')} ORDER BY u.name`,
      { me: meId, a: keys[0], b: keys.at(-1) }).map((u) => ({ ...u, inDays }))
  }).flat()
}

/** Tells family once a year, during the day where they live. */
export function remindBirthdays(at = now()) {
  const near = [...new Set([-1, 0, 1].flatMap((d) => celebrated(new Date(at + d * DAY).toISOString().slice(0, 10))))]
  const pairs = all(`SELECT u.id, u.name, u.birthday, t.id AS told, t.timezone FROM users u JOIN links l ON l.me=u.id AND l.kind='family' JOIN users t ON t.id=l.other
    WHERE u.birthday IN (${near.map(() => '?').join()}) AND u.status='active' AND t.status='active'`, ...near)
  for (const p of pairs) {
    const today = isoDay(at, p.timezone), hour = Number(isoTime(at, p.timezone).slice(0, 2))
    if (hour < 8 || hour >= 21 || !celebrated(today).includes(p.birthday)) continue
    if (run('INSERT OR IGNORE INTO birthday_reminders (user_id, told_id, year) VALUES (?,?,?)', p.id, p.told, Number(today.slice(0, 4))).changes)
      notify(p.told, { icon: 'calendar', text: `Today is ${p.name}'s birthday`, url: `/people/${p.id}`, actor: p.id })
  }
}
