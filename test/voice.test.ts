import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { setTimeout as sleep } from 'node:timers/promises'
import { test } from 'node:test'
import { Browser, db, join_, lastId, PASSWORD, setRole } from './helpers.ts'
import { sweepVoices } from '../src/lib/voice.ts'

const bytes = new Uint8Array(5000).map((_, i) => i % 251); bytes.set([0x1a, 0x45, 0xdf, 0xa3])
const note = (data: Uint8Array = bytes) => new File([data as any], 'voice', { type: 'audio/webm' })
const voiceOf = (id: number) => db.one('SELECT voice_id FROM messages WHERE id=?', id)!.voice_id as string
const onDisk = (id: string) => existsSync(`${process.env.DATA_DIR}/media/${id}.webm`)

test('a voice note is heard only in its chat, in pieces if asked, and is erased when deleted', async () => {
  const a = await join_('Voice Sender'), b = await join_('Voice Getter'), out = await join_('Voice Outsider'), mod = await join_('Voice Mod')
  setRole(mod, 'moderator')
  const chat = (await a.get(`/people/${b.id}/message`)).location!
  const sent = await a.post(chat, { client_id: 'v1', seconds: '7.4', voice: note() }, { 'x-fetch': '1' })
  assert.equal(sent.status, 200)
  await a.post(chat, { client_id: 'v1', seconds: '7.4', voice: note() }, { 'x-fetch': '1' })
  assert.equal(db.count('SELECT count(*) FROM voices'), 1, 'a retry does not send it twice')
  const id = lastId('messages'), url = `/voice/${voiceOf(id)}`
  assert.ok(sent.body.includes(url) && sent.body.includes('0:07 · 5 KB') && sent.body.includes('preload="none"'))
  assert.ok((await b.get('/messages')).body.includes('Voice note'))
  const see = async (who: Browser) => (await who.get(url)).status
  assert.deepEqual([await see(a), await see(b), await see(out), await see(mod), await see(new Browser())], [200, 200, 404, 404, 404])

  const part = async (range: string) => { const r = await b.request(url, { headers: { range } }); return [r.status, r.headers.get('content-range'), (await r.arrayBuffer()).byteLength] }
  assert.deepEqual(await part('bytes=0-1'), [206, 'bytes 0-1/5000', 2])
  assert.deepEqual(await part('bytes=4000-'), [206, 'bytes 4000-4999/5000', 1000])
  assert.deepEqual(await part('bytes=-10'), [206, 'bytes 4990-4999/5000', 10])
  assert.deepEqual(await part('bytes=9000-'), [416, 'bytes */5000', 0])

  await b.post('/report', { kind: 'message', id: String(id), reason: 'harm' })
  assert.equal(await see(mod), 200)
  const queue = (await mod.get('/mod')).body
  assert.ok(queue.includes(url) && !queue.includes('Edited since'))
  const file = voiceOf(id)
  assert.ok(onDisk(file))
  await a.post(`/messages/delete/${id}`); await sleep(30)
  assert.deepEqual([await see(b), await see(mod), onDisk(file)], [404, 200, true], 'kept for moderators until reviewed')
  assert.ok((await mod.get('/mod')).body.includes(url))
  await mod.post('/mod/act', { kind: 'message', id: String(id), act: 'dismiss' }); await sleep(30)
  assert.deepEqual([await see(mod), onDisk(file)], [404, false], 'then erased')
})

test('only real recordings are accepted, and none are left behind', async () => {
  const a = await join_('Voice Two'), b = await join_('Voice Three')
  const chat = (await a.get(`/people/${b.id}/message`)).location!
  const page = new TextEncoder().encode('<html><script>alert(1)</script>'.repeat(20))
  assert.equal((await a.post(chat, { voice: note(page) })).status, 400)
  const huge = new Uint8Array(3 * 1024 * 1024 + 1); huge.set(bytes)
  assert.equal((await a.post(chat, { voice: note(huge) })).status, 400)
  await a.post(chat, { seconds: '99999', voice: note() })
  const id = voiceOf(lastId('messages'))
  assert.equal(db.one('SELECT seconds FROM voices WHERE id=?', id)!.seconds, 120)
  sweepVoices(0)
  assert.ok(onDisk(id), 'a note in use is kept')
  db.run('DELETE FROM messages'); sweepVoices(0); await sleep(30)
  assert.ok(!onDisk(id))
  await a.post(chat, { seconds: '3', voice: note() })
  const last = voiceOf(lastId('messages'))
  await a.post('/settings/data/delete', { pass: PASSWORD }); await sleep(30)
  assert.ok(!onDisk(last), 'deleting the account erases its recordings')
})

test('the scripts phones download have no syntax errors', () => {
  for (const f of ['app.js', 'sw.js']) execFileSync(process.execPath, ['--check', new URL(`../public/${f}`, import.meta.url).pathname], { stdio: 'pipe' })
})
