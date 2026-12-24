import assert from 'node:assert/strict'
import { test } from 'node:test'
import sharp from 'sharp'
import { Browser, connect, db, join_, lastId, PASSWORD, setRole } from './helpers.ts'

const ana = await join_('Ana Kollie'), fam = await join_('Fam Kollie'), pal = await join_('Pal Dahn'), out = await join_('Out Sider'), guest = new Browser()
await connect(ana, fam, 'family')
await connect(ana, pal, 'friend')

test('each post audience reaches exactly the right people, everywhere it could appear', async () => {
  const cases = { members: [fam, pal, out], connections: [fam, pal], family: [fam] }
  for (const [audience, allowed] of Object.entries(cases)) {
    const word = `zebra${audience}`
    assert.equal((await ana.post('/posts', { body: `Secret ${word}`, audience, kind: 'update' })).status, 303)
    const id = lastId('posts')
    for (const who of [fam, pal, out]) {
      const ok = (allowed as unknown[]).includes(who)
      assert.equal((await who.get(`/posts/${id}`)).status, ok ? 200 : 404, `${audience} direct link`)
      for (const path of ['/', `/people/${ana.id}`, `/search?q=${word}`]) assert.equal((await who.get(path)).body.includes(`Secret ${word}`), ok, `${audience} on ${path}`)
      assert.equal((await who.post(`/posts/${id}/comments`, { body: 'hi' })).status, ok ? 303 : 404)
      assert.equal((await who.post(`/posts/${id}/like`)).status, ok ? 303 : 404)
      assert.equal((await who.get(`/report?kind=post&id=${id}`)).status, ok ? 200 : 404)
    }
    assert.equal((await guest.get(`/posts/${id}`)).status, 303)
  }
})

test('photos follow the privacy of their post and lose their location data', async () => {
  const jpg = await sharp({ create: { width: 900, height: 600, channels: 3, background: '#357' } }).withExif({ IFD0: { Copyright: 'SECRETEXIF' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '6/1 18/1 0/1' } }).jpeg().toBuffer()
  assert.ok(jpg.includes('SECRETEXIF'))
  assert.equal((await ana.post('/posts', { body: 'Family photo', audience: 'family', kind: 'update', photo: new File([new Uint8Array(jpg)], 'a.jpg', { type: 'image/jpeg' }) })).status, 303)
  const url = `/media/${db.one('SELECT photo_id FROM posts WHERE id=?', lastId('posts'))!.photo_id}`
  assert.equal((await fam.get(url)).status, 200)
  for (const who of [pal, out, guest]) assert.equal((await who.get(url)).status, 404)
  const bytes = Buffer.from(await (await fam.request(url)).arrayBuffer())
  assert.ok(!bytes.includes('SECRETEXIF'))
  assert.equal((await sharp(bytes).metadata()).exif, undefined)
  const bad = await ana.post('/posts', { body: 'x', audience: 'members', kind: 'update', photo: new File(['<svg onload=alert(1)>'], 'a.png', { type: 'image/png' }) })
  assert.equal(bad.status, 400)
})

test('contact details and location follow their settings', async () => {
  await ana.post('/settings/profile', { name: 'Ana Kollie', country: 'Liberia', city: 'Voinjama', county: 'Lofa', timezone: 'Africa/Monrovia' })
  const sees = async (b: Browser, s: string) => (await b.get(`/people/${ana.id}`)).body.includes(s)
  assert.deepEqual([await sees(fam, ana.contact), await sees(pal, ana.contact), await sees(out, ana.contact)], [true, false, false])
  await ana.post('/settings/privacy', { location_vis: 'connections', contact_vis: 'nobody', dm_policy: 'members', discoverable: '1' })
  assert.deepEqual([await sees(fam, ana.contact), await sees(pal, 'Voinjama'), await sees(out, 'Voinjama')], [false, true, false])
  assert.ok(!(await out.get('/people?country=Liberia')).body.includes('Ana Kollie'), 'country filter must not reveal a hidden location')
  assert.ok(!(await out.get('/people?q=voinjama')).body.includes('Ana Kollie'))
  await ana.post('/settings/privacy', { location_vis: 'members', contact_vis: 'nobody', dm_policy: 'members' })
  for (const p of ['/people', '/people?q=ana', '/search?q=ana']) assert.ok(!(await out.get(p)).body.includes('Ana Kollie'), p)
})

test('family status needs both people to agree', async () => {
  const x = await join_('Xavier Toe')
  await x.post(`/people/${pal.id}/connect`, { kind: 'family' })
  await x.post(`/people/${pal.id}/accept`)
  assert.equal(db.one('SELECT kind FROM connections WHERE lo=? AND hi=?', Math.min(x.id, pal.id), Math.max(x.id, pal.id))!.kind, 'none')
  await pal.post(`/people/${x.id}/decline`)
  assert.equal((await x.post(`/people/${pal.id}/vouch`)).status, 403)
})

test('blocking works both ways', async () => {
  const a = await join_('Blocker One'), b = await join_('Blocked Two')
  await connect(a, b, 'friend')
  await a.post('/posts', { body: 'Hello world bbq', audience: 'members', kind: 'update' })
  const id = lastId('posts')
  const chat = (await b.get(`/people/${a.id}/message`)).location!
  await a.post(`/people/${b.id}/block`)
  assert.equal((await b.get(`/people/${a.id}`)).status, 404)
  assert.equal((await a.get(`/people/${b.id}`)).status, 404)
  assert.equal((await b.get(`/posts/${id}`)).status, 404)
  assert.equal((await b.post(chat, { body: 'let me in' })).status, 403)
  assert.ok(!(await b.get('/people?q=blocker')).body.includes('Blocker One'))
})

test('private groups keep posts, members, events and chat inside', async () => {
  await ana.post('/groups/new', { name: 'Quiet Circle', about: 'Private things', privacy: 'private' })
  const g = lastId('groups')
  await ana.post('/posts', { body: 'inside words', group_id: String(g), kind: 'update' })
  const p = lastId('posts')
  await ana.post('/events/new', { title: 'Hidden gathering', body: 'x', place: 'Home', date: '2027-06-01', time: '10:00', hours: '2', timezone: 'Africa/Monrovia', group_id: String(g) })
  const e = lastId('events'), chat = db.one('SELECT id FROM conversations WHERE group_id=?', g)!.id
  await ana.post(`/messages/${chat}`, { body: 'before you joined' })
  const check = async (b: Browser, ok: boolean) => {
    for (const path of [`/posts/${p}`, `/events/${e}`, `/messages/${chat}`]) assert.equal((await b.get(path)).status, ok ? 200 : 404, path)
    assert.equal((await b.get(`/groups/${g}/members`)).status, ok ? 200 : 403)
    assert.equal((await b.get(`/groups/${g}`)).body.includes('inside words'), ok)
    assert.equal((await b.get('/events?month=2027-06')).body.includes('Hidden gathering'), ok)
  }
  await check(pal, false)
  assert.equal((await guest.get(`/events/${e}`)).status, 404)
  assert.equal((await guest.get(`/events/${e}/calendar.ics`)).status, 404)
  await pal.post(`/groups/${g}/join`)
  await check(pal, false)
  assert.equal((await pal.post(`/groups/${g}/members`, { user: String(pal.id), act: 'approve' })).status, 403)
  await ana.post(`/groups/${g}/members`, { user: String(pal.id), act: 'approve' })
  await check(pal, true)
  assert.ok(!(await pal.get(`/messages/${chat}`)).body.includes('before you joined'), 'history before joining stays private')
  assert.equal((await ana.post(`/groups/${g}/leave`)).status, 409, 'the only admin cannot leave')
  await pal.post(`/groups/${g}/leave`)
  await check(pal, false)
})

test('messages: policy, outsiders, retries and badges', async () => {
  const shy = await join_('Shy Person')
  await shy.post('/settings/privacy', { location_vis: 'members', contact_vis: 'family', dm_policy: 'connections', discoverable: '1' })
  assert.equal((await out.get(`/people/${shy.id}/message`)).status, 403)
  const chat = (await shy.get(`/people/${out.id}/message`)).location!
  assert.equal((await out.post(chat, { body: 'hi' })).status, 403, 'an empty chat opened by the other side is not permission')
  const send = () => shy.post(chat, { body: '<img src=x onerror=alert(1)> hello', client_id: 'same-one' }, { 'x-fetch': '1' })
  const first = await send()
  assert.ok(first.body.includes('&lt;img') && !first.body.includes('<img src=x'))
  await send()
  assert.equal(db.count('SELECT count(*) FROM messages WHERE client_id=?', 'same-one'), 1)
  assert.equal(JSON.parse((await out.get('/badges')).body).chat, 1)
  assert.equal((await out.post(chat, { body: 'hello back' })).status, 303, 'can answer once they have written')
  assert.equal((await pal.get(chat)).status, 404)
  assert.equal((await pal.get(chat + '/new?after=0')).status, 404)
  assert.equal((await pal.post(chat, { body: 'x' })).status, 404)
  const m = lastId('messages')
  assert.equal((await pal.get(`/report?kind=message&id=${m}`)).status, 404)
  await out.get(chat)
  assert.equal(JSON.parse((await out.get('/badges')).body).chat, 0)
})

test('only owners can change their things', async () => {
  await ana.post('/opportunities/new', { kind: 'job', title: 'Cook', org: 'Cafe', body: 'Cook food' })
  const o = lastId('opportunities')
  assert.equal((await out.get(`/opportunities/${o}/edit`)).status, 403)
  assert.equal((await out.post(`/opportunities/${o}/edit`, { kind: 'job', title: 'Hacked', org: 'x', body: 'x' })).status, 403)
  assert.equal((await out.post(`/opportunities/${o}/delete`)).status, 403)
  assert.equal((await guest.get(`/opportunities/${o}`)).status, 200)
  assert.equal((await ana.post(`/opportunities/new`, { kind: 'job', title: 'Bad', org: 'x', body: 'x', apply_url: 'javascript:alert(1)' })).status, 400)
  await ana.post('/posts', { body: 'mine', audience: 'members', kind: 'update' })
  assert.equal((await out.post(`/posts/${lastId('posts')}/delete`)).status, 404)
  assert.equal((await out.post('/posts', { body: 'Fake', audience: 'members', kind: 'announcement' })).status, 400)
})

test('moderation: report, hide, restore, suspend', async () => {
  const mod = await join_('Mod Erator'), bad = await join_('Bad Actor')
  assert.equal((await mod.get('/mod')).status, 404)
  assert.equal((await mod.post('/mod/act', { kind: 'post', id: '1', act: 'hide' })).status, 404)
  setRole(mod, 'moderator')
  await bad.post('/posts', { body: 'Send money for a visa', audience: 'members', kind: 'update' })
  const id = lastId('posts')
  await out.post('/report', { kind: 'post', id: String(id), reason: 'scam' })
  assert.ok((await mod.get('/mod')).body.includes('Send money for a visa'))
  await mod.post('/mod/act', { kind: 'post', id: String(id), act: 'hide' })
  assert.equal((await out.get(`/posts/${id}`)).status, 404)
  await mod.post(`/mod/restore/${db.one("SELECT max(id) AS id FROM audit_log WHERE action='Hid a post'")!.id}`)
  assert.equal((await out.get(`/posts/${id}`)).status, 200)
  assert.equal((await mod.post(`/mod/members/${out.id}`, { act: 'promote' })).status, 403)
  await mod.post(`/mod/members/${bad.id}`, { act: 'suspend' })
  assert.equal((await out.get(`/posts/${id}`)).status, 404)
  assert.equal((await bad.get('/people')).status, 303, 'suspended people are logged out')
  bad.id = 0
  assert.ok((await bad.post('/login', { contact: bad.contact, password: PASSWORD })).body.includes('suspended'))
})
