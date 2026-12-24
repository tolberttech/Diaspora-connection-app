/* Fresh pages when the network is good, saved pages when it isn't. */
const SHELL = 'shell-__VERSION__', PAGES = 'pages', KEEP = 40, PATIENCE = 6000
const OFFLINE = '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Offline</title><link rel="stylesheet" href="__CSS__"><body><main><div class="empty"><h1>You’re offline</h1><p>This page isn’t saved on your phone yet. Pages you’ve opened before still work.</p><p><a class="btn" href="/">Go to home</a></p></div></main></body></html>'
const ASSETS = __ASSETS__

addEventListener('install', (e) => { skipWaiting(); e.waitUntil(caches.open(SHELL).then((c) => c.addAll(ASSETS))) })
addEventListener('activate', (e) => e.waitUntil(caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== SHELL && k !== PAGES).map((k) => caches.delete(k)))).then(() => clients.claim())))

async function save(req, res) {
  const c = await caches.open(PAGES)
  await c.put(req, res)
  const keys = await c.keys()
  for (const k of keys.slice(0, Math.max(0, keys.length - KEEP))) await c.delete(k)
}
async function saved(req) {
  const hit = await (await caches.open(PAGES)).match(req)
  if (!hit) return null
  const body = (await hit.text()).replace('<head>', '<head><meta name="saved-at" content="1">')
  return new Response(body, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Content-Security-Policy': hit.headers.get('Content-Security-Policy') || "default-src 'self'" } })
}
async function visit(e) {
  const req = e.request
  const net = fetch(req).then((res) => {
    // Sent to the login page: the session is over, so forget the saved pages.
    if (res.redirected && new URL(res.url).pathname === '/login' || res.type === 'opaqueredirect') { if (res.type !== 'opaqueredirect') e.waitUntil(caches.delete(PAGES)); return res }
    if (res.ok && !res.redirected && (res.headers.get('Content-Type') || '').includes('text/html') && res.headers.get('Cache-Control') !== 'no-store') e.waitUntil(save(req, res.clone()))
    return res
  })
  e.waitUntil(net.catch(() => {}))
  try {
    const slow = new Promise((ok) => setTimeout(ok, PATIENCE))
    return (await Promise.race([net, slow])) || (await saved(req)) || (await net)
  } catch {
    return (await saved(req)) || new Response(OFFLINE.replace('__CSS__', ASSETS[0]), { headers: { 'Content-Type': 'text/html; charset=utf-8' } })
  }
}
addEventListener('fetch', (e) => {
  const req = e.request, url = new URL(req.url)
  if (url.origin !== location.origin) return
  if (req.method === 'POST') { if (/^\/(logout|login|register|recover|settings\/data\/delete)$/.test(url.pathname)) e.waitUntil(caches.delete(PAGES)); return }
  if (req.method !== 'GET') return
  if (url.pathname.startsWith('/s/')) return e.respondWith(caches.match(req).then((r) => r || fetch(req)))
  if (req.mode === 'navigate' && !/^\/(media|voice|settings|notifications|join|invite|messages\/delete|mod|donations|recover|sw\.js)/.test(url.pathname) && !url.pathname.endsWith('.ics')) e.respondWith(visit(e))
})

addEventListener('push', (e) => e.waitUntil((async () => {
  let a = {}
  try { a = e.data.json() } catch {}
  const url = typeof a.url === 'string' && a.url.startsWith('/') ? a.url : '/notifications'
  // Already looking at that conversation: no need to interrupt.
  const open = await clients.matchAll({ type: 'window' })
  if (open.some((w) => w.focused && new URL(w.url).pathname === url)) return
  await registration.showNotification(a.title || 'Something new', { tag: url, icon: '/s/icon-192.png', data: url })
})()))
addEventListener('notificationclick', (e) => {
  e.notification.close()
  e.waitUntil((async () => {
    const url = new URL(e.notification.data || '/', location.origin).href
    for (const w of await clients.matchAll({ type: 'window' })) try { await w.focus(); return await w.navigate(url) } catch {}
    return clients.openWindow(url)
  })())
})
