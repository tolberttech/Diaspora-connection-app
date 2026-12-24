import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.DATA_DIR = mkdtempSync(join(tmpdir(), 'connect-test-'))
const { app } = await import('../src/app.ts')
export const db = await import('../src/db.ts')
export { app }

const HOST = 'http://localhost'
let n = 0

/** A browser, more or less: keeps cookies and picks the form token up from the page. */
export class Browser {
  cookies = new Map<string, string>()
  id = 0
  async request(path: string, init: RequestInit = {}) {
    const headers = new Headers(init.headers)
    headers.set('host', 'localhost')
    if (!headers.has('cookie')) headers.set('cookie', [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '))
    const res = await app.request(HOST + path, { ...init, headers, redirect: 'manual' })
    for (const c of res.headers.getSetCookie()) {
      const [pair, ...rest] = c.split(';'), i = pair!.indexOf('=')
      if (rest.some((r) => /max-age=0/i.test(r))) this.cookies.delete(pair!.slice(0, i))
      else this.cookies.set(pair!.slice(0, i), pair!.slice(i + 1))
    }
    return res
  }
  async get(path: string) {
    const res = await this.request(path)
    return { status: res.status, body: await res.text(), location: res.headers.get('location'), res }
  }
  async token() { return (await this.get(this.id ? '/settings/privacy' : '/login')).body.match(/name="_csrf" value="([^"]+)"/)![1]! }
  async post(path: string, data: Record<string, string | string[] | File> = {}, headers: Record<string, string> = {}) {
    const body = new FormData()
    body.set('_csrf', await this.token())
    for (const [k, v] of Object.entries(data)) for (const x of [v].flat()) body.append(k, x)
    const res = await this.request(path, { method: 'POST', body, headers })
    return { status: res.status, body: await res.text(), location: res.headers.get('location'), res }
  }
}

export const PASSWORD = 'mango tree river'
export async function join_(name: string, extra: Record<string, string> = {}) {
  const b = new Browser()
  const r = await b.post('/register', { name, contact: `u${++n}@example.com`, password: PASSWORD, country: 'Liberia', county: 'Lofa', agree: '1', ...extra })
  if (r.status !== 200 || !r.body.includes('recovery code')) throw new Error(`join failed: ${r.status} ${r.body.match(/class="err"[^>]*>([^<]+)/)?.[1]}`)
  b.id = Number(db.one('SELECT max(id) AS id FROM users')!.id)
  return Object.assign(b, { code: r.body.match(/id="code">([^<]+)/)![1]!, contact: extra.contact ?? `u${n}@example.com` })
}
export async function connect(a: Browser, b: Browser, kind: 'friend' | 'family') {
  await a.post(`/people/${b.id}/connect`, { kind })
  await b.post(`/people/${a.id}/accept`)
}
export const setRole = (b: Browser, role: string) => db.run('UPDATE users SET role=? WHERE id=?', role, b.id)
export const lastId = (table: string) => Number(db.one(`SELECT max(id) AS id FROM ${table}`)!.id)
