import { Hono } from 'hono'
import { config } from '../config.ts'
import { insert, one, run, update } from '../db.ts'
import { currentSession, randomId } from '../lib/auth.ts'
import { now } from '../lib/format.ts'
import { Form, go, me, Oops, type Env, type User } from '../lib/http.ts'
import { notify } from '../lib/notify.ts'
import { publicKey, push, validSubscription } from '../lib/push.ts'
import { page } from '../views/layout.ts'
import { action, avatar, button, form, head, html, icon, linkBtn, tick } from '../views/ui.ts'

export const invitePublic = new Hono<Env>()
export const extraRoutes = new Hono<Env>()

// ---------------------------------------------------------------- invitations
export const inviter = (code: string) => /^[\w-]{8,20}$/.test(code) ? one<User>("SELECT * FROM users WHERE invite_code=? AND status='active'", code) : undefined

/** The new member asks; the person who invited them still has to accept, because links get forwarded. */
export function welcomeInvited(newId: number, name: string, code: string, as: string) {
  const host = inviter(code)
  if (!host || host.id === newId) return
  const kind = as === 'family' ? 'family' : 'friend'
  insert('connections', { lo: Math.min(newId, host.id), hi: Math.max(newId, host.id), kind: 'none', ask_kind: kind, ask_by: newId, created_at: now() })
  notify(host.id, { icon: 'people', text: `${name} joined with your invitation${kind === 'family' ? " and says you're family" : ''}`, url: '/people/connections', actor: newId })
}

invitePublic.get('/join/:code', (c) => {
  const code = c.req.param('code'), host = inviter(code), as = c.req.query('as') === 'family' ? 'family' : ''
  if (c.get('user')) return go(c, host ? `/people/${host.id}` : '/')
  if (!host) return page(c, { title: 'Join', cls: 'narrow', status: 404 }, html`${head('This invitation has ended')}<p>You can still join, then search for the person who sent it.</p>${linkBtn('/register', 'Join free', 'wide')}`)
  return page(c, { title: `${host.name} invited you`, cls: 'narrow', description: `Join ${host.name} on ${config.appName}: family news, work, events and local projects for Liberians at home and abroad.` }, html`
<div class="invite">${avatar({ name: host.name, county: host.county }, 'lg')}<h1>${host.name} invited you ${as ? 'to join the family' : 'to join'}</h1></div>
<p>${config.appName} is for Liberians at home and abroad. Share family news, find work and scholarships, and support projects at home.</p>
${linkBtn(`/register?invite=${encodeURIComponent(code)}${as ? '&as=family' : ''}`, 'Join free', 'wide')}
<p class="meta">When you join, ${host.name.split(' ')[0]} gets a request to connect with you.</p><p class="center">Already a member? <a href="/login?next=${encodeURIComponent('/join/' + code)}">Log in</a></p>`)
})

extraRoutes.get('/invite', (c) => {
  const u = me(c)
  let code = u.invite_code as string | null
  if (!code) update('users', u.id, { invite_code: (code = randomId(8)) })
  const link = `${config.publicUrl}/join/${code}`, first = u.name.split(' ')[0]
  const wa = (text: string) => 'https://wa.me/?text=' + encodeURIComponent(text)
  const send = (text: string, label: any, cls = '') => html`<a class="btn wide ${cls}" rel="noopener noreferrer" target="_blank" href="${wa(text)}">${icon('share')} ${label}</a>`
  return page(c, { title: 'Invite people', section: 'people', cls: 'narrow' }, html`${head('Invite people', '', 'They join with your link, then you accept their request to connect.')}
${send(`This is ${first}. Join me on ${config.appName} so the family can stay in touch: ${link}?as=family`, 'Invite family on WhatsApp')}
${send(`This is ${first}. Join me on ${config.appName}, for Liberians at home and abroad: ${link}`, 'Invite friends on WhatsApp', 'quiet')}
<div class="field share-link"><label for="link">Or copy your link</label><input id="link" value="${link}" readonly></div>
<p class="meta">Anyone with this link can see your name. You accept or decline every request yourself.</p>
${action(c, '/invite/new', 'Make a new link', 'quiet', {}, 'Make a new link? The old one stops working.')}`)
})
extraRoutes.post('/invite/new', (c) => {
  update('users', me(c).id, { invite_code: randomId(8) })
  return go(c, '/invite', 'New link ready. The old one no longer works.')
})

// ---------------------------------------------------------------- phone alerts
const onHere = (session: string) => !!one('SELECT 1 FROM push_subscriptions WHERE session_hash=?', session)

extraRoutes.get('/settings/alerts', (c) => {
  const u = me(c), f = new Form(u), on = onHere(currentSession(c))
  return page(c, { title: 'Phone alerts', cls: 'narrow' }, html`<p><a href="/menu">‹ Menu</a></p>${head('Phone alerts', '', 'Hear about messages and requests when the app is closed.')}
${on ? html`<p class="notice good">Alerts are on for this phone.</p><div class="btns">${action(c, '/settings/alerts/test', 'Send a test alert')}${action(c, '/settings/alerts/off', 'Turn off on this phone')}</div>`
    : html`<div id="push" data-key="${publicKey}">${button('Turn on alerts on this phone', 'wide', html`type="button" hidden`)}<p class="notice" id="push-note">This browser can’t show alerts. Try Chrome on Android. On an iPhone, first add this app to your Home Screen from the Share menu, then open it from there.</p>
${form(c, '/settings/alerts/on', html`<input type="hidden" name="endpoint"><input type="hidden" name="p256dh"><input type="hidden" name="auth">`, { attrs: html`hidden` })}</div>`}
<h2>What to alert me about</h2>${form(c, '/settings/alerts', html`${tick(f, 'push_messages', 'New messages', 'One alert per conversation until you open it.')}${tick(f, 'push_other', 'Everything else', 'Requests, comments, family updates, events and donations. Never likes.')}${button('Save')}`)}
<p class="meta">Alerts say who wrote to you, not what they wrote. Logging out turns them off on that phone.</p>`)
})
extraRoutes.post('/settings/alerts', (c) => {
  const f = c.get('form')
  update('users', me(c).id, { push_messages: f.checked('push_messages'), push_other: f.checked('push_other') })
  return go(c, '/settings/alerts', 'Saved.')
})
extraRoutes.post('/settings/alerts/on', (c) => {
  const f = c.get('form'), [endpoint, p256dh, auth] = [f.raw('endpoint'), f.raw('p256dh'), f.raw('auth')]
  if (!validSubscription(endpoint, p256dh, auth)) throw new Oops(400, 'This browser’s alert service isn’t supported.')
  const session_hash = currentSession(c)
  run('DELETE FROM push_subscriptions WHERE session_hash=? OR endpoint=?', session_hash, endpoint)
  insert('push_subscriptions', { endpoint, session_hash, p256dh, auth, created_at: now() })
  return go(c, '/settings/alerts', 'Alerts are on.')
})
extraRoutes.post('/settings/alerts/off', (c) => {
  run('DELETE FROM push_subscriptions WHERE session_hash=?', currentSession(c))
  return go(c, '/settings/alerts', 'Alerts are off on this phone.')
})
extraRoutes.post('/settings/alerts/test', (c) => {
  push([me(c).id], 'other', { title: 'Alerts are working', url: '/settings/alerts' })
  return go(c, '/settings/alerts', 'Test sent. It should arrive in a few seconds.')
})
