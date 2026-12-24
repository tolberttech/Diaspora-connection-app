import { Hono } from 'hono'
import { config } from '../config.ts'
import { all, count, insert, one, run, tx, update, type Row } from '../db.ts'
import { fundraiserVisible, mustOwn } from '../lib/access.ts'
import { codeOf, sha } from '../lib/auth.ts'
import { ago, DAY, excerpt, HOUR, money, now, plural, shortDate } from '../lib/format.ts'
import { Form, go, idParam, isMod, limit, me, notFound, Oops, query, type C, type Env } from '../lib/http.ts'
import { dropPhoto, savePhoto } from '../lib/media.ts'
import { notify, notifyMany } from '../lib/notify.ts'
import { COUNTIES } from '../lib/places.ts'
import { index, matchQuery, searchJoin } from '../lib/search.ts'
import { page } from '../views/layout.ts'
import { action, area, button, countySelect, empty, extLink, filters, form, head, html, input, linkBtn, photo, pickOne, problems, prose, radios, report, searchBox, share, tick, trust, upload } from '../views/ui.ts'
import { communityTabs } from './events.ts'

export const fundPublic = new Hono<Env>()
export const fundRoutes = new Hono<Env>()

/** Only money the organiser has confirmed counts. */
const totals = `(SELECT coalesce(sum(amount_cents),0) FROM donations d WHERE d.fundraiser_id=f.id AND d.status='received') AS raised,
  (SELECT count(*) FROM donations d WHERE d.fundraiser_id=f.id AND d.status='received') AS donors`

const bar = (f: Row) => html`<progress max="100" value="${Math.min(100, Math.floor((f.raised / f.goal_cents) * 100))}" aria-label="${Math.floor((f.raised / f.goal_cents) * 100)} percent of the goal"></progress>
<p><b class="money">${money(f.raised, f.currency)}</b> received of ${money(f.goal_cents, f.currency)}${f.donors ? html` <span class="meta">from ${plural(f.donors, 'donation')}</span>` : ''}</p>`

fundPublic.get('/fundraisers', (c) => {
  const u = c.get('user'), q = query(c, 'q'), county = query(c, 'county'), match = matchQuery(q)
  const rows = all(`SELECT f.*, ${totals} FROM fundraisers f ${match ? `JOIN search ON ${searchJoin('fundraiser', 'f')}` : ''} WHERE ${fundraiserVisible} ${match ? 'AND search MATCH @match' : ''} ${county ? 'AND f.county=@county' : ''} ORDER BY f.status='active' DESC, f.id DESC LIMIT 60`, { ...(match && { match }), ...(county && { county }) })
  const own = u ? all(`SELECT f.*, ${totals} FROM fundraisers f WHERE f.owner_id=? AND f.hidden=0 AND f.status IN ('pending','rejected') ORDER BY f.id DESC`, u.id) : []
  return page(c, { title: 'Local projects', section: 'community', at: '/fundraisers', description: 'Community projects in Liberia that need support.' }, html`${communityTabs('funds')}${head('Local projects', u ? linkBtn('/fundraisers/new', 'Start a project') : '', 'Donations go straight to the organiser. We never hold the money.')}
${own.length ? html`<h2>Yours, not public yet</h2><ul class="cards">${own.map((f) => html`<li class="card"><a class="cover" href="/fundraisers/${f.id}"><h2>${f.title}</h2></a><p class="meta">${f.status === 'pending' ? 'Waiting for a moderator to check it' : 'Needs changes'}</p></li>`)}</ul>` : ''}
${filters('/fundraisers', html`${searchBox(q, 'School, clinic, well, town')}${pickOne('county', 'County', COUNTIES, county, 'Any county')}`)}
${rows.length ? html`<ul class="cards">${rows.map((f) => html`<li class="card"><a class="cover" href="/fundraisers/${f.id}"><h2>${f.title}</h2></a><p class="meta">${[f.place, f.county && `${f.county} County`].filter(Boolean).join(', ')}${f.status === 'closed' ? ' · Closed' : ''}</p>${bar(f)}</li>`)}</ul>` : empty(q || county ? 'No project matches.' : 'No projects yet.', u ? linkBtn('/fundraisers/new', 'Start a project', 'quiet') : '')}`)
})

function find(c: C) {
  const u = c.get('user')
  const f = one(`SELECT f.*, ${totals}, ${fundraiserVisible} AS public FROM fundraisers f WHERE f.id=?`, idParam(c))
  if (!f || f.hidden || (!f.public && f.owner_id !== u?.id && !isMod(u))) throw notFound('project')
  return f
}

fundPublic.get('/fundraisers/:id{[0-9]+}', (c) => {
  const u = c.get('user'), f = find(c), path = `/fundraisers/${f.id}`, mine = !!u && u.id === f.owner_id
  const owner = f.owner_id ? one('SELECT * FROM users WHERE id=?', f.owner_id) : undefined
  const updates = all('SELECT * FROM fundraiser_updates WHERE fundraiser_id=? ORDER BY id DESC LIMIT 50', f.id)
  const gifts = all(`SELECT d.*, u.name FROM donations d LEFT JOIN users u ON u.id=d.donor_id AND u.status='active' WHERE d.fundraiser_id=? AND d.status='received' ORDER BY d.updated_at DESC LIMIT 20`, f.id)
  const waiting = mine ? count("SELECT count(*) FROM donations WHERE fundraiser_id=? AND status='sent'", f.id) : 0
  return page(c, { title: f.title, section: 'community', description: excerpt(f.body, 150) }, html`<article class="detail">
${f.status === 'pending' ? html`<p class="notice">${mine ? 'A moderator is checking this project. We’ll tell you when it’s public.' : 'Waiting for review. Only the organiser and moderators can see this.'}</p>` : ''}
${f.status === 'rejected' ? html`<p class="notice bad"><b>Needs changes:</b> ${f.review_note}</p>` : ''}
<h1>${f.title}</h1><p class="lead">${[f.place, f.county && `${f.county} County`].filter(Boolean).join(', ')}</p>${bar(f)}
<div class="btns">${f.status === 'active' && !mine ? linkBtn(`${path}/give`, 'Donate') : ''}${f.status === 'closed' ? html`<span class="tag">Closed</span>` : ''}
${mine ? html`${linkBtn(`${path}/donations`, waiting ? `Donations (${waiting} to confirm)` : 'Donations', waiting ? '' : 'quiet')}${linkBtn(`${path}/edit`, 'Edit', 'quiet')}${f.status === 'active' ? action(c, `${path}/close`, 'Close', 'quiet', {}, 'Close this project? It stops taking donations.') : ''}` : ''}</div>
${photo(c, f.photo_id, f.title)}${prose(f.body)}<h2>Organiser</h2>${owner ? (u ? trust(owner, shortDate(owner.created_at)) : html`<p>${owner.name}</p>`) : html`<p class="meta">The organiser has left ${config.appName}.</p>`}
${f.status === 'active' ? share(config.publicUrl + path, f.title) : ''}
<h2>Progress</h2>${mine && ['active', 'closed'].includes(f.status) ? html`<details class="compose-wrap"><summary><span>Post an update for donors</span></summary>${updateForm(c, f.id, new Form())}</details>` : ''}
${updates.length ? updates.map((x) => html`<div class="card"><p class="meta">${ago(x.created_at)}</p>${prose(x.body)}${photo(c, x.photo_id, 'Project progress')}</div>`) : html`<p class="meta">No updates yet.</p>`}
${gifts.length ? html`<h2>Donations received</h2><ul class="rows">${gifts.map((d) => html`<li class="row"><span><b>${d.anonymous ? 'Anonymous' : (d.name ?? 'Former member')}</b>${d.note ? html`<span>${d.note}</span>` : ''}</span><span class="row-end"><b class="money">${money(d.amount_cents, f.currency)}</b><span class="meta">${ago(d.updated_at)}</span></span></li>`)}</ul>` : ''}
${u && !mine ? report('fundraiser', f.id, 'Report this project') : ''}</article>`)
})

// ---------------------------------------------------------------- organisers
function projectForm(c: C, f: Form, p?: Row) {
  return page(c, { title: p ? 'Edit project' : 'Start a project', section: 'community', cls: 'narrow', status: f.ok ? 200 : 400 }, html`${head(p ? 'Edit project' : 'Start a local project', '', 'A moderator checks every project, and every edit, before it goes public.')}${problems(f)}
${form(c, p ? `/fundraisers/${p.id}/edit` : '/fundraisers/new', html`${input(f, 'title', 'What are you raising money for?', { max: 100, placeholder: 'A new roof for Gbarnga Community School' })}
<div class="pair">${input(f, 'place', 'Town or community', { max: 100 })}${countySelect(f, 'county', 'County', { empty: 'Choose a county', optional: false })}</div>
${area(f, 'body', 'The plan', { max: 5000, rows: 8, hint: 'Who it helps, what the money buys, who is responsible, and when it will be done.', draft: p ? '' : 'fund' })}
<div class="pair">${input(f, 'goal', 'Goal', { mode: 'decimal', max: 12 })}${radios(f, 'currency', 'Currency', [['USD', 'US dollars'], ['LRD', 'Liberian dollars']])}</div>
<fieldset class="field"><legend>How donors pay you</legend><p class="hint">Members see these details only after they pledge. Add at least one.</p>${f.errors.pay ? html`<p class="err">${f.errors.pay}</p>` : ''}
${input(f, 'account_name', 'Name on the account', { max: 100 })}${input(f, 'orange', 'Orange Money number', { optional: true, type: 'tel', max: 30 })}${input(f, 'mtn', 'Lonestar MTN MoMo number', { optional: true, type: 'tel', max: 30 })}
${area(f, 'bank', 'Bank details', { optional: true, max: 500, rows: 3 })}${input(f, 'pay_url', 'Payment link', { optional: true, max: 500, mode: 'url', hint: 'For card payments, such as a PayPal or GoFundMe page.' })}</fieldset>
${upload(f)}${button(p ? 'Save and send for review' : 'Send for review', 'wide')}`, { upload: true })}`)
}
function readProject(f: Form) {
  const row = {
    title: f.text('title', { label: 'a title', max: 100, min: 8 }), place: f.text('place', { label: 'the town', max: 100 }), county: f.pick('county', COUNTIES, 'a county'), body: f.text('body', { label: 'the plan', max: 5000, min: 100 }),
    goal_cents: f.cents('goal', 'the goal'), currency: f.pick('currency', ['USD', 'LRD'], 'a currency'), account_name: f.text('account_name', { label: 'the name on the account', max: 100 }),
    orange: f.text('orange', { label: 'the number', max: 30, optional: true }), mtn: f.text('mtn', { label: 'the number', max: 30, optional: true }), bank: f.text('bank', { label: 'the bank details', max: 500, optional: true }), pay_url: f.url('pay_url', 'the payment link'),
  }
  if (!row.orange && !row.mtn && !row.bank && !row.pay_url) f.fail('pay', 'Add at least one way to pay.')
  return row
}
const tellMods = (id: number, text: string, actor: number) => notifyMany("SELECT id FROM users WHERE role<>'member' AND status='active'", [], { icon: 'give', text, url: `/fundraisers/${id}`, actor })
const indexProject = (id: number, p: ReturnType<typeof readProject>) => index('fundraiser', id, p.title, `${p.place} ${p.county} ${p.body}`)

fundRoutes.get('/fundraisers/new', (c) => projectForm(c, new Form({ currency: 'USD', county: me(c).county, account_name: me(c).name })))
fundRoutes.post('/fundraisers/new', async (c) => {
  const u = me(c), f = c.get('form'), row = readProject(f), photo_id = await savePhoto(f, 'photo', u, 'public')
  if (!f.ok) return projectForm(c, f)
  limit(`fund:${u.id}`, 3, DAY, 'You can start up to 3 projects a day.')
  const id = insert('fundraisers', { ...row, photo_id, owner_id: u.id, created_at: now() })
  indexProject(id, row); tellMods(id, `New project to review: ${row.title}`, u.id)
  return go(c, `/fundraisers/${id}`, 'Sent for review.')
})
const owned = (c: C) => { const p = one('SELECT * FROM fundraisers WHERE id=?', idParam(c)); mustOwn(p, me(c), 'project'); return p }
fundRoutes.get('/fundraisers/:id/edit', (c) => { const p = owned(c); return projectForm(c, new Form({ ...p, goal: String(p.goal_cents / 100) }), p) })
fundRoutes.post('/fundraisers/:id/edit', async (c) => {
  const u = me(c), p = owned(c), f = c.get('form'), row = readProject(f), photo_id = await savePhoto(f, 'photo', u, 'public')
  if (row.currency !== p.currency && count('SELECT count(*) FROM donations WHERE fundraiser_id=?', p.id)) f.fail('currency', 'You can’t change the currency after someone has pledged.')
  if (!f.ok) return projectForm(c, f, p)
  // Any edit goes back to review. Otherwise an approved project could quietly swap its payment number.
  update('fundraisers', p.id, { ...row, photo_id: photo_id ?? p.photo_id, status: 'pending', review_note: '' })
  if (photo_id) dropPhoto(p.photo_id)
  indexProject(p.id, row); tellMods(p.id, `Edited project to review: ${row.title}`, u.id)
  return go(c, `/fundraisers/${p.id}`, 'Saved and sent for review. It’s hidden until a moderator approves it.')
})
fundRoutes.post('/fundraisers/:id/close', (c) => {
  const p = owned(c)
  if (p.status === 'active') update('fundraisers', p.id, { status: 'closed' })
  return go(c, `/fundraisers/${p.id}`, 'Closed. You can still post updates for your donors.')
})

function updateForm(c: C, id: number, f: Form) {
  return form(c, `/fundraisers/${id}/updates`, html`${problems(f)}${area(f, 'body', 'What happened, and what was the money spent on?', { max: 3000, rows: 4 })}${upload(f)}${button('Post update')}`, { cls: 'composer', upload: true })
}
fundRoutes.post('/fundraisers/:id/updates', async (c) => {
  const u = me(c), p = owned(c), f = c.get('form')
  if (!['active', 'closed'].includes(p.status)) throw new Oops(409, 'You can post updates after the project is approved.')
  limit(`fundup:${u.id}`, 10, DAY)
  const body = f.text('body', { label: 'an update', max: 3000 }), photo_id = await savePhoto(f, 'photo', u, 'public')
  if (!f.ok) return page(c, { title: 'Post an update', section: 'community', cls: 'narrow', status: 400 }, html`${head('Post an update')}${updateForm(c, p.id, f)}`)
  insert('fundraiser_updates', { fundraiser_id: p.id, body, photo_id, created_at: now() })
  notifyMany("SELECT DISTINCT donor_id AS id FROM donations WHERE fundraiser_id=? AND status IN ('sent','received') AND donor_id IS NOT NULL", [p.id], { icon: 'give', text: `News from a project you support: ${p.title}`, url: `/fundraisers/${p.id}`, actor: u.id })
  return go(c, `/fundraisers/${p.id}`, 'Update posted. Your donors have been told.')
})

// ---------------------------------------------------------------- donors
function givePage(c: C, p: Row, f: Form) {
  return page(c, { title: 'Donate', section: 'community', cls: 'narrow', status: f.ok ? 200 : 400 }, html`<p><a href="/fundraisers/${p.id}">‹ ${p.title}</a></p>${head('Donate')}
<ol class="steps"><li aria-current="step">Say how much</li><li>Send the money</li><li>Organiser confirms</li></ol>${problems(f)}
${form(c, `/fundraisers/${p.id}/give`, html`${input(f, 'amount', p.currency === 'USD' ? 'Amount in US dollars' : 'Amount in Liberian dollars', { mode: 'decimal', max: 12 })}${input(f, 'note', 'Message to the organiser', { optional: true, max: 200, hint: 'Shown on the project page once your donation is confirmed.' })}
${tick(f, 'anonymous', 'Hide my name on the project page', 'The organiser still sees it, so they can match your payment.')}${button('Continue', 'wide')}`)}<p class="meta">You pay the organiser directly in the next step. ${config.appName} doesn't take or hold any money, and can't refund it.</p>`)
}
function canGive(c: C) {
  const p = find(c)
  if (p.status !== 'active' || !p.public) throw new Oops(409, 'This project isn’t taking donations right now.')
  if (p.owner_id === me(c).id) throw new Oops(400, 'This is your own project.')
  return p
}
fundRoutes.get('/fundraisers/:id/give', (c) => givePage(c, canGive(c), new Form()))
fundRoutes.post('/fundraisers/:id/give', (c) => {
  const u = me(c), p = canGive(c), f = c.get('form'), amount_cents = f.cents('amount', 'an amount', 10_000_000), note = f.text('note', { label: 'your message', max: 200, optional: true })
  if (!f.ok) return givePage(c, p, f)
  limit(`give:${u.id}`, 20, HOUR)
  const id = insert('donations', { fundraiser_id: p.id, donor_id: u.id, amount_cents, note, anonymous: f.checked('anonymous'), code: codeOf(6), created_at: now(), updated_at: now() })
  return go(c, `/donations/${id}`)
})

const donation = (c: C) => {
  const d = one(`SELECT d.*, f.title, f.currency, f.owner_id, f.status AS project, f.account_name, f.orange, f.mtn, f.bank, f.pay_url, f.hidden,
    EXISTS (SELECT 1 FROM users o WHERE o.id=f.owner_id AND o.status='active') AS owner_ok FROM donations d JOIN fundraisers f ON f.id=d.fundraiser_id WHERE d.id=?`, idParam(c))
  if (!d) throw notFound('donation')
  return d
}
const STATE: Record<string, string> = { pledged: 'Not sent yet', sent: 'Waiting for the organiser to confirm', received: 'Received', cancelled: 'Cancelled' }

fundRoutes.get('/donations/:id', (c) => {
  const d = donation(c)
  if (d.donor_id !== me(c).id) throw notFound('donation')
  const open = d.project === 'active' && !d.hidden && d.owner_ok
  const way = (label: string, v: any) => (v ? html`<dt>${label}</dt><dd>${v}</dd>` : '')
  return page(c, { title: 'Your donation', section: 'community', cls: 'narrow' }, html`<p><a href="/fundraisers/${d.fundraiser_id}">‹ ${d.title}</a></p>${head(money(d.amount_cents, d.currency), html`<span class="tag">${STATE[d.status]}</span>`)}
<ol class="steps"><li>Say how much</li><li ${d.status === 'pledged' ? html`aria-current="step"` : ''}>Send the money</li><li ${d.status === 'sent' ? html`aria-current="step"` : ''}>Organiser confirms</li></ol>
${d.status === 'pledged' && open ? html`<p>Send <b>${money(d.amount_cents, d.currency)}</b> using any of these. Write <b>${d.code}</b> as the reason, so the organiser knows it's yours.</p><p class="code">${d.code}</p>
<div class="panel"><dl>${way('Account name', d.account_name)}${way('Orange Money', d.orange)}${way('Lonestar MTN MoMo', d.mtn)}${way('Bank', d.bank && html`<span class="prose">${d.bank}</span>`)}${way('Pay by link', d.pay_url && extLink(d.pay_url, d.pay_url))}</dl></div>
<p class="meta">Sending from abroad? Most money transfer apps can pay an Orange Money or MTN MoMo wallet in Liberia. Check that the name on the account matches before you send.</p>
<div class="btns">${action(c, `/donations/${d.id}/sent`, 'I’ve sent it', '')}${action(c, `/donations/${d.id}/cancel`, 'Cancel')}</div>` : ''}
${d.status === 'pledged' && !open ? html`<p class="notice">This project isn't taking donations right now. Don't send money.</p>${action(c, `/donations/${d.id}/cancel`, 'Cancel pledge')}` : ''}
${d.status === 'sent' ? html`<p>We told the organiser. Your donation counts toward the goal when they confirm the money arrived. Your reference is <b>${d.code}</b>.</p><p>No answer after a few days? Message the organiser, or <a href="/report?kind=fundraiser&amp;id=${d.fundraiser_id}">report the project</a>.</p>${d.owner_id ? linkBtn(`/people/${d.owner_id}/message`, 'Message the organiser', 'quiet') : ''}` : ''}
${d.status === 'received' ? html`<p>The organiser confirmed this on ${shortDate(d.updated_at)}. We'll tell you when they post progress.</p>` : ''}${d.status === 'cancelled' ? html`<p>You cancelled this pledge.</p>` : ''}`)
})
fundRoutes.post('/donations/:id/sent', (c) => {
  const u = me(c), d = donation(c)
  if (d.donor_id !== u.id) throw notFound('donation')
  if (run("UPDATE donations SET status='sent', updated_at=? WHERE id=? AND status='pledged'", now(), d.id).changes)
    notify(d.owner_id, { icon: 'give', text: `${u.name} says they sent ${money(d.amount_cents, d.currency)}. Reference ${d.code}`, url: `/fundraisers/${d.fundraiser_id}/donations`, actor: u.id })
  return go(c, `/donations/${d.id}`)
})
fundRoutes.post('/donations/:id/cancel', (c) => {
  const d = donation(c)
  if (d.donor_id !== me(c).id) throw notFound('donation')
  run("UPDATE donations SET status='cancelled', updated_at=? WHERE id=? AND status='pledged'", now(), d.id)
  return go(c, `/donations/${d.id}`)
})
fundRoutes.get('/giving', (c) => {
  const rows = all('SELECT d.*, f.title, f.currency FROM donations d JOIN fundraisers f ON f.id=d.fundraiser_id WHERE d.donor_id=? ORDER BY d.id DESC LIMIT 200', me(c).id)
  return page(c, { title: 'My donations', section: 'community' }, html`${head('My donations')}${rows.length ? html`<ul class="rows">${rows.map((d) => html`<li class="row"><a class="row-main" href="/donations/${d.id}"><span><b>${d.title}</b><span class="meta">${STATE[d.status]} · ${shortDate(d.created_at)}</span></span></a><b class="money">${money(d.amount_cents, d.currency)}</b></li>`)}</ul>` : empty('You haven’t donated yet.', linkBtn('/fundraisers', 'See local projects'))}`)
})

fundRoutes.get('/fundraisers/:id/donations', (c) => {
  const p = owned(c)
  const rows = all(`SELECT d.*, u.name FROM donations d LEFT JOIN users u ON u.id=d.donor_id WHERE d.fundraiser_id=? AND d.status<>'cancelled' ORDER BY d.status='sent' DESC, d.updated_at DESC LIMIT 500`, p.id)
  return page(c, { title: 'Donations', section: 'community' }, html`<p><a href="/fundraisers/${p.id}">‹ ${p.title}</a></p>${head('Donations', '', 'Check your account for the reference first. Confirm only money that has arrived.')}
${rows.length ? html`<ul class="rows">${rows.map((d) => html`<li class="row wrap"><span class="row-main"><span><b>${money(d.amount_cents, p.currency)}</b> from ${d.name ?? 'a former member'}<span class="meta">${d.code} · ${d.status === 'sent' ? 'Says it’s sent' : d.status === 'pledged' ? 'Pledged, not sent yet' : `Received ${shortDate(d.updated_at)}`}${d.anonymous ? ' · Wants to stay anonymous' : ''}</span></span></span>${d.status === 'sent' ? action(c, `/donations/${d.id}/received`, 'Money arrived', '', {}, `Confirm that ${money(d.amount_cents, p.currency)} is in your account? This can't be undone.`) : ''}</li>`)}</ul>` : empty('No pledges yet. Share your project to reach people.')}`)
})
fundRoutes.post('/donations/:id/received', (c) => {
  const u = me(c), d = donation(c)
  if (d.owner_id !== u.id) throw notFound('donation')
  if (run("UPDATE donations SET status='received', updated_at=? WHERE id=? AND status='sent'", now(), d.id).changes)
    notify(d.donor_id, { icon: 'give', text: `Your ${money(d.amount_cents, d.currency)} for “${d.title}” arrived. Thank you.`, url: `/donations/${d.id}`, actor: u.id })
  return go(c, `/fundraisers/${d.fundraiser_id}/donations`, 'Confirmed. The donor has been told.')
})

/** Used by moderators. */
export const fingerprint = (p: Row) => sha(JSON.stringify([p.title, p.body, p.goal_cents, p.currency, p.account_name, p.orange, p.mtn, p.bank, p.pay_url, p.photo_id]))
export function review(id: number, approve: boolean, note: string, seen: string, actor: number) {
  const p = one('SELECT * FROM fundraisers WHERE id=?', id)
  if (!p) throw notFound('project')
  if (fingerprint(p) !== seen) throw new Oops(409, 'The organiser changed this project while you were reading it. Go back and check it again.')
  if (p.status !== 'pending') throw new Oops(409, 'This project was already reviewed.')
  if (p.owner_id === actor) throw new Oops(403, 'Someone else on the team has to review your own project.')
  tx(() => {
    update('fundraisers', id, { status: approve ? 'active' : 'rejected', review_note: note })
    notify(p.owner_id, { icon: 'give', text: approve ? `“${p.title}” is approved and public` : `“${p.title}” needs changes before it can go public`, url: `/fundraisers/${id}`, actor: null })
  })
  return p
}
