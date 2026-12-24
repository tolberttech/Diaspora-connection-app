import { createHash, createHmac, randomBytes, randomInt, scrypt, timingSafeEqual } from 'node:crypto'
import { secret, isHttps } from '../config.ts'
import { one, run, insert } from '../db.ts'
import { DAY, HOUR, now } from './format.ts'
import { cookieOptions, getCookie, setCookie, type C, type Form, type User } from './http.ts'

export const SESSION_COOKIE = isHttps ? '__Host-sid' : 'sid'
const GUEST_COOKIE = 'guest'
export const SESSION_LIFE = 60 * DAY

export const sha = (s: string) => createHash('sha256').update(s).digest('hex')
export const randomId = (bytes = 16) => randomBytes(bytes).toString('base64url')

const N = 16384, r = 8, p = 5
const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((ok, no) => scrypt(password.normalize('NFKC'), salt, 32, { N, r, p, maxmem: 64 * 1024 * 1024 }, (e, k) => (e ? no(e) : ok(k))))

export async function hashPassword(password: string) {
  const salt = randomBytes(16)
  return `scrypt$${salt.toString('base64')}$${(await derive(password, salt)).toString('base64')}`
}
const dummy = `scrypt$${randomBytes(16).toString('base64')}$${randomBytes(32).toString('base64')}`

/** Does the same work when there's no such account, so timing doesn't reveal who is a member. */
export async function verifyPassword(password: string, stored: string | undefined) {
  const [, salt, key] = (stored ?? dummy).split('$')
  const got = await derive(password, Buffer.from(salt!, 'base64'))
  return timingSafeEqual(got, Buffer.from(key!, 'base64')) && !!stored
}

const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789' // no 0/O, 1/I/L
export const codeOf = (n: number) => Array.from({ length: n }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')
export const newRecoveryCode = () => codeOf(16).match(/.{4}/g)!.join('-')
export const hashRecovery = (code: string) => sha('recovery:' + code.toUpperCase().replace(/[^A-Z0-9]/g, ''))

/** Email or phone, normalised. Local Liberian numbers (0770…, 0886…) become +231. */
export function parseContact(input: string): { email: string; phone?: never } | { phone: string; email?: never } | null {
  const s = input.trim()
  if (s.includes('@')) return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(s) && s.length <= 200 ? { email: s.toLowerCase() } : null
  if (/[^\d\s()+.-]/.test(s)) return null
  const digits = s.replace(/\D/g, '')
  let phone: string
  if (s.startsWith('+')) phone = '+' + digits
  else if (digits.startsWith('00')) phone = '+' + digits.slice(2)
  else if (digits.startsWith('0')) phone = '+231' + digits.slice(1)
  else if (digits.startsWith('231')) phone = '+' + digits
  else return null
  return /^\+\d{8,15}$/.test(phone) ? { phone } : null
}
export function findByContact(input: string) {
  const c = parseContact(input)
  if (!c) return undefined
  return c.email ? one<User>('SELECT * FROM users WHERE email=?', c.email) : one<User>('SELECT * FROM users WHERE phone=?', c.phone)
}

const WEAK = /^(password|passw0rd|qwerty|liberia|monrovia|iloveyou|abc|admin|welcome|jesus)[\d!.]*$/i
export function checkNewPassword(f: Form, name = 'password') {
  const v = f.raw(name)
  if (v.length < 8) f.fail(name, 'Use at least 8 characters.')
  else if (v.length > 200) f.fail(name, 'Use fewer than 200 characters.')
  else if (WEAK.test(v) || /^(.)\1+$/.test(v) || '01234567890123456789'.includes(v)) f.fail(name, 'That password is easy to guess. Try three or four unrelated words.')
  return v
}

export function startSession(c: C, userId: number) {
  const token = randomId(32)
  insert('sessions', { token_hash: sha(token), user_id: userId, agent: (c.req.header('user-agent') ?? '').slice(0, 200), created_at: now(), seen_at: now() })
  setCookie(c, SESSION_COOKIE, token, { ...cookieOptions, maxAge: SESSION_LIFE / 1000 })
}

export const currentSession = (c: C) => sha(getCookie(c, SESSION_COOKIE) ?? '')

/** Loads the signed-in user and the form token for this browser. */
export function loadSession(c: C) {
  const token = getCookie(c, SESSION_COOKIE)
  let user: User | null = null
  if (token) {
    const hash = sha(token)
    const s = one('SELECT user_id, seen_at FROM sessions WHERE token_hash=? AND seen_at>?', hash, now() - SESSION_LIFE)
    if (s) {
      user = one<User>("SELECT * FROM users WHERE id=? AND status='active'", s.user_id) ?? null
      if (user && s.seen_at < now() - HOUR) {
        run('UPDATE sessions SET seen_at=? WHERE token_hash=?', now(), hash)
        setCookie(c, SESSION_COOKIE, token, { ...cookieOptions, maxAge: SESSION_LIFE / 1000 })
      }
    }
  }
  let binding = user ? token! : getCookie(c, GUEST_COOKIE)
  if (!binding) {
    binding = randomId()
    // Only pages with forms need this, and only for visitors who aren't signed in.
    setCookie(c, GUEST_COOKIE, binding, { ...cookieOptions, maxAge: 7 * DAY / 1000 })
  }
  c.set('user', user)
  c.set('csrf', createHmac('sha256', secret).update('csrf:' + binding).digest('base64url'))
}

export function csrfMatches(c: C, given: string) {
  const a = Buffer.from(given), b = Buffer.from(c.get('csrf'))
  return a.length === b.length && timingSafeEqual(a, b)
}
