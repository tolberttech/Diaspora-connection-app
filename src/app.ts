import { readFileSync } from 'node:fs'
import { Hono } from 'hono'
import { bodyLimit } from 'hono/body-limit'
import { compress } from 'hono/compress'
import { config, isHttps } from './config.ts'
import { one, run } from './db.ts'
import { csrfMatches, loadSession, sha } from './lib/auth.ts'
import { DAY, MIN, now } from './lib/format.ts'
import { Form, Oops, clientIp, go, limit, safePath, isMod, setCookie, cookieOptions, type C, type Env } from './lib/http.ts'
import { MAX_UPLOAD } from './lib/media.ts'
import { sweepVoices } from './lib/voice.ts'
import { badges } from './lib/notify.ts'
import { assets, page } from './views/layout.ts'
import { empty, linkBtn } from './views/ui.ts'
import { accountRoutes, authRoutes } from './routes/account.ts'
import { feedRoutes } from './routes/feed.ts'
import { peopleRoutes } from './routes/people.ts'
import { groupRoutes } from './routes/groups.ts'
import { messageRoutes } from './routes/messages.ts'
import { workPublic, workRoutes } from './routes/work.ts'
import { eventPublic, eventRoutes } from './routes/events.ts'
import { memorialPublic, memorialRoutes } from './routes/memorials.ts'
import { remindBirthdays } from './lib/birthdays.ts'
import { fundPublic, fundRoutes } from './routes/fundraisers.ts'
import { modRoutes, safetyRoutes } from './routes/safety.ts'
import { extraRoutes, invitePublic } from './routes/extras.ts'
import { mediaRoutes, publicRoutes, searchRoutes } from './routes/misc.ts'

export const app = new Hono<Env>()

const CSP = [
  "default-src 'none'", "script-src 'self'", "style-src 'self'", "img-src 'self' blob:", "media-src 'self'", "connect-src 'self'",
  "manifest-src 'self'", "worker-src 'self'", "form-action 'self'", "base-uri 'none'", "frame-ancestors 'none'",
].join('; ')

app.use(async (c, next) => {
  await next()
  const h = c.res.headers
  h.set('Content-Security-Policy', CSP)
  h.set('X-Content-Type-Options', 'nosniff')
  h.set('Referrer-Policy', 'same-origin')
  h.set('Permissions-Policy', 'camera=(), microphone=(self), geolocation=(), payment=()')
  if (isHttps) h.set('Strict-Transport-Security', 'max-age=31536000')
  if (!h.has('Cache-Control')) h.set('Cache-Control', 'private, no-cache')
})
app.use(compress())

// ---- Static files. Read once at start; there are only a handful.
const TYPES: Record<string, string> = { css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml', png: 'image/png' }
const file = (name: string) => readFileSync(new URL(`../public/${name}`, import.meta.url))
for (const name of ['app.css', 'app.js', 'icons.svg', 'icon.svg', 'icon-192.png', 'icon-512.png']) {
  const body = file(name)
  app.get(`/s/${name}`, (c) => c.body(body, 200, {
    'Content-Type': TYPES[name.split('.').pop()!]!,
    'Cache-Control': c.req.query('v') ? 'public, max-age=31536000, immutable' : 'public, max-age=86400',
  }))
}
const worker = file('sw.js').toString().replace('__ASSETS__', JSON.stringify(assets)).replace('__VERSION__', sha(assets.join()).slice(0, 10))
app.get('/sw.js', (c) => c.body(worker, 200, { 'Content-Type': 'text/javascript', 'Cache-Control': 'no-cache' }))
app.get('/manifest.webmanifest', (c) => c.body(JSON.stringify({
  name: config.appName, short_name: config.appName, start_url: '/', display: 'standalone', background_color: '#f3f5fa', theme_color: '#1e2a66',
  description: 'Family news, work, events and local projects for Liberians at home and abroad.',
  icons: [{ src: '/s/icon-192.png', sizes: '192x192', type: 'image/png' }, { src: '/s/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }],
}), 200, { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'public, max-age=86400' }))
app.get('/healthz', (c) => { one('SELECT 1'); return c.text('ok') })

// ---- Every page
app.use(bodyLimit({ maxSize: MAX_UPLOAD + 100_000, onError: () => { throw new Oops(413, 'That file is too big. Choose one under 10 MB.') } }))
app.use(async (c, next) => {
  loadSession(c)
  const user = c.get('user')
  if (user && c.req.method === 'GET') c.set('badges', badges(user.id))
  await next()
})

app.use(async (c, next) => {
  if (c.req.method === 'GET' || c.req.method === 'HEAD') return next()
  if (c.req.method !== 'POST') throw new Oops(400, "That isn't something this page can do.")

  const user = c.get('user')
  const who = user ? `u${user.id}` : `ip${clientIp(c)}`
  limit(`post:${who}`, user ? 120 : 600, 60_000)

  // Two independent checks that the form came from our own page.
  const origin = c.req.header('origin')
  if (origin && origin !== 'null' && new URL(origin).host !== c.req.header('host') && origin !== new URL(config.publicUrl).origin)
    throw new Oops(403, 'That request came from another website, so we stopped it.')
  const form = new Form(await c.req.parseBody({ all: true }))
  c.set('form', form)
  if (!csrfMatches(c, form.raw('_csrf'))) throw new Oops(403, 'This page was open too long and has expired. Go back, refresh the page, and try again. Nothing was saved.')

  // On a bad connection people press Send twice, or the browser retries. The second identical submission gets the first one's result.
  const once = form.raw('_once')
  if (!once) return next()
  const content = Object.entries(form.data).map(([k, v]) => [k, [v].flat().map((x: any) => (typeof x === 'string' ? x : `${x.name}:${x.size}`))])
  const key = sha(JSON.stringify([who, c.req.path, content]))
  if (run('INSERT OR IGNORE INTO submissions (key, created_at) VALUES (?,?)', key, now()).changes === 0) {
    const first = one('SELECT location FROM submissions WHERE key=?', key)
    if (first?.location) confirmSaved(c, once)
    return go(c, first?.location || '/')
  }
  let done = false
  try {
    await next()
    const location = c.res.status === 303 ? c.res.headers.get('location') : null
    if (location) {
      run('UPDATE submissions SET location=? WHERE key=?', location, key)
      confirmSaved(c, once)
      done = true
    }
  } finally {
    if (!done) run('DELETE FROM submissions WHERE key=?', key)
  }
})
/** Tells the page's script which form was saved, so it can drop that draft. Script can read it on purpose; it isn't a secret. */
function confirmSaved(c: C, once: string) {
  if (/^[\w-]{1,40}$/.test(once)) setCookie(c, 'done', once, { ...cookieOptions, httpOnly: false, maxAge: 600 })
}
const sweep = () => { run('DELETE FROM submissions WHERE created_at<?', now() - 2 * DAY); sweepVoices() }
sweep()
setInterval(sweep, DAY / 4).unref()
remindBirthdays()
setInterval(() => remindBirthdays(), 15 * MIN).unref()

// ---- Open to everyone
app.route('/', publicRoutes)
app.route('/', authRoutes)
app.route('/', invitePublic)
app.route('/', mediaRoutes)
app.route('/', workPublic)
app.route('/', eventPublic)
app.route('/', fundPublic)
app.route('/', memorialPublic)

// ---- Members only from here down
app.use(async (c, next) => {
  if (c.get('user')) return next()
  if (c.req.header('x-fetch')) return c.text('Log in again', 401)
  const to = c.req.method === 'GET' ? safePath(c.req.path + (new URL(c.req.url).search || '')) : '/'
  return c.redirect('/login' + (to === '/' ? '' : `?next=${encodeURIComponent(to)}`), 303)
})
for (const r of [feedRoutes, accountRoutes, peopleRoutes, groupRoutes, messageRoutes, workRoutes, eventRoutes, fundRoutes, memorialRoutes, searchRoutes, safetyRoutes, extraRoutes]) app.route('/', r)

app.use('/mod/*', async (c, next) => { if (!isMod(c.get('user'))) throw new Oops(404, "We couldn't find that page."); await next() })
app.route('/', modRoutes)

function problem(c: C, status: number, message: string) {
  if (c.req.header('x-fetch')) return c.text(message, status as any)
  if (!c.get('csrf')) loadSession(c)
  return page(c, { title: status === 404 ? 'Not found' : 'Something went wrong', status }, empty(message, linkBtn('/', 'Go to home')))
}
app.notFound((c) => problem(c, 404, "We couldn't find that page. The link may be old or mistyped."))
app.onError((e, c) => {
  if (e instanceof Oops) return problem(c, e.status, e.message)
  console.error(`${c.req.method} ${c.req.path}`, e)
  return problem(c, 500, 'Something broke on our side. What you typed may not have been saved. Try again in a minute.')
})
