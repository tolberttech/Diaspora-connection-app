import assert from 'node:assert/strict'
import { gzipSync } from 'node:zlib'
import { test } from 'node:test'
import { Browser, app, db, join_, lastId, PASSWORD } from './helpers.ts'
import { parseContact } from '../src/lib/auth.ts'
import { isoDay, isoTime, zonedToUtc } from '../src/lib/format.ts'
import { safePath } from '../src/lib/http.ts'

const a = await join_('Ama Doe')

test('forms need a valid token and the right origin', async () => {
  const send = (body: Record<string, string>, headers = {}) => a.request('/posts', { method: 'POST', body: new URLSearchParams(body), headers })
  const post = { body: 'x', audience: 'members', kind: 'update' }
  assert.equal((await send(post)).status, 403)
  assert.equal((await send({ ...post, _csrf: await new Browser().token() })).status, 403)
  assert.equal((await send({ ...post, _csrf: await a.token() }, { origin: 'https://evil.example' })).status, 403)
  assert.equal(db.count('SELECT count(*) FROM posts'), 0)
})

test('pressing Post twice posts once, but a changed text posts again', async () => {
  const form = { body: 'only once', audience: 'members', kind: 'update', _once: 'abc' }
  const [one, two] = [await a.post('/posts', form), await a.post('/posts', form)]
  assert.equal(one.location, two.location)
  assert.equal(db.count("SELECT count(*) FROM posts WHERE body='only once'"), 1)
  await a.post('/posts', { ...form, body: 'edited' })
  assert.equal(db.count('SELECT count(*) FROM posts'), 2)
  assert.equal((await a.post('/posts', { ...form, body: '' })).status, 400)
  assert.equal((await a.post('/posts', { ...form, body: '' })).status, 400, 'a failed try can be repeated')
})

test('login, wrong passwords, recovery and other devices', async () => {
  const u = await join_('Kou Gaye', { contact: '0770 123 456' })
  const b = new Browser()
  assert.equal((await b.post('/login', { contact: '+231770123456', password: 'nope' })).status, 400)
  const ok = await b.post('/login', { contact: '+231 77 012 3456', password: PASSWORD, next: '//evil.example/x' })
  assert.equal(ok.location, '/')
  assert.match(ok.res.headers.getSetCookie().join(), /sid=[^;]+;.*HttpOnly.*SameSite=Lax/)
  const c = new Browser()
  assert.equal((await c.post('/recover', { contact: '0770123456', code: 'AAAA-BBBB-CCCC-DDDD', password: 'brand new pass' })).status, 400)
  const r = await c.post('/recover', { contact: '0770123456', code: u.code.toLowerCase(), password: 'brand new pass' })
  assert.ok(r.body.includes('id="code"') && !r.body.includes(u.code), 'a new code replaces the used one')
  assert.equal((await b.get('/people')).status, 303, 'a reset logs out other devices')
  assert.equal((await new Browser().post('/recover', { contact: '0770123456', code: u.code, password: 'another pass here' })).status, 400)
  const d = new Browser()
  let last = 0
  for (let i = 0; i < 10; i++) last = (await d.post('/login', { contact: '0770123456', password: 'guess' + i })).status
  assert.equal(last, 429)
  assert.equal(db.count("SELECT count(*) FROM users WHERE password_hash LIKE '%brand%'"), 0)
})

test('joining is checked', async () => {
  const b = new Browser(), good = { name: 'Test Name', contact: 'test@example.com', password: PASSWORD, country: 'Liberia', agree: '1' }
  for (const bad of [{ name: '' }, { contact: '12' }, { password: 'short' }, { password: 'password1' }, { country: 'Narnia' }, { agree: '' }, { contact: a.contact }]) assert.equal((await b.post('/register', { ...good, ...bad })).status, 400, JSON.stringify(bad))
})

test('text is escaped and only web links become links', async () => {
  await a.post('/posts', { body: '<script>alert(1)</script> https://example.com/a"onx=1 javascript:alert(2)', audience: 'members', kind: 'update' })
  const { body } = await a.get(`/posts/${lastId('posts')}`)
  assert.ok(!body.includes('<script>alert') && body.includes('href="https://example.com/a"') && !body.includes('href="javascript'))
})

test('search copes with odd input and finds word beginnings', async () => {
  for (const q of ['"', '*', 'a" OR 1', "'; DROP TABLE users", '()', '%', 'NEAR(']) for (const p of ['/search', '/people', '/opportunities', '/businesses', '/groups', '/fundraisers', '/mentors']) assert.equal((await a.get(`${p}?q=${encodeURIComponent(q)}`)).status, 200, p + q)
  assert.ok((await a.get('/search?q=edit')).body.includes('edited'))
  for (const p of ['/events?month=9999-99', '/people?from=-5', '/people?from=x', '/?before=x', '/people/0']) assert.ok((await a.get(p)).status < 500, p)
})

test('event times are right across time zones and clock changes', async () => {
  assert.equal(new Date(zonedToUtc('2027-07-26', '16:00', 'America/New_York')).toISOString(), '2027-07-26T20:00:00.000Z')
  assert.equal(new Date(zonedToUtc('2027-01-15', '16:00', 'America/New_York')).toISOString(), '2027-01-15T21:00:00.000Z')
  for (const tz of ['America/Chicago', 'Europe/London', 'Australia/Sydney', 'Africa/Monrovia']) for (const d of ['2027-03-14', '2027-03-28', '2027-10-31', '2027-11-07']) { const t = zonedToUtc(d, '12:30', tz); assert.equal(`${isoDay(t, tz)} ${isoTime(t, tz)}`, `${d} 12:30`) }
  assert.ok(Number.isNaN(zonedToUtc('2027-02-30', '10:00', 'UTC')))
  await a.post('/events/new', { title: 'Picnic; food, fun', body: 'x', place: 'Park', date: '2027-07-26', time: '16:00', hours: '2', timezone: 'America/New_York' })
  const ics = (await new Browser().get(`/events/${lastId('events')}/calendar.ics`)).body
  assert.ok(ics.includes('DTSTART:20270726T200000Z') && ics.includes('SUMMARY:Picnic\\; food\\, fun'))
})

test('mentoring opens a conversation even for people who limit messages', async () => {
  const m = await join_('Men Tor'), s = await join_('Stu Dent')
  await m.post('/settings/profile', { name: 'Men Tor', country: 'Liberia', timezone: 'Africa/Monrovia', is_mentor: '1', mentor_topics: 'Nursing' })
  await m.post('/settings/privacy', { location_vis: 'members', contact_vis: 'family', dm_policy: 'connections', discoverable: '1' })
  assert.ok((await s.get('/mentors?q=nursing')).body.includes('Men Tor'))
  await s.post(`/mentors/${m.id}/ask`, { message: 'Please help me choose a nursing school.' })
  const id = lastId('mentorships')
  assert.equal((await s.post(`/mentorships/${id}/accept`)).status, 409)
  assert.equal((await s.get(`/people/${m.id}/message`)).status, 403)
  await m.post(`/mentorships/${id}/accept`)
  assert.equal((await s.get(`/people/${m.id}/message`)).status, 303)
})

test('data export leaves out secrets', async () => {
  const { body } = await a.get('/settings/data/export')
  assert.ok(JSON.parse(body).posts.length && !body.includes('scrypt$') && !body.includes('recovery_hash'))
})

test('small helpers', () => {
  assert.deepEqual(parseContact('0770-123-456'), { phone: '+231770123456' })
  assert.deepEqual(parseContact('+1 (612) 555-0100'), { phone: '+16125550100' })
  assert.deepEqual(parseContact('A@B.com'), { email: 'a@b.com' })
  assert.equal(parseContact('6125550100'), null, 'no country code, so ask rather than guess')
  for (const p of ['//evil.com', '/\\evil.com', 'https://evil.com', 'javascript:alert(1)', '/\t/evil.com']) assert.equal(safePath(p), '/')
  assert.equal(safePath('/events/3?x=1'), '/events/3?x=1')
})

test('a first visit stays small', async () => {
  const get = async (p: string) => gzipSync(Buffer.from(await (await app.request('http://localhost' + p)).arrayBuffer())).length
  const html = (await a.get('/')).body
  const size = gzipSync(html).length + (await get('/s/app.css')) + (await get('/s/app.js')) + (await get('/s/icons.svg'))
  assert.ok(size < 20_000, `home page and all its files: ${size} bytes`)
  assert.ok(!/<style|style="|<script(?! src)| on\w+="/.test(html), 'nothing the security policy would refuse')
})

test('forms open showing what was saved', async () => {
  const u = await join_('Saved Settings')
  const ticked = async (path: string, name: string) => new RegExp(`name="${name}" value="1" checked`).test((await u.get(path)).body)
  assert.equal(await ticked('/settings/privacy', 'discoverable'), true)
  assert.equal(await ticked('/settings/privacy', 'data_saver'), false)
  await u.post('/settings/profile', { name: 'Saved Settings', country: 'Liberia', timezone: 'Africa/Monrovia', is_mentor: '1', mentor_topics: 'Farming' })
  assert.equal(await ticked('/settings/profile', 'is_mentor'), true)
  await u.post('/opportunities/new', { kind: 'job', title: 'Writer', org: 'Paper', body: 'Write', remote: '1' })
  assert.equal(await ticked(`/opportunities/${lastId('opportunities')}/edit`, 'remote'), true)
})
