import type { Context } from 'hono'
import { getCookie, setCookie } from 'hono/cookie'
import { config, isHttps } from '../config.ts'
import type { Row } from '../db.ts'

export interface User extends Row {
  id: number; name: string; role: 'member' | 'moderator' | 'admin'; county: string; timezone: string
}
export type Env = { Variables: { user: User | null; csrf: string; form: Form; submission: string; badges: { chat: number; alerts: number } } }
export type C = Context<Env>

/** An expected problem, shown to the person in plain words. */
export class Oops extends Error {
  status: 400 | 403 | 404 | 409 | 413 | 429
  constructor(status: Oops['status'], message: string) {
    super(message)
    this.status = status
  }
}
export const notFound = (what = 'page') => new Oops(404, `We couldn't find that ${what}. It may have been removed, or it's private.`)

/** The signed-in user. Only call from routes behind `signedIn`. */
export const me = (c: C) => c.get('user')!
export const isMod = (u: User | null | undefined) => !!u && u.role !== 'member'
export const idParam = (c: C, name = 'id') => {
  const n = Number(c.req.param(name))
  if (!Number.isSafeInteger(n) || n < 1) throw notFound()
  return n
}
export const query = (c: C, name: string) => (c.req.query(name) ?? '').trim().slice(0, 100)

export const cookieOptions = { path: '/', httpOnly: true, sameSite: 'Lax', secure: isHttps } as const

/** Redirect after a successful form, with an optional one-time message. */
export function go(c: C, to: string, flash?: string) {
  if (flash) setCookie(c, 'flash', flash, { ...cookieOptions, maxAge: 60 })
  return c.redirect(to, 303)
}

/** A same-site path, or the fallback. Stops ?next= from sending people to another site. */
export function safePath(path: string | undefined, fallback = '/') {
  if (!path) return fallback
  try {
    const base = 'http://x.invalid'
    const u = new URL(path, base)
    if (!path.startsWith('/') || u.origin !== base) return fallback
    return u.pathname + u.search + u.hash
  } catch { return fallback }
}

export function back(c: C, fallback: string) {
  const ref = c.req.header('referer')
  if (!ref) return fallback
  try {
    const u = new URL(ref)
    return u.host === c.req.header('host') ? safePath(u.pathname + u.search, fallback) : fallback
  } catch { return fallback }
}

export function clientIp(c: C): string {
  if (config.trustProxy) {
    const chain = c.req.header('x-forwarded-for')?.split(',')
    // The last entry is the one our own proxy added; earlier ones can be made up by the caller.
    if (chain?.length) return chain.at(-1)!.trim()
  }
  return (c.env as any)?.incoming?.socket?.remoteAddress ?? 'local'
}

const hits = new Map<string, { n: number; until: number }>()
setInterval(() => { const t = Date.now(); for (const [k, v] of hits) if (v.until < t) hits.delete(k) }, 60_000).unref()

export function limit(key: string, max: number, windowMs: number, message = "You're doing that too fast. Wait a little, then try again.") {
  const t = Date.now()
  const h = hits.get(key)
  if (!h || h.until < t) { hits.set(key, { n: 1, until: t + windowMs }); return }
  if (++h.n > max) throw new Oops(429, message)
}
export const clearLimit = (key: string) => hits.delete(key)

export const saveData = (c: C) => !!c.get('user')?.data_saver || c.req.header('save-data') === 'on'
export { getCookie, setCookie }

type TextRule = { label: string; max: number; min?: number; optional?: boolean }

/** Reads and checks submitted fields, collecting every problem so the form can show them all at once. */
export class Form {
  data: Record<string, any>
  errors: Record<string, string> = {}
  constructor(data: Record<string, any> = {}) { this.data = data }

  get ok() { return Object.keys(this.errors).length === 0 }
  fail(name: string, message: string) { this.errors[name] ??= message }
  raw(name: string): string {
    const v = Array.isArray(this.data[name]) ? this.data[name][0] : this.data[name]
    // Saved records hold numbers; a stored 1 has to show as a ticked box.
    return typeof v === 'string' ? v : typeof v === 'number' ? String(v) : ''
  }
  many(name: string): string[] {
    return [this.data[name] ?? []].flat().filter((v): v is string => typeof v === 'string')
  }
  text(name: string, { label, max, min = 1, optional }: TextRule): string {
    // Strip control characters and the invisible direction overrides used to disguise links.
    const v = this.raw(name).replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, '').trim()
    if (!v) { if (!optional) this.fail(name, `Add ${label}.`) }
    else if (v.length < min) this.fail(name, `Use at least ${min} characters for ${label}.`)
    else if (v.length > max) this.fail(name, `Keep ${label} under ${max.toLocaleString('en-US')} characters. You have ${v.length.toLocaleString('en-US')}.`)
    return v
  }
  pick<T extends string>(name: string, options: readonly T[], label: string, optional = false): T {
    const v = this.raw(name) as T
    if (!v && optional) return '' as T
    if (!options.includes(v)) { this.fail(name, `Choose ${label}.`); return '' as T }
    return v
  }
  checked(name: string) { return this.raw(name) ? 1 : 0 }
  url(name: string, label: string): string {
    let v = this.text(name, { label, max: 500, optional: true })
    if (!v) return ''
    if (!/^[a-z][a-z0-9+.-]*:/i.test(v)) v = 'https://' + v
    try {
      const u = new URL(v)
      if (!/^https?:$/.test(u.protocol) || !u.hostname.includes('.')) throw 0
      return u.href
    } catch { this.fail(name, `Check ${label}. It should look like https://example.com`); return v }
  }
  cents(name: string, label: string, max = 100_000_000): number {
    const v = this.raw(name).replace(/[,\s$]/g, '')
    const n = /^\d+(\.\d{1,2})?$/.test(v) ? Math.round(Number(v) * 100) : 0
    if (n < 100 || n > max * 100) this.fail(name, `Enter ${label} as a number, for example 50.`)
    return n
  }
  file(name: string): File | null {
    const v = [this.data[name]].flat()[0]
    return v instanceof File && v.size > 0 ? v : null
  }
}
