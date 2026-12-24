import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Browser, db, join_, lastId, PASSWORD, setRole } from './helpers.ts'

const org = await join_('Orga Niser'), donor = await join_('Dona Tor'), mod = await join_('Mod Erator'), other = await join_('Other One')
setRole(mod, 'moderator')
const project = { title: 'Roof for the school', place: 'Voinjama', county: 'Lofa', body: 'We will buy zinc and wood. '.repeat(6), goal: '1,000', currency: 'USD', account_name: 'School', orange: '0777000111' }
const seen = async (id: number) => (await mod.get('/mod/projects')).body.split(`/mod/projects/${id}"`)[1]!.match(/name="seen" value="([^"]+)"/)![1]!

test('a donation from review to receipt', async () => {
  await org.post('/fundraisers/new', project)
  const f = lastId('fundraisers')
  assert.equal(db.one('SELECT goal_cents FROM fundraisers WHERE id=?', f)!.goal_cents, 100000)
  assert.equal((await donor.get(`/fundraisers/${f}`)).status, 404, 'not public before review')
  assert.equal((await new Browser().get(`/fundraisers/${f}`)).status, 404)
  assert.equal((await org.post(`/mod/projects/${f}`, { act: 'approve', seen: 'x' })).status, 404)

  const stale = await seen(f)
  await org.post(`/fundraisers/${f}/edit`, { ...project, orange: '0777999999' })
  assert.equal((await mod.post(`/mod/projects/${f}`, { act: 'approve', seen: stale })).status, 409, 'cannot approve details they did not see')
  await mod.post(`/mod/projects/${f}`, { act: 'approve', seen: await seen(f) })
  const page = await donor.get(`/fundraisers/${f}`)
  assert.equal(page.status, 200)
  assert.ok(!page.body.includes('0777999999'), 'payment number only after pledging')

  for (const amount of ['0', '-5', 'abc', '1e9', '0.5', '5.555']) assert.equal((await donor.post(`/fundraisers/${f}/give`, { amount })).status, 400, amount)
  assert.equal((await org.post(`/fundraisers/${f}/give`, { amount: '50' })).status, 400, 'no donating to yourself')
  const url = (await donor.post(`/fundraisers/${f}/give`, { amount: '50.25', anonymous: '1' })).location!
  assert.ok((await donor.get(url)).body.includes('0777999999'))
  assert.equal((await other.get(url)).status, 404)
  const raised = async () => (await other.get(`/fundraisers/${f}`)).body.match(/class="money">([^<]+)</)![1]
  assert.equal(await raised(), 'US$0')
  assert.equal((await donor.post(url + '/received')).status, 404, 'donors cannot confirm their own gift')
  await org.post(url + '/received')
  assert.equal(await raised(), 'US$0', 'not counted until the donor says it was sent')
  await donor.post(url + '/sent')
  assert.equal(await raised(), 'US$0', 'sent is not received')
  await org.post(url + '/received'); await org.post(url + '/received')
  assert.equal(await raised(), 'US$50.25')
  const pub = (await other.get(`/fundraisers/${f}`)).body
  assert.ok(pub.includes('Anonymous') && !pub.includes('Dona Tor'))
  assert.ok((await org.get(`/fundraisers/${f}/donations`)).body.includes('Dona Tor'))

  await org.post(`/fundraisers/${f}/edit`, { ...project, orange: '0888111222' })
  assert.equal((await other.get(`/fundraisers/${f}`)).status, 404, 'changing payment details sends it back to review')
  assert.equal((await org.post(`/fundraisers/${f}/edit`, { ...project, currency: 'LRD' })).status, 400)

  await org.post('/settings/data/delete', { pass: PASSWORD })
  assert.equal(db.count('SELECT count(*) FROM users WHERE id=?', org.id), 0)
  const kept = db.one('SELECT * FROM fundraisers WHERE id=?', f)!
  assert.deepEqual([kept.owner_id, kept.status, kept.orange], [null, 'closed', ''])
  assert.equal((await donor.get(url)).status, 200, 'the donor keeps their record')
  assert.equal((await donor.get(`/fundraisers/${f}`)).status, 200)
})

test('moderators cannot approve their own project', async () => {
  await mod.post('/fundraisers/new', project)
  const f = lastId('fundraisers'), { fingerprint } = await import('../src/routes/fundraisers.ts')
  assert.equal((await mod.post(`/mod/projects/${f}`, { act: 'approve', seen: fingerprint(db.one('SELECT * FROM fundraisers WHERE id=?', f)!) })).status, 403)
})
