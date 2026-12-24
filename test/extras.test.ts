import assert from 'node:assert/strict'
import { createECDH, randomBytes } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import sharp from 'sharp'
import * as webpush from 'web-push'
import { Browser, connect, db, join_, lastId, PASSWORD, setRole } from './helpers.ts'
import { usePush } from '../src/lib/push.ts'

type Got = { endpoint: string; title: string; url: string }
const got: Got[] = []
let fail = 0
usePush(async (s, body) => { if (fail) throw { statusCode: fail }; got.push({ endpoint: s.endpoint, ...JSON.parse(body) }) })
const device = (name: string) => { const e = createECDH('prime256v1'); e.generateKeys(); return { endpoint: `https://fcm.googleapis.com/fcm/send/${name}`, p256dh: e.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') } }
const alertsTo = async (name: string) => { await sleep(20); return got.filter((g) => g.endpoint.endsWith('/' + name)) }
const jpg = async () => new File([new Uint8Array(await sharp({ create: { width: 300, height: 200, channels: 3, background: '#a43' } }).jpeg().toBuffer())], 'a.jpg', { type: 'image/jpeg' })

test('phone alerts: who gets them, how often, and what they never say', async () => {
  const a = await join_('Alma One'), b = await join_('Boima Two')
  await connect(a, b, 'family')
  assert.equal((await b.post('/settings/alerts/on', device('b'))).status, 303)
  const chat = (await a.get(`/people/${b.id}/message`)).location!
  await a.post(chat, { body: 'very private words' })
  await a.post(chat, { body: 'second' })
  let list = await alertsTo('b')
  assert.deepEqual(list.map((x) => [x.title, x.url]), [['Alma One sent a message', chat]], 'one alert until it is opened')
  assert.ok(!JSON.stringify(got).includes('private words'))
  await b.get(chat)
  await a.post(chat, { body: 'third' })
  assert.equal((await alertsTo('b')).length, 2)

  await b.get(chat)
  await b.post('/settings/alerts', { push_other: '1' })
  await a.post(chat, { body: 'muted' })
  assert.equal((await alertsTo('b')).length, 2, 'messages turned off')
  await a.post('/posts', { body: 'x', audience: 'family', kind: 'update' })
  list = await alertsTo('b')
  assert.equal(list.at(-1)!.title, 'Alma One shared a family update')
  await b.post('/posts', { body: 'like me', audience: 'members', kind: 'update' })
  await a.post(`/posts/${lastId('posts')}/like`)
  assert.equal((await alertsTo('b')).length, 3, 'likes stay quiet')

  await b.post('/logout')
  assert.equal(db.count('SELECT count(*) FROM push_subscriptions'), 0, 'logging out stops alerts on a shared phone')
})

test('alert addresses must be real push services, and dead ones are dropped', async () => {
  const u = await join_('Sub Scriber'), ok = device('dead')
  for (const endpoint of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://evil.example/x', 'https://fcm.googleapis.com.evil.example/x', 'https://fcm.googleapis.com:8443/x', 'https://a@fcm.googleapis.com/x', 'file:///etc/passwd'])
    assert.equal((await u.post('/settings/alerts/on', { ...ok, endpoint })).status, 400, endpoint)
  assert.equal((await u.post('/settings/alerts/on', { ...ok, p256dh: 'short' })).status, 400)
  await u.post('/settings/alerts/on', ok)
  // The real library accepts what we stored and our keys.
  const keys = JSON.parse((await import('node:fs')).readFileSync(process.env.DATA_DIR + '/push-keys.json', 'utf8'))
  const req = webpush.generateRequestDetails({ endpoint: ok.endpoint, keys: { p256dh: ok.p256dh, auth: ok.auth } }, 'hello', { vapidDetails: { subject: 'https://example.com', ...keys }, topic: 'L21lc3NhZ2VzLzQ' })
  assert.ok(req.body && !req.body.includes('hello') && String(req.headers.Authorization).startsWith('vapid'))
  fail = 410
  await u.post('/settings/alerts/test'); await sleep(20)
  fail = 0
  assert.equal(db.count('SELECT count(*) FROM push_subscriptions'), 0)
})

test('an invitation creates a request, never a connection', async () => {
  const host = await join_('Hosting Person')
  const link = (await host.get('/invite')).body.match(/id="link" value="http:\/\/[^/]+(\/join\/[\w-]+)"/)![1]!
  const guest = new Browser()
  const page = (await guest.get(link + '?as=family')).body
  assert.ok(page.includes('Hosting Person invited you to join the family') && !page.includes(host.contact))
  const invite = link.split('/').pop()!
  assert.ok((await guest.get(`/register?invite=${invite}&as=family`)).body.includes(`name="invite" value="${invite}"`))
  const fresh = await join_('New Cousin', { invite, as: 'family' })
  const k = db.one('SELECT * FROM connections WHERE hi=?', fresh.id)!
  assert.deepEqual([k.kind, k.ask_kind, k.ask_by], ['none', 'family', fresh.id])
  await host.post('/posts', { body: 'family secret', audience: 'family', kind: 'update' })
  assert.equal((await fresh.get(`/posts/${lastId('posts')}`)).status, 404)
  await host.post(`/people/${fresh.id}/accept`)
  assert.equal((await fresh.get(`/posts/${lastId('posts')}`)).status, 200)
  await host.post('/invite/new')
  assert.equal((await guest.get(link)).status, 404)
  await join_('Bad Code', { invite: "x' OR 1=1" })
  await join_('Old Link', { invite })
  assert.equal(db.count('SELECT count(*) FROM connections WHERE lo=? OR hi=?', host.id, host.id), 1)
})

test('chat photos stay in the chat, and deleting removes them', async () => {
  const a = await join_('Pic Sender'), b = await join_('Pic Getter'), out = await join_('Out Sider'), mod = await join_('Mod Erator')
  setRole(mod, 'moderator')
  const chat = (await a.get(`/people/${b.id}/message`)).location!
  assert.equal((await a.post(chat, { body: '' })).status, 400)
  assert.equal((await a.post(chat, { body: '', photo: await jpg() })).status, 303)
  const id = lastId('messages'), url = `/media/${db.one('SELECT photo_id FROM messages WHERE id=?', id)!.photo_id}`
  assert.deepEqual([(await a.get(url)).status, (await b.get(url)).status, (await out.get(url)).status, (await new Browser().get(url)).status, (await mod.get(url)).status], [200, 200, 404, 404, 404])
  assert.ok((await b.get('/messages')).body.includes('Photo'))
  assert.ok((await b.get(chat)).body.includes(url), 'the photo shows in the chat')
  await a.post('/settings/profile', { name: 'Pic Sender', country: 'Liberia', timezone: 'Africa/Monrovia', photo: await jpg() })
  const face = db.one('SELECT photo_id FROM users WHERE id=?', a.id)!.photo_id
  assert.ok(face)
  const shown = (await b.get(chat)).body.split('id="msgs"')[1]!
  assert.ok(shown.includes(url) && !shown.includes(face), 'and never the profile photo instead')
  assert.equal((await b.post('/report', { kind: 'message', id: String(id), reason: 'harm' })).status, 303)
  assert.equal((await mod.get(url)).status, 200, 'a moderator can see a reported photo')
  assert.equal((await b.get(`/messages/delete/${id}`)).status, 404)
  assert.equal((await b.post(`/messages/delete/${id}`)).status, 404)
  assert.equal((await a.post(`/messages/delete/${id}`)).status, 303)
  assert.equal((await b.get(url)).status, 404)
  assert.ok((await mod.get('/mod')).body.includes('Deleted by its author after it was reported'))
})

test('posts can be edited by their author, and reports keep the first version', async () => {
  const a = await join_('Edi Tor'), b = await join_('Re Porter'), mod = await join_('Mod Two')
  setRole(mod, 'moderator')
  await a.post('/posts', { body: 'Pay me for a wonderjob', audience: 'members', kind: 'update' })
  const id = lastId('posts')
  assert.equal((await b.get(`/posts/${id}/edit`)).status, 404)
  assert.equal((await b.post(`/posts/${id}/edit`, { body: 'x' })).status, 404)
  await b.post('/report', { kind: 'post', id: String(id), reason: 'scam' })
  await a.post(`/posts/${id}/edit`, { body: 'Nothing to see' })
  const seen = (await b.get(`/posts/${id}`)).body
  assert.ok(seen.includes('Nothing to see') && seen.includes('edited') && !seen.includes('wonderjob'))
  assert.ok(!(await b.get('/search?q=wonderjob')).body.includes('Edi Tor'))
  assert.ok((await mod.get('/mod')).body.includes('Pay me for a wonderjob'))
  await a.post(`/posts/${id}/delete`)
  assert.ok((await mod.get('/mod')).body.includes('Pay me for a wonderjob'))
  await a.post('/settings/data/delete', { pass: PASSWORD })
  assert.ok((await mod.get('/mod')).body.includes('Pay me for a wonderjob'), 'leaving does not hide an open report')
  await mod.post('/mod/act', { kind: 'post', id: String(id), act: 'dismiss' })
  assert.equal(db.count("SELECT count(*) FROM reports WHERE snapshot LIKE '%wonderjob%'"), 0, 'erased once reviewed')
})
