import assert from 'node:assert/strict'
import { createServer } from 'node:net'
import { test } from 'node:test'
import { Browser, db, join_, PASSWORD } from './helpers.ts'
import { useTransport, type Mail } from '../src/lib/mail.ts'

const sent: Mail[] = []
useTransport(async (m) => { sent.push(m) })
const lastCode = (to: string) => sent.filter((m) => m.to === to).at(-1)?.text.match(/code is (\d{6})/)?.[1]
const wrong = (code: string) => (code === '111111' ? '222222' : '111111')
const row = (b: Browser) => db.one('SELECT * FROM users WHERE id=?', b.id)!
const NEW = 'quiet lagoon morning'

test('joining by email sends a code, and only the right one confirms it', async () => {
  const u = await join_('Ma Hawa', { contact: 'hawa@example.com' })
  const code = lastCode('hawa@example.com')!
  assert.equal(row(u).email_verified, 0)
  assert.ok(!JSON.stringify(db.all('SELECT * FROM email_codes')).includes(code), 'only a hash is stored')
  assert.equal((await u.post('/settings/email/confirm', { code: wrong(code) })).status, 400)
  assert.equal((await u.post('/settings/email/confirm', { code: ` ${code.slice(0, 3)} ${code.slice(3)}`, new: '1' })).location, '/settings/profile?new=1')
  assert.equal(row(u).email_verified, 1)
  assert.equal((await u.post('/settings/email/confirm', { code })).status, 400, 'works once')
})

test('five wrong tries, or time, ends a code', async () => {
  const u = await join_('Try Many', { contact: 'try@example.com' })
  let code = lastCode('try@example.com')!
  for (let i = 0; i < 5; i++) await u.post('/settings/email/confirm', { code: wrong(code) })
  assert.equal((await u.post('/settings/email/confirm', { code })).status, 400)
  await u.post('/settings/email/send')
  code = lastCode('try@example.com')!
  db.run('UPDATE email_codes SET expires_at=1 WHERE user_id=?', u.id)
  assert.equal((await u.post('/settings/email/confirm', { code })).status, 400)
  let last = 0
  for (let i = 0; i < 6; i++) last = (await u.post('/settings/email/send')).status
  assert.equal(last, 429)
})

test('a confirmed email resets the password and logs out other devices', async () => {
  const u = await join_('Forget Ful', { contact: 'forget@example.com' })
  await u.post('/settings/email/confirm', { code: lastCode('forget@example.com')! })
  const b = new Browser()
  await b.post('/recover/email', { email: 'Forget@Example.com' })
  const code = lastCode('forget@example.com')!
  const go = (x: Record<string, string>) => b.post('/recover/email/code', { email: 'forget@example.com', code, password: NEW, ...x })
  assert.equal((await go({ code: wrong(code) })).status, 400)
  assert.equal((await go({ password: 'short' })).status, 400)
  assert.equal((await go({})).status, 303)
  assert.equal((await b.get('/people')).status, 200)
  assert.equal((await u.get('/people')).status, 303)
  assert.match(sent.at(-1)!.subject, /password was changed/)
  const d = new Browser()
  assert.equal((await d.post('/login', { contact: 'forget@example.com', password: PASSWORD })).status, 400)
  assert.equal((await d.post('/recover/email/code', { email: 'forget@example.com', code, password: NEW })).status, 400, 'works once')
  assert.equal((await d.post('/login', { contact: 'forget@example.com', password: NEW })).status, 303)
})

test('reset reveals nothing and never uses an unconfirmed address', async () => {
  const u = await join_('Typing Mistake', { contact: 'typo@example.com' })
  const n = sent.length, b = new Browser()
  const strip = (s: string, email: string) => s.replaceAll(email, 'X').replace(/value="[\w-]{10,}"/g, '')
  const unproved = await b.post('/recover/email', { email: 'typo@example.com' }), nobody = await b.post('/recover/email', { email: 'nobody@example.com' })
  assert.equal(sent.length, n)
  assert.equal(strip(unproved.body, 'typo@example.com'), strip(nobody.body, 'nobody@example.com'))
  // A sign-up code must not work as a reset code.
  assert.equal((await b.post('/recover/email/code', { email: 'typo@example.com', code: lastCode('typo@example.com')!, password: NEW })).status, 400)
  assert.equal((await u.get('/people')).status, 200)
})

test('phone members can add an email; changing one needs the password and a code', async () => {
  const u = await join_('Phone Only', { contact: '0770555666' }), other = await join_('Has Mail', { contact: 'taken@example.com' })
  assert.equal((await u.post('/settings/email/change', { email: 'mine@example.com', pass: 'not it at all' })).status, 400)
  assert.equal(lastCode('mine@example.com'), undefined)
  assert.equal((await u.post('/settings/email/change', { email: 'taken@example.com', pass: PASSWORD })).status, 400)
  await u.post('/settings/email/change', { email: 'mine@example.com', pass: PASSWORD })
  assert.equal(row(u).email, null, 'not attached until confirmed')
  await u.post('/settings/email/confirm', { code: lastCode('mine@example.com')! })
  assert.deepEqual([row(u).email, row(u).email_verified, row(u).phone], ['mine@example.com', 1, '+231770555666'])

  await u.post('/settings/email/change', { email: 'second@example.com', pass: PASSWORD })
  assert.equal(row(u).email, 'mine@example.com')
  // Someone else takes the address before the code is entered.
  db.run("UPDATE users SET email='second@example.com' WHERE id=?", other.id)
  assert.equal((await u.post('/settings/email/confirm', { code: lastCode('second@example.com')! })).status, 400)
  await u.post('/settings/email/change', { email: 'third@example.com', pass: PASSWORD })
  await u.post('/settings/email/confirm', { code: lastCode('third@example.com')! })
  assert.equal(row(u).email, 'third@example.com')
  assert.equal(sent.at(-1)!.to, 'mine@example.com', 'the old address is warned')
})

test('without an email provider the email screens are gone and joining still works', async () => {
  useTransport(null)
  try {
    const u = await join_('No Mail', { contact: 'nomail@example.com' })
    assert.equal((await u.get('/settings/email')).status, 404)
    assert.ok(!(await new Browser().get('/recover')).body.includes('/recover/email'))
  } finally { useTransport(async (m) => { sent.push(m) }) }
})

test('real SMTP delivery', async () => {
  const lines: string[] = []
  const server = createServer((s) => {
    let data = false, buffer = ''
    s.write('220 test\r\n')
    s.on('data', (d) => {
      buffer += d
      for (let i; (i = buffer.indexOf('\r\n')) >= 0;) {
        const l = buffer.slice(0, i); buffer = buffer.slice(i + 2); lines.push(l)
        if (data) { if (l === '.') { data = false; s.write('250 ok\r\n') } }
        else if (l === 'DATA') { data = true; s.write('354 go\r\n') }
        else if (l === 'QUIT') s.end('221 bye\r\n')
        else s.write('250 ok\r\n')
      }
    })
  })
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok))
  const { createTransport } = await import('nodemailer')
  const t = createTransport(`smtp://127.0.0.1:${(server.address() as any).port}`, { from: 'Test <a@example.com>' })
  await t.sendMail({ to: 'b@example.com', subject: 'Hello', text: 'Your code is 123456' })
  t.close(); server.close()
  assert.ok(lines.includes('RCPT TO:<b@example.com>') && lines.includes('From: Test <a@example.com>') && lines.includes('Your code is 123456'))
})
