import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import sharp from 'sharp'
import { Browser, connect, db, join_, lastId, PASSWORD, setRole } from './helpers.ts'
import { celebrated, remindBirthdays, upcomingBirthdays } from '../src/lib/birthdays.ts'
import { DAY, isoDay } from '../src/lib/format.ts'

const jpg = async (c = '#a43') => new File([new Uint8Array(await sharp({ create: { width: 300, height: 200, channels: 3, background: c } }).jpeg().toBuffer())], 'a.jpg', { type: 'image/jpeg' })
const profile = (name: string, more = {}) => ({ name, country: 'Liberia', timezone: 'Africa/Monrovia', ...more })
const told = (b: { id: number }) => db.all("SELECT text FROM notifications WHERE user_id=? AND text LIKE 'Today is%'", b.id).map((r) => r.text)

test('birthdays: optional, day and month only, and private by default', async () => {
  const a = await join_('Musu Birth'), fam = await join_('Fam Ily'), friend = await join_('Fri End'), out = await join_('Stran Ger')
  await connect(a, fam, 'family'); await connect(a, friend, 'friend')
  assert.equal((await a.post('/settings/profile', profile('Musu Birth', { birth_day: '31', birth_month: '02' }))).status, 400)
  assert.equal((await a.post('/settings/profile', profile('Musu Birth', { birth_day: '31' }))).status, 400)
  const [, mm, dd] = isoDay(Date.now(), 'Africa/Monrovia').split('-') as [string, string, string]
  assert.equal((await a.post('/settings/profile', profile('Musu Birth', { birth_day: String(Number(dd)), birth_month: mm, birthday_vis: 'family' }))).status, 303)
  assert.ok((await a.get('/settings/profile')).body.includes(`<option value="${mm}" selected>`))
  const sees = async (b: Browser) => [(await b.get(`/people/${a.id}`)).body.includes('<dt>Birthday</dt>'), (await b.get('/')).body.includes('Musu Birth’s birthday')]
  assert.deepEqual([await sees(fam), await sees(friend), await sees(out)], [[true, true], [false, false], [false, false]])
  await a.post('/settings/profile', profile('Musu Birth', { birth_day: String(Number(dd)), birth_month: mm, birthday_vis: 'connections' }))
  assert.deepEqual([await sees(friend), await sees(out)], [[true, true], [false, false]])
  await a.post(`/people/${fam.id}/block`)
  assert.equal(upcomingBirthdays(fam.id, 'Africa/Monrovia').length, 0)
  await a.post('/settings/profile', profile('Musu Birth'))
  assert.equal(db.one('SELECT birthday FROM users WHERE id=?', a.id)!.birthday, '', 'can be taken back')
})

test('family is reminded once, in the daytime where they live', async () => {
  const a = await join_('Leap Child'), near = await join_('Near By'), far = await join_('Far Away'), friend = await join_('Just Friend')
  await connect(a, near, 'family'); await connect(a, far, 'family'); await connect(a, friend, 'friend')
  db.run("UPDATE users SET birthday='02-29' WHERE id=?", a.id); db.run("UPDATE users SET timezone='America/Los_Angeles' WHERE id=?", far.id)
  assert.deepEqual([celebrated('2027-02-28'), celebrated('2028-02-28'), celebrated('2028-02-29')], [['02-28', '02-29'], ['02-28'], ['02-29']])
  remindBirthdays(Date.parse('2027-02-28T03:00Z'))
  assert.equal(told(near).length, 0, 'not at night')
  remindBirthdays(Date.parse('2027-02-28T09:00Z')); remindBirthdays(Date.parse('2027-02-28T10:00Z'))
  assert.deepEqual([told(near), told(far)], [["Today is Leap Child's birthday"], []])
  remindBirthdays(Date.parse('2027-02-28T18:00Z'))
  assert.deepEqual([told(near).length, told(far).length, told(friend).length, told(a).length], [1, 1, 0, 0])
  remindBirthdays(Date.parse('2027-02-28T18:00Z') + 5 * DAY)
  assert.equal(told(near).length, 1)
})

const memorial = { name: 'Old Ma Kebbeh', relation: 'Granddaughter', body: 'She raised nine children in Zorzor.', born: '1938', died: '2 December 2026', county: 'Lofa', timezone: 'Africa/Monrovia', audience: 'members', family: '1' }

test('memorials: who sees them, condolences, and who can remove what', async () => {
  const a = await join_('Mem Owner'), fam = await join_('Mem Family'), b = await join_('Mem Friend'), blocked = await join_('Mem Blocked'), guest = new Browser()
  await connect(a, fam, 'family'); await a.post(`/people/${blocked.id}/block`)
  assert.equal((await a.post('/memorials/new', { ...memorial, family: '' })).status, 400)
  assert.equal((await a.post('/memorials/new', { ...memorial, date: '2027-01-09' })).status, 400, 'a date needs a time')
  assert.equal((await a.post('/memorials/new', { ...memorial, timezone: '', date: '2027-01-09', time: '10:00' })).status, 400, 'a time needs a time zone')
  const made = await a.post('/memorials/new', { ...memorial, date: '2027-01-09', time: '10:00', place: 'Zorzor', online_url: 'zoom.us/j/1', photo: await jpg() })
  assert.equal(made.status, 303)
  const path = made.location!, id = lastId('memorials'), pic = `/media/${db.one('SELECT photo_id FROM memorials WHERE id=?', id)!.photo_id}`
  assert.deepEqual([(await b.get(path)).status, (await guest.get(path)).status, (await blocked.get(path)).status, (await guest.get(pic)).status], [200, 404, 404, 404])
  assert.equal(db.one('SELECT service_at FROM memorials WHERE id=?', id)!.service_at, Date.parse('2027-01-09T10:00Z'))
  assert.ok(!(await guest.get('/memorials')).body.includes('Kebbeh') && (await b.get('/search?q=kebbeh')).body.includes(path))
  assert.ok((await fam.get('/notifications')).body.includes('shared a memorial for Old Ma Kebbeh'))
  assert.ok((await b.get('/')).body.includes('In memory of Old Ma Kebbeh'))

  assert.equal((await b.post(`/memorials/${id}/edit`, memorial)).status, 403)
  await a.post(`/memorials/${id}/edit`, { ...memorial, audience: 'everyone', online_url: 'zoom.us/j/1' })
  const seen = (await guest.get(path)).body
  assert.ok(seen.includes('Granddaughter') && !seen.includes('zoom.us'))
  assert.equal((await guest.get(pic)).status, 200)
  await a.post(`/memorials/${id}/edit`, memorial)
  assert.equal((await guest.get(pic)).status, 404, 'going back to members only covers the photo')

  assert.equal((await b.post(`/memorials/${id}/condolences`, { body: '' })).status, 400)
  await b.post(`/memorials/${id}/condolences`, { body: 'Never mind ya. <b>Peace</b>' })
  const k = lastId('condolences')
  assert.ok((await a.get(path)).body.includes('&lt;b&gt;Peace'))
  assert.ok((await a.get('/notifications')).body.includes('Mem Friend sent condolences'))
  assert.equal((await blocked.post(`/memorials/${id}/condolences`, { body: 'x' })).status, 404)
  assert.equal((await fam.post(`/condolences/${k}/delete`)).status, 404)
  assert.equal((await fam.post('/report', { kind: 'condolence', id: String(k), reason: 'harm' })).status, 303)
  assert.equal((await a.post(`/condolences/${k}/delete`)).status, 303)
  assert.equal((await b.post(`/memorials/${id}/delete`)).status, 403)
  await a.post('/settings/data/delete', { pass: PASSWORD })
  assert.equal((await b.get(path)).status, 404)
  assert.ok(!(await b.get('/search?q=kebbeh')).body.includes(path))
})

test('reported photos outlive deletion, a swap and a closed account, but only for moderators and only until reviewed', async () => {
  const bad = await join_('Bad Actor'), b = await join_('Wit Ness'), mod = await join_('Judge One')
  setRole(mod, 'moderator')
  const file = (id: string) => existsSync(`${process.env.DATA_DIR}/media/${id}-full.webp`)
  const see = async (who: Browser, id: string) => (await who.get(`/media/${id}`)).status
  const photoOf = (t: string, id: number) => db.one(`SELECT photo_id FROM ${t} WHERE id=?`, id)!.photo_id as string

  // Swapped on a public page, then reported again: the first photo stays on record.
  const m = Number((await bad.post('/memorials/new', { ...memorial, audience: 'everyone', photo: await jpg() })).location!.split('/').pop())
  const first = photoOf('memorials', m)
  await b.post('/report', { kind: 'memorial', id: String(m), reason: 'false' })
  await bad.post(`/memorials/${m}/edit`, { ...memorial, audience: 'everyone', photo: await jpg('#0a0') })
  await b.post('/report', { kind: 'memorial', id: String(m), reason: 'scam' }); await sleep(20)
  const second = photoOf('memorials', m)
  assert.deepEqual([await see(b, first), await see(new Browser(), first), await see(mod, first), await see(b, second)], [404, 404, 200, 200])
  assert.ok((await mod.get('/mod')).body.includes('The photo was changed or removed'))
  await mod.post('/mod/act', { kind: 'memorial', id: String(m), act: 'dismiss' }); await sleep(20)
  assert.deepEqual([file(first), file(second)], [false, true], 'the photo still in use is kept')

  await bad.post('/posts', { body: 'look', audience: 'members', kind: 'update', photo: await jpg() })
  const p = lastId('posts'), pic = photoOf('posts', p)
  await b.post('/report', { kind: 'post', id: String(p), reason: 'child' })
  await bad.post(`/posts/${p}/delete`); await sleep(20)
  assert.deepEqual([await see(b, pic), await see(mod, pic)], [404, 200])
  const queue = (await mod.get('/mod')).body
  assert.ok(queue.includes(pic) && queue.includes('Suspend them and erase it') && queue.includes('Puts a child at risk'))
  await bad.post('/settings/data/delete', { pass: PASSWORD }); await sleep(20)
  assert.deepEqual([await see(mod, pic), file(pic), file(second)], [200, true, false], 'only what was reported stays')
  assert.ok((await mod.get('/mod')).body.includes('They have deleted their account'))
  await mod.post('/mod/act', { kind: 'post', id: String(p), act: 'dismiss' }); await sleep(20)
  assert.deepEqual([file(pic), db.count("SELECT count(*) FROM reports WHERE kind='post' AND ref=?", p)], [false, 0])

  // A moderator can still act on someone who deleted the evidence.
  const worse = await join_('Worse Actor')
  await worse.post('/posts', { body: 'send me money', audience: 'members', kind: 'update' })
  const q = lastId('posts')
  await b.post('/report', { kind: 'post', id: String(q), reason: 'scam' })
  await worse.post(`/posts/${q}/delete`)
  assert.equal((await mod.post('/mod/act', { kind: 'post', id: String(q), act: 'suspend' })).status, 303)
  assert.equal(db.one('SELECT status FROM users WHERE id=?', worse.id)!.status, 'suspended')
})
