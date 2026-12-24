import { Hono } from 'hono'
import { deleteCookie } from 'hono/cookie'
import { config } from '../config.ts'
import { all, count, insert, one, run, tx, update } from '../db.ts'
import { checkNewPassword, currentSession, findByContact, hashPassword, hashRecovery, newRecoveryCode, parseContact, SESSION_COOKIE, startSession, verifyPassword } from '../lib/auth.ts'
import { issueCode, limitCodes, pendingCode, redeemCode } from '../lib/codes.ts'
import { mail, mailOn } from '../lib/mail.ts'
import { ago, HOUR, MIN, now, DAY, isDate } from '../lib/format.ts'
import { clearLimit, clientIp, cookieOptions, Form, go, isMod, limit, me, Oops, query, safePath, type C, type Env, type User } from '../lib/http.ts'
import { dropPhoto, savePhoto } from '../lib/media.ts'
import { MONTHS } from '../lib/birthdays.ts'
import { dropVoice } from '../lib/voice.ts'
import { COUNTIES, COUNTRIES, TIMEZONES, zoneFor } from '../lib/places.ts'
import { indexPerson, unindex, type SearchKind } from '../lib/search.ts'
import { page } from '../views/layout.ts'
import { action, area, avatar, button, countrySelect, countySelect, form, head, html, input, linkBtn, problems, radios, select, tick, upload } from '../views/ui.ts'

import { inviter, welcomeInvited } from './extras.ts'

export const authRoutes = new Hono<Env>()

const CONTACT_HINT = 'Liberian numbers can start with 0. For other countries, start with + and the country code.'
const contactField = (f: Form, hint: string = CONTACT_HINT) => input(f, 'contact', 'Phone number or email', { auto: 'username', max: 200, hint })

function registerPage(c: C, f: Form) {
  const invite = f.raw('invite') || query(c, 'invite'), as = f.raw('as') || query(c, 'as'), host = inviter(invite)
  return page(c, { title: 'Join', cls: 'narrow', status: f.ok ? 200 : 400 }, html`${head('Join ' + config.appName)}
${host ? html`<p class="notice">${host.name} invited you.</p>` : ''}${problems(f)}${form(c, '/register', html`${host ? html`<input type="hidden" name="invite" value="${invite}"><input type="hidden" name="as" value="${as}">` : ''}
${input(f, 'name', 'Your full name', { auto: 'name', max: 80, hint: 'Use the name family and friends know you by.' })}
${contactField(f)}
${input(f, 'password', 'Password', { type: 'password', auto: 'new-password', hint: 'At least 8 characters. Three or four unrelated words work well.' })}
${countrySelect(f, 'country', 'Where do you live now?')}
${countySelect(f, 'county', 'Which county are your people from?', { empty: 'Not sure or none' })}
${tick(f, 'agree', html`I'm 16 or older and I agree to the <a href="/rules">community rules</a> and <a href="/privacy">privacy notice</a>`)}
${button('Create account', 'wide')}`)}
<p class="center">Already a member? <a href="/login">Log in</a></p>`)
}

const guestsOnly = async (c: C, next: () => Promise<void>) => (c.get('user') ? c.redirect('/', 303) : next())
for (const p of ['/register', '/login', '/recover', '/recover/*']) authRoutes.use(p, guestsOnly)

authRoutes.get('/register', (c) => registerPage(c, new Form()))
authRoutes.post('/register', async (c) => {
  const f = c.get('form')
  // Mobile networks put many people behind one address, so limits per address are loose.
  limit(`join:${clientIp(c)}`, 100, HOUR, 'Too many accounts were created from this connection. Try again in an hour.')
  const name = f.text('name', { label: 'your full name', max: 80, min: 2 }).replace(/\s+/g, ' ')
  const contact = parseContact(f.raw('contact'))
  if (!contact) f.fail('contact', 'Enter a full email address, or a phone number with its country code.')
  const password = checkNewPassword(f)
  const country = f.pick('country', COUNTRIES, 'where you live')
  const county = f.pick('county', COUNTIES, 'a county', true)
  if (!f.checked('agree')) f.fail('agree', 'Agree to the rules to join.')
  if (contact && findByContact(f.raw('contact'))) f.fail('contact', 'There is already an account with this. Log in instead, or use your recovery code.')
  if (!f.ok) return registerPage(c, f)
  const code = newRecoveryCode()
  let id: number
  try {
    id = insert('users', {
      name, email: contact!.email ?? null, phone: contact!.phone ?? null, password_hash: await hashPassword(password),
      recovery_hash: hashRecovery(code), country, county, timezone: zoneFor(country), created_at: now(),
    })
  } catch (e: any) {
    if (!String(e?.code).startsWith('SQLITE_CONSTRAINT')) throw e
    f.fail('contact', 'There is already an account with this. Log in instead.')
    return registerPage(c, f)
  }
  indexPerson(id)
  welcomeInvited(id, name, f.raw('invite'), f.raw('as'))
  startSession(c, id)
  const prove = !!contact!.email && mailOn()
  if (prove) sendVerifyCode(id, contact!.email!)
  return codePage(c, code, `Welcome, ${name.split(' ')[0]}`, prove ? '/settings/email?new=1' : '/settings/profile?new=1')
})

function sendVerifyCode(userId: number, email: string) {
  const code = issueCode(userId, 'verify', email)
  mail(email, `${code} is your ${config.appName} code`, `Your code is ${code}\n\nEnter it in the app to confirm this email address. It works for 20 minutes.\n\nIf you didn't ask for this, ignore this email. Never share the code with anyone.`)
}
/** Tells the owner about a change that could mean someone else is in their account. */
function warn(u: User | undefined, what: string) {
  if (u?.email && u.email_verified) mail(u.email, what, `${what}.\n\nIf this was you, there's nothing to do. If it wasn't, reset your password now at ${config.publicUrl}/recover`)
}

function codePage(c: C, code: string, title: string, next: string) {
  c.header('Cache-Control', 'no-store')
  return page(c, { title: 'Your recovery code', cls: 'narrow', bare: true }, html`${head(title)}
<p>This is your recovery code. It gets you back in if you forget your password, even without email. Write it down or take a screenshot now. We can't show it again.</p>
<p class="code" id="code">${code}</p><p class="meta">Don't share it. No one from ${config.appName} will ever ask for it.</p>
${linkBtn(next, "I've saved it", 'wide')}`)
}

function loginPage(c: C, f: Form, message = '') {
  const next = safePath(f.raw('next') || query(c, 'next'))
  return page(c, { title: 'Log in', cls: 'narrow', status: message ? 400 : 200 }, html`${head('Log in')}
${message ? html`<p class="notice bad" role="alert">${message}</p>` : next !== '/' ? html`<p>Log in to continue.</p>` : ''}
${form(c, '/login', html`<input type="hidden" name="next" value="${next}">
${contactField(f, '')}${input(f, 'password', 'Password', { type: 'password', auto: 'current-password' })}
${button('Log in', 'wide')}`)}
<p class="center"><a href="/recover">Forgot your password?</a></p><p class="center">New here? <a href="/register">Join</a></p>`)
}
authRoutes.get('/login', (c) => loginPage(c, new Form()))
authRoutes.post('/login', async (c) => {
  const f = c.get('form'), contact = f.raw('contact')
  const parsed = parseContact(contact)
  const key = `login:${parsed?.email ?? parsed?.phone ?? 'unknown'}:${clientIp(c)}`
  const slow = 'Too many tries. Wait 15 minutes, or use your recovery code.'
  limit(key, 8, 15 * MIN, slow)
  limit(`login:${clientIp(c)}`, 300, 15 * MIN, slow)
  if (parsed) limit(`login:${parsed.email ?? parsed.phone}`, 100, HOUR, slow)
  const u = findByContact(contact)
  if (!(await verifyPassword(f.raw('password').slice(0, 200), u?.password_hash))) return loginPage(c, f, "That phone number or email and password don't match.")
  if (u!.status !== 'active') return loginPage(c, f, 'This account is suspended for breaking the community rules.')
  clearLimit(key)
  startSession(c, u!.id)
  return go(c, safePath(f.raw('next')))
})

function recoverPage(c: C, f: Form) {
  return page(c, { title: 'Reset your password', cls: 'narrow', status: f.ok ? 200 : 400 }, html`${head('Reset your password')}
${mailOn() ? html`<h2>Get a code by email</h2>${form(c, '/recover/email', html`${input(f, 'email', 'Email you confirmed', { type: 'email', auto: 'email', max: 200 })}${button('Email me a code', 'wide')}`)}<h2>Use your recovery code</h2>` : ''}
<p>This is the code you saved when you joined.</p>${problems(f)}
${form(c, '/recover', html`${contactField(f, '')}${input(f, 'code', 'Recovery code', { auto: 'off', max: 40, placeholder: 'ABCD-EFGH-JKMN-PQRS' })}
${input(f, 'password', 'New password', { type: 'password', auto: 'new-password', hint: 'At least 8 characters.' })}${button('Reset password', 'wide')}`)}`)
}
authRoutes.get('/recover', (c) => recoverPage(c, new Form()))
authRoutes.post('/recover', async (c) => {
  const f = c.get('form')
  const who = parseContact(f.raw('contact'))
  limit(`recover:${who?.email ?? who?.phone ?? clientIp(c)}`, 10, HOUR, 'Too many tries. Wait an hour, then try again.')
  const password = checkNewPassword(f)
  const u = findByContact(f.raw('contact'))
  if (f.ok && (!u || u.status !== 'active' || u.recovery_hash !== hashRecovery(f.raw('code')))) f.fail('code', "That code doesn't match this account.")
  if (!f.ok) return recoverPage(c, f)
  const code = newRecoveryCode()
  const password_hash = await hashPassword(password)
  tx(() => {
    update('users', u!.id, { password_hash, recovery_hash: hashRecovery(code) })
    run('DELETE FROM sessions WHERE user_id=?', u!.id)
    run('DELETE FROM email_codes WHERE user_id=?', u!.id)
  })
  warn(u, 'Your password was changed')
  startSession(c, u!.id)
  return codePage(c, code, 'Password changed', '/')
})

const codeField = (f: Form) => input(f, 'code', 'Six-digit code', { auto: 'one-time-code', mode: 'numeric', max: 10 })
function resetPage(c: C, f: Form) {
  c.header('Cache-Control', 'no-store')
  return page(c, { title: 'Enter your code', cls: 'narrow', status: f.ok ? 200 : 400 }, html`${head('Enter your code')}
<p>If <b>${f.raw('email')}</b> is confirmed on an account, a code is on its way. It can take a few minutes. Check your spam folder too.</p>${problems(f)}
${form(c, '/recover/email/code', html`<input type="hidden" name="email" value="${f.raw('email')}">${codeField(f)}
${input(f, 'password', 'New password', { type: 'password', auto: 'new-password', hint: 'At least 8 characters.' })}${button('Reset password', 'wide')}`)}
<p class="center">No code? <a href="/recover">Try again, or use your recovery code</a></p>`)
}
/** Only a confirmed address can reset a password. Otherwise a typing mistake at sign-up would hand the account to a stranger. */
const byProvedEmail = (email: string | undefined) => email ? one<User>("SELECT * FROM users WHERE email=? AND email_verified=1 AND status='active'", email) : undefined
authRoutes.post('/recover/email', (c) => {
  if (!mailOn()) throw new Oops(404, 'Email isn’t set up here. Use your recovery code.')
  const f = c.get('form'), email = parseContact(f.raw('email'))?.email
  if (!email) { f.fail('email', 'Enter your full email address.'); return recoverPage(c, f) }
  limit(`resetmail:${clientIp(c)}`, 100, HOUR)
  limitCodes(`reset:${email}`)
  // The page is the same either way, so it doesn't reveal who is a member.
  const u = byProvedEmail(email)
  if (u) {
    const code = issueCode(u.id, 'reset', email)
    mail(email, `${code} is your password reset code`, `Your code is ${code}\n\nEnter it in the app to choose a new password. It works for 20 minutes.\n\nIf you didn't ask for this, ignore this email. Your password hasn't changed. Never share the code with anyone.`)
  }
  return resetPage(c, new Form({ email }))
})
authRoutes.post('/recover/email/code', async (c) => {
  const f = c.get('form'), email = parseContact(f.raw('email'))?.email
  limit(`resettry:${clientIp(c)}`, 300, HOUR)
  const password = checkNewPassword(f)
  // Checked last, so a weak password doesn't use up a try.
  const u = f.ok ? byProvedEmail(email) : undefined
  if (f.ok && (!u || redeemCode(u.id, 'reset', f.raw('code')) !== email)) f.fail('code', 'That code is wrong or has expired. After five wrong tries you need a new one.')
  if (!f.ok) return resetPage(c, f)
  const password_hash = await hashPassword(password)
  tx(() => {
    update('users', u!.id, { password_hash })
    run('DELETE FROM sessions WHERE user_id=?', u!.id)
    run('DELETE FROM email_codes WHERE user_id=?', u!.id)
  })
  warn(u, 'Your password was changed')
  startSession(c, u!.id)
  return go(c, '/', 'Password changed. Other devices are logged out.')
})

function endSession(c: C) {
  deleteCookie(c, SESSION_COOKIE, { path: '/', secure: cookieOptions.secure })
  // Clears saved pages, so the next person on a shared phone can't go back to them.
  c.header('Clear-Site-Data', '"cache"')
}

// ---------------------------------------------------------------- signed in
export const accountRoutes = new Hono<Env>()

accountRoutes.post('/logout', (c) => {
  run('DELETE FROM sessions WHERE token_hash=?', currentSession(c))
  endSession(c)
  return go(c, '/login?out=1')
})

accountRoutes.get('/menu', (c) => {
  const u = me(c)
  const pendingMentees = count("SELECT count(*) FROM mentorships WHERE mentor_id=? AND status='pending'", u.id)
  const groups: [string, [string, string][]][] = [
    ['', [['/invite', 'Invite family and friends'], ['/people/connections', 'Family and connections'], ['/groups', 'Groups'], ['/mentors/requests', `Mentorship requests${pendingMentees ? ` (${pendingMentees})` : ''}`], ['/fundraisers', 'Local projects'], ['/giving', 'My donations']]],
    ['Settings', [['/settings/profile', 'Edit profile'], ['/settings/alerts', 'Phone alerts'], ['/settings/privacy', 'Privacy and data use'], ...(mailOn() ? [['/settings/email', 'Email'] as [string, string]] : []), ['/settings/security', 'Password and devices'], ['/settings/data', 'Download or delete my data']]],
    ['Help', [['/rules', 'Community rules'], ['/privacy', 'Privacy notice'], ...(isMod(u) ? [['/mod', 'Moderation'] as [string, string]] : [])]],
  ]
  return page(c, { title: 'Menu' }, html`<h1 class="vh">Menu</h1><a class="row-main me" href="/people/${u.id}">${avatar(u as any)}<span><b>${u.name}</b><span class="meta">View my profile</span></span></a>
${groups.map(([h, links]) => html`${h ? html`<h2>${h}</h2>` : ''}<ul class="menu">${links.map(([href, l]) => html`<li><a href="${href}">${l}</a></li>`)}</ul>`)}
${action(c, '/logout', 'Log out', 'quiet')}`)
})

const settingsNav = html`<p><a href="/menu">‹ Menu</a></p>`

function profilePage(c: C, f: Form, isNew = false) {
  const u = me(c)
  return page(c, { title: 'Edit profile', cls: 'narrow', status: f.ok ? 200 : 400 }, html`${isNew ? '' : settingsNav}
${head(isNew ? 'Help people find you' : 'Edit profile', isNew ? html`<a href="/">Skip for now</a>` : '', isNew ? 'Everything here is optional. You choose who sees your location and contact details.' : '')}
${problems(f)}${form(c, '/settings/profile', html`
${isNew ? html`<input type="hidden" name="new" value="1">` : ''}
${input(f, 'name', 'Full name', { auto: 'name', max: 80 })}
<div class="photo-edit">${avatar(u as any, 'lg')}${upload(f, 'photo', 'Profile photo')}</div>${u.photo_id ? tick(new Form(), 'remove_photo', 'Remove my current photo') : ''}
<div class="pair">${input(f, 'city', 'Town or city', { optional: true, max: 80 })}${countrySelect(f)}</div>
<div class="pair">${countySelect(f, 'county', 'Home county', { empty: 'None' })}${input(f, 'hometown', 'Home town or village', { optional: true, max: 80 })}</div>
${input(f, 'occupation', 'What you do', { optional: true, max: 100, placeholder: 'Nurse, farmer, student…' })}
${input(f, 'skills', 'Skills', { optional: true, max: 300, hint: 'Separate with commas. People search these.' })}
${input(f, 'interests', 'Interests', { optional: true, max: 300, hint: 'Separate with commas.' })}
${input(f, 'ties', 'Community ties', { optional: true, max: 400, hint: 'Schools, churches, mosques, associations and teams, separated with commas.' })}
${area(f, 'bio', 'About you', { optional: true, max: 1000, rows: 4 })}
${select(f, 'timezone', 'Your time zone', TIMEZONES)}
<fieldset class="field"><legend>Birthday <span class="meta">optional</span></legend><p class="hint">We never ask for the year. Your family gets a reminder on the day.</p>
<div class="pair">${select(f, 'birth_day', 'Day', Array.from({ length: 31 }, (_, i) => String(i + 1)), { optional: true, empty: 'Not shared' })}${select(f, 'birth_month', 'Month', MONTHS, { optional: true, empty: 'Not shared' })}</div>
${select(f, 'birthday_vis', 'Who can see it', [['family', 'Family only'], ['connections', 'All my connections']])}</fieldset>
<fieldset class="field"><legend>Mentoring</legend>${tick(f, 'is_mentor', 'I can mentor others', 'You appear in the mentor list. You accept or decline each request.')}
${input(f, 'mentor_topics', 'What you can help with', { optional: true, max: 200, placeholder: 'Nursing school, starting a farm business…' })}
${input(f, 'mentor_note', 'How you like to mentor', { optional: true, max: 200, placeholder: 'One call a month, WhatsApp voice notes…' })}</fieldset>
${button('Save profile', 'wide')}`, { upload: true })}`)
}
accountRoutes.get('/settings/profile', (c) => {
  const u = me(c)
  return profilePage(c, new Form({ ...u, birth_day: String(Number(u.birthday.slice(3)) || ''), birth_month: u.birthday.slice(0, 2) }), !!query(c, 'new'))
})
accountRoutes.post('/settings/profile', async (c) => {
  const u = me(c), f = c.get('form')
  const opt = (name: string, label: string, max: number) => f.text(name, { label, max, optional: true })
  const day = f.raw('birth_day'), month = f.raw('birth_month'), birthday = day || month ? `${month}-${day.padStart(2, '0')}` : ''
  // 2024 was a leap year, so 29 February is allowed.
  if (birthday && !isDate('2024-' + birthday)) f.fail('birth_day', 'Choose a day and a month that go together, or leave both as “Not shared”.')
  const row = {
    birthday, birthday_vis: f.pick('birthday_vis', ['family', 'connections'], 'who can see your birthday', true) || u.birthday_vis,
    name: f.text('name', { label: 'your name', max: 80, min: 2 }).replace(/\s+/g, ' '),
    city: opt('city', 'your town', 80), country: f.pick('country', COUNTRIES, 'a country'),
    county: f.pick('county', COUNTIES, 'a county', true), hometown: opt('hometown', 'your home town', 80),
    occupation: opt('occupation', 'what you do', 100), skills: opt('skills', 'your skills', 300), interests: opt('interests', 'your interests', 300),
    ties: opt('ties', 'community ties', 400), bio: opt('bio', 'this', 1000),
    timezone: f.pick('timezone', TIMEZONES.map((t) => t[0]), 'a time zone'),
    is_mentor: f.checked('is_mentor'), mentor_topics: opt('mentor_topics', 'mentoring topics', 200), mentor_note: opt('mentor_note', 'this', 200),
  }
  if (row.is_mentor && !row.mentor_topics) f.fail('mentor_topics', 'Say what you can help with, so the right people ask.')
  const photo = await savePhoto(f, 'photo', u, 'member', true)
  if (!f.ok) return profilePage(c, f, !!f.raw('new'))
  const photo_id = photo ?? (f.checked('remove_photo') ? null : u.photo_id)
  update('users', u.id, { ...row, photo_id })
  if (photo_id !== u.photo_id) dropPhoto(u.photo_id)
  indexPerson(u.id)
  return go(c, f.raw('new') ? '/people?county=' + encodeURIComponent(row.county) : `/people/${u.id}`, 'Profile saved.')
})

accountRoutes.get('/settings/privacy', (c) => {
  const f = new Form(me(c))
  return page(c, { title: 'Privacy and data use', cls: 'narrow' }, html`${settingsNav}${head('Privacy and data use')}${form(c, '/settings/privacy', html`
${radios(f, 'location_vis', 'Who can see where I live now', [['members', 'All members'], ['connections', 'My connections'], ['family', 'Family only'], ['nobody', 'Only me']])}
${radios(f, 'contact_vis', 'Who can see my phone number or email', [['connections', 'My connections'], ['family', 'Family only'], ['nobody', 'Only me']])}
${radios(f, 'dm_policy', 'Who can message me first', [['members', 'All members'], ['connections', 'My connections']])}
${tick(f, 'discoverable', 'Show me in search and member lists', 'If you turn this off, people can still see posts you share with them.')}
${tick(f, 'data_saver', 'Use less data', 'Photos stay hidden until you tap them.')}
${button('Save', 'wide')}`)}
<h2>People you've blocked</h2>${blockedList(c)}`)
})
function blockedList(c: C) {
  const rows = all('SELECT u.* FROM blocks b JOIN users u ON u.id=b.blocked WHERE b.blocker=? ORDER BY u.name', me(c).id)
  return rows.length ? html`<ul class="rows">${rows.map((u) => html`<li class="row"><span class="row-main">${avatar(u as any)}<b>${u.name}</b></span>${action(c, `/people/${u.id}/unblock`, 'Unblock')}</li>`)}</ul>` : html`<p class="meta">No one. You can block someone from their profile.</p>`
}
accountRoutes.post('/settings/privacy', (c) => {
  const f = c.get('form')
  const row = {
    location_vis: f.pick('location_vis', ['members', 'connections', 'family', 'nobody'], 'who can see your location'),
    contact_vis: f.pick('contact_vis', ['connections', 'family', 'nobody'], 'who can see your contact details'),
    dm_policy: f.pick('dm_policy', ['members', 'connections'], 'who can message you'),
    discoverable: f.checked('discoverable'), data_saver: f.checked('data_saver'),
  }
  if (!f.ok) throw new Oops(400, Object.values(f.errors)[0]!)
  update('users', me(c).id, row)
  return go(c, '/settings/privacy', 'Privacy settings saved.')
})

const device = (agent: string) => {
  const os = /Android/i.test(agent) ? 'Android' : /iPhone|iPad/i.test(agent) ? 'iPhone or iPad' : /Windows/i.test(agent) ? 'Windows' : /Mac OS/i.test(agent) ? 'Mac' : /Linux/i.test(agent) ? 'Linux' : 'Unknown device'
  const b = /Opera Mini|OPR|OPiOS/i.test(agent) ? 'Opera' : /Edg/i.test(agent) ? 'Edge' : /Firefox/i.test(agent) ? 'Firefox' : /Chrome|CriOS/i.test(agent) ? 'Chrome' : /Safari/i.test(agent) ? 'Safari' : 'browser'
  return `${b} on ${os}`
}
function securityPage(c: C, f: Form) {
  const u = me(c), here = currentSession(c)
  const rows = all('SELECT * FROM sessions WHERE user_id=? ORDER BY seen_at DESC', u.id)
  return page(c, { title: 'Password and devices', cls: 'narrow', status: f.ok ? 200 : 400 }, html`${settingsNav}${head('Password and devices', '', `You log in with ${u.email ?? u.phone}`)}
<h2>Where you're logged in</h2><ul class="rows">${rows.map((s) => html`<li class="row"><span><b>${device(s.agent)}</b><span class="meta">${s.token_hash === here ? 'This device' : `Last used ${ago(s.seen_at)}`}</span></span></li>`)}</ul>
${rows.length > 1 ? action(c, '/settings/security/others', 'Log out other devices') : ''}
<h2>Change password</h2>${problems(f)}${form(c, '/settings/security/password', html`${input(f, 'current', 'Current password', { type: 'password', auto: 'current-password' })}${input(f, 'password', 'New password', { type: 'password', auto: 'new-password', hint: 'At least 8 characters.' })}${button('Change password')}`)}
<h2>New recovery code</h2><p>Lost your code? Make a new one. The old one stops working.</p>${form(c, '/settings/security/code', html`${input(f, 'pass', 'Current password', { type: 'password', auto: 'current-password' })}${button('Make a new code', 'quiet')}`)}`)
}
async function confirmPassword(c: C, f: Form, field: string) {
  limit(`confirm:${me(c).id}`, 8, 15 * MIN, 'Too many tries. Wait 15 minutes.')
  if (!(await verifyPassword(f.raw(field).slice(0, 200), me(c).password_hash))) f.fail(field, "That's not your current password.")
  else clearLimit(`confirm:${me(c).id}`)
}
accountRoutes.get('/settings/security', (c) => securityPage(c, new Form()))
accountRoutes.post('/settings/security/others', (c) => {
  run('DELETE FROM sessions WHERE user_id=? AND token_hash<>?', me(c).id, currentSession(c))
  return go(c, '/settings/security', 'Other devices are logged out.')
})
accountRoutes.post('/settings/security/password', async (c) => {
  const f = c.get('form')
  await confirmPassword(c, f, 'current')
  const password = checkNewPassword(f)
  if (!f.ok) return securityPage(c, f)
  update('users', me(c).id, { password_hash: await hashPassword(password) })
  run('DELETE FROM email_codes WHERE user_id=?', me(c).id)
  warn(me(c), 'Your password was changed')
  run('DELETE FROM sessions WHERE user_id=? AND token_hash<>?', me(c).id, currentSession(c))
  return go(c, '/settings/security', 'Password changed. Other devices are logged out.')
})
accountRoutes.post('/settings/security/code', async (c) => {
  const f = c.get('form')
  await confirmPassword(c, f, 'pass')
  if (!f.ok) return securityPage(c, f)
  const code = newRecoveryCode()
  update('users', me(c).id, { recovery_hash: hashRecovery(code) })
  return codePage(c, code, 'New recovery code', '/settings/security')
})

// ---------------------------------------------------------------- email address
accountRoutes.use('/settings/email/*', async (_c, next) => { if (!mailOn()) throw new Oops(404, 'Email isn’t set up here.'); await next() })
function emailPage(c: C, f: Form, isNew = !!query(c, 'new')) {
  const u = me(c), waiting = pendingCode(u.id, 'verify')
  const unproved = u.email && !u.email_verified
  return page(c, { title: 'Email', cls: 'narrow', status: f.ok ? 200 : 400 }, html`${isNew ? '' : settingsNav}
${head(isNew ? 'Confirm your email' : 'Email', isNew ? html`<a href="/settings/profile?new=1">Skip for now</a>` : '', u.email ? `${u.email}${u.email_verified ? ' is confirmed' : ' isn’t confirmed yet'}` : 'Add an email so you can reset your password if you forget it.')}
${problems(f)}
${waiting ? html`<p>We sent a six-digit code to <b>${waiting.email}</b>. It can take a few minutes. Check your spam folder too.</p>
${form(c, '/settings/email/confirm', html`${isNew ? html`<input type="hidden" name="new" value="1">` : ''}${codeField(f)}${button('Confirm email', 'wide')}`)}` : ''}
${unproved ? html`<div class="btns">${action(c, '/settings/email/send', waiting ? `Send a new code to ${u.email}` : 'Email me a code', waiting ? 'quiet' : '', isNew ? { new: '1' } : {})}</div>` : ''}
<h2>${u.email ? 'Use a different email' : 'Add your email'}</h2>
${form(c, '/settings/email/change', html`${isNew ? html`<input type="hidden" name="new" value="1">` : ''}${input(f, 'email', 'New email', { type: 'email', auto: 'email', max: 200 })}${input(f, 'pass', 'Current password', { type: 'password', auto: 'current-password' })}${button('Send code', 'quiet')}`)}
${u.email_verified ? html`<p class="meta">We keep using ${u.email} until you confirm the new one.</p>` : ''}`)
}
const emailUrl = (f: Form) => '/settings/email' + (f.raw('new') ? '?new=1' : '')
accountRoutes.get('/settings/email', (c) => emailPage(c, new Form()))
accountRoutes.post('/settings/email/send', (c) => {
  const u = me(c)
  if (!u.email || u.email_verified) return go(c, '/settings/email')
  limitCodes(`verify:${u.id}`)
  sendVerifyCode(u.id, u.email)
  return go(c, emailUrl(c.get('form')), 'Code sent.')
})
accountRoutes.post('/settings/email/change', async (c) => {
  const u = me(c), f = c.get('form'), email = parseContact(f.raw('email'))?.email
  if (!email) f.fail('email', 'Enter a full email address.')
  else if (email === u.email && u.email_verified) f.fail('email', 'This is already your email.')
  else if (one('SELECT 1 FROM users WHERE email=? AND id<>?', email, u.id)) f.fail('email', 'Another account uses this email.')
  if (f.ok) await confirmPassword(c, f, 'pass')
  if (!f.ok) return emailPage(c, f, !!f.raw('new'))
  limitCodes(`verify:${u.id}`)
  sendVerifyCode(u.id, email!)
  return go(c, emailUrl(f), 'Code sent.')
})
accountRoutes.post('/settings/email/confirm', (c) => {
  const u = me(c), f = c.get('form'), email = redeemCode(u.id, 'verify', f.raw('code'))
  if (!email) f.fail('code', 'That code is wrong or has expired. After five wrong tries you need a new one.')
  else if (one('SELECT 1 FROM users WHERE email=? AND id<>?', email, u.id)) f.fail('email', 'Another account uses this email.')
  if (!f.ok) return emailPage(c, f, !!f.raw('new'))
  update('users', u.id, { email, email_verified: 1 })
  if (u.email !== email) warn(u, 'The email on your account was changed')
  return go(c, f.raw('new') ? '/settings/profile?new=1' : '/settings/email', 'Email confirmed.')
})

function dataPage(c: C, f: Form) {
  return page(c, { title: 'Download or delete my data', cls: 'narrow', status: f.ok ? 200 : 400 }, html`${settingsNav}${head('Download or delete my data')}
<h2>Download</h2><p>Get a file with your profile, posts, comments, messages you sent, listings and donations.</p>${linkBtn('/settings/data/export', 'Download my data', 'quiet')}
<h2>Delete my account</h2><p>This removes your profile, posts, comments, messages, listings and photos right away. It can't be undone. If you ran a local project that received donations, its record stays, without your name, so donors keep their history. Anything that was reported is kept for moderators only until they've reviewed it, then erased.</p>
${problems(f)}${form(c, '/settings/data/delete', html`${input(f, 'pass', 'Current password', { type: 'password', auto: 'current-password' })}${button('Delete my account', 'danger')}`, { attrs: html`data-confirm="Delete your account for good?"` })}`)
}
accountRoutes.get('/settings/data', (c) => dataPage(c, new Form()))
accountRoutes.get('/settings/data/export', (c) => {
  const u = me(c)
  limit(`export:${u.id}`, 5, DAY)
  const { password_hash: _p, recovery_hash: _r, invite_code: _i, ...profile } = u
  const mine = (table: string, col: string) => all(`SELECT * FROM ${table} WHERE ${col}=?`, u.id)
  const data = {
    exported_at: new Date().toISOString(), profile,
    connections: all('SELECT u.name, l.kind FROM links l JOIN users u ON u.id=l.other WHERE l.me=?', u.id),
    posts: mine('posts', 'author_id'), comments: mine('comments', 'author_id'), messages_sent: mine('messages', 'sender_id'),
    opportunities: mine('opportunities', 'owner_id'), businesses: mine('businesses', 'owner_id'), events: mine('events', 'owner_id'),
    fundraisers: mine('fundraisers', 'owner_id'), memorials: mine('memorials', 'owner_id'), condolences: mine('condolences', 'author_id'), donations: mine('donations', 'donor_id'), mentorships: all('SELECT * FROM mentorships WHERE mentor_id=? OR mentee_id=?', u.id, u.id),
  }
  return c.body(JSON.stringify(data, null, 2), 200, { 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename="my-data.json"', 'Cache-Control': 'no-store' })
})
accountRoutes.post('/settings/data/delete', async (c) => {
  const f = c.get('form'), u = me(c)
  await confirmPassword(c, f, 'pass')
  if (!f.ok) return dataPage(c, f)
  deleteUser(u)
  endSession(c)
  return go(c, '/login?out=1', 'Your account is deleted.')
})

export function deleteUser(u: User) {
  tx(() => {
    // Projects that took money keep their record; everything else goes.
    const paid = all("SELECT id FROM fundraisers f WHERE owner_id=? AND EXISTS (SELECT 1 FROM donations d WHERE d.fundraiser_id=f.id AND d.status IN ('sent','received'))", u.id)
    for (const p of paid) run("UPDATE fundraisers SET owner_id=NULL, status='closed', orange='', mtn='', bank='', pay_url='', account_name='' WHERE id=?", p.id)
    const owned: [SearchKind, string, string][] = [['post', 'posts', 'author_id'], ['opportunity', 'opportunities', 'owner_id'], ['business', 'businesses', 'owner_id'], ['event', 'events', 'owner_id'], ['fundraiser', 'fundraisers', 'owner_id'], ['memorial', 'memorials', 'owner_id']]
    for (const [kind, table, col] of owned) for (const r of all(`SELECT id FROM ${table} WHERE ${col}=?`, u.id)) unindex(kind, r.id)
    run('DELETE FROM fundraisers WHERE owner_id=?', u.id)
    // A group shouldn't be left with no one running it.
    for (const g of all("SELECT group_id FROM group_members WHERE user_id=? AND role='admin'", u.id)) {
      if (!one("SELECT 1 FROM group_members WHERE group_id=? AND role='admin' AND user_id<>?", g.group_id, u.id))
        run("UPDATE group_members SET role='admin' WHERE group_id=? AND user_id=(SELECT user_id FROM group_members WHERE group_id=? AND user_id<>? AND status='active' ORDER BY created_at LIMIT 1)", g.group_id, g.group_id, u.id)
    }
    unindex('person', u.id)
    // Open reports stay until a moderator decides, or leaving would be a way to hide abuse. Then they're erased too.
    run("DELETE FROM reports WHERE ((kind='user' AND ref=?) OR by_id=?) AND status<>'open'", u.id, u.id)
    run('DELETE FROM users WHERE id=?', u.id)
  })
  // Deleting the account left its photos without an owner. Remove the files, except those on kept projects.
  all(`SELECT id FROM media WHERE owner_id IS NULL AND id NOT IN (
    SELECT photo_id FROM fundraisers WHERE photo_id IS NOT NULL UNION SELECT photo_id FROM fundraiser_updates WHERE photo_id IS NOT NULL)`).forEach((m) => dropPhoto(m.id))
  all('SELECT id FROM voices WHERE owner_id IS NULL').forEach((v) => dropVoice(v.id))
}
