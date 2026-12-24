import { Hono } from 'hono'
import { config } from '../config.ts'
import { all, count, insert, one, run, update, type Row } from '../db.ts'
import { memorialVisible, mustOwn, notBlocked } from '../lib/access.ts'
import { ago, DAY, dateTime, excerpt, isoDay, isoTime, now, plural, shortDate, zonedToUtc } from '../lib/format.ts'
import { Form, go, idParam, limit, me, notFound, query, type C, type Env } from '../lib/http.ts'
import { dropPhoto, savePhoto } from '../lib/media.ts'
import { notify, notifyMany } from '../lib/notify.ts'
import { COUNTIES, TIMEZONES } from '../lib/places.ts'
import { index, unindex } from '../lib/search.ts'
import { page } from '../views/layout.ts'
import { action, area, avatar, button, countySelect, empty, extLink, form, head, html, icon, input, linkBtn, older, photo, problems, prose, radios, report, select, share, tick, trust, upload } from '../views/ui.ts'
import { communityTabs, when } from './events.ts'

export const memorialPublic = new Hono<Env>()
export const memorialRoutes = new Hono<Env>()
const PAGE = 20

export const lifespan = (m: Row) => (m.born && m.died ? `${m.born} – ${m.died}` : m.died ? `Passed away ${m.died}` : m.born ? `Born ${m.born}` : '')
const viewer = (c: C) => c.get('user')?.id ?? 0

memorialPublic.get('/memorials', (c) => {
  const u = c.get('user'), before = Number(query(c, 'before')) || 0
  const rows = all(`SELECT m.* FROM memorials m WHERE ${memorialVisible} ${before ? 'AND m.id<@before' : ''} ORDER BY m.id DESC LIMIT ${PAGE + 1}`, { me: viewer(c), ...(before && { before }) })
  return page(c, { title: 'Memorials', section: 'community', at: '/memorials', description: 'Remembering Liberians at home and abroad.' }, html`${communityTabs('memorials')}${head('Memorials', u ? linkBtn('/memorials/new', 'Add memorial', 'quiet') : '', 'Remember them together, wherever you are.')}
${rows.length ? html`<ul class="rows">${rows.slice(0, PAGE).map((m) => html`<li class="row"><a class="row-main" href="/memorials/${m.id}">${icon('candle', 'lead')}<span><b>${m.name}</b><span class="meta">${[lifespan(m), m.county && `${m.county} County`].filter(Boolean).join(' · ') || `Shared ${ago(m.created_at)}`}</span></span></a></li>`)}</ul>` : empty('No memorials here.')}
${older(rows.length > PAGE ? `/memorials?before=${rows[PAGE - 1]!.id}` : null)}`)
})

function find(c: C) {
  const m = one(`SELECT m.* FROM memorials m WHERE m.id=@id AND ${memorialVisible}`, { id: idParam(c), me: viewer(c) })
  if (!m) throw notFound('memorial')
  return m
}

function memorialPage(c: C, m: Row, f = new Form()) {
  const u = c.get('user'), tz = u?.timezone ?? 'Africa/Monrovia', path = `/memorials/${m.id}`, owner = one('SELECT * FROM users WHERE id=?', m.owner_id)!
  const after = Number(query(c, 'after')) || 0
  const shown = `k.memorial_id=@id AND k.hidden=0 AND w.status='active' AND ${notBlocked('k.author_id')}`
  const total = count(`SELECT count(*) FROM condolences k JOIN users w ON w.id=k.author_id WHERE ${shown}`, { id: m.id, me: viewer(c) })
  const rows = u ? all(`SELECT k.*, w.name, w.county, w.photo_id FROM condolences k JOIN users w ON w.id=k.author_id WHERE ${shown} AND k.id>@after ORDER BY k.id LIMIT 51`, { id: m.id, me: u.id, after }) : []
  const service = m.service_at || m.place || m.online_url || m.arrangements
  return page(c, { title: `In memory of ${m.name}`, section: 'community', status: f.ok ? 200 : 400, description: [lifespan(m), excerpt(m.body, 120)].filter(Boolean).join('. ') }, html`<article class="detail memorial"><header>${photo(c, m.photo_id, m.name)}<p>In loving memory of</p><h1>${m.name}</h1><p class="meta">${[lifespan(m), m.county && `${m.county} County`].filter(Boolean).join(' · ')}</p></header>
${prose(m.body)}
${service ? html`<h2>Funeral and wake</h2><dl>${m.service_at ? html`<dt>Service</dt><dd>${when(m.service_at, tz)}</dd>${m.timezone !== tz && m.timezone !== 'Africa/Monrovia' ? html`<dt>At the venue</dt><dd>${dateTime(m.service_at, m.timezone)}</dd>` : ''}` : ''}${m.place ? html`<dt>Where</dt><dd>${m.place}</dd>` : ''}</dl>${m.arrangements ? prose(m.arrangements) : ''}
${m.online_url ? (u ? html`<p>${extLink(m.online_url, 'Join online', 'btn quiet')}</p>` : html`<p class="meta">Log in to see the online link.</p>`) : ''}` : ''}
${m.audience === 'everyone' ? share(`${config.publicUrl}${path}`, `In loving memory of ${m.name}`) : html`<p class="meta">Only members can see this page.</p>`}
<h2>Shared by</h2>${u ? trust(owner, shortDate(owner.created_at)) : html`<p>${owner.name}</p>`}<p class="meta">Relationship: ${m.relation}. Before you send money for a funeral, call the family on a number you already know.</p>
${u?.id === m.owner_id ? html`<div class="btns">${linkBtn(`${path}/edit`, 'Edit', 'quiet')}${action(c, `${path}/delete`, 'Delete', 'danger', {}, 'Delete this memorial and every condolence on it?')}</div>` : u ? report('memorial', m.id) : ''}</article>
<section id="condolences"><h2>${total ? plural(total, 'condolence') : 'Condolences'}</h2>
${rows.length ? html`<ul class="comments">${rows.slice(0, 50).map((k) => html`<li id="k${k.id}">${avatar(k as any, 'sm')}<div><p><a href="/people/${k.author_id}"><b>${k.name}</b></a> <span class="meta">${ago(k.created_at)}</span></p>${prose(k.body)}
${k.author_id === u!.id || m.owner_id === u!.id ? action(c, `/condolences/${k.id}/delete`, 'Delete', 'link', {}, 'Delete this message?') : ''}${k.author_id === u!.id ? '' : report('condolence', k.id)}</div></li>`)}</ul>` : u && !after ? html`<p class="meta">Be the first to write to the family.</p>` : ''}
${older(rows.length > 50 ? `${path}?after=${rows[49]!.id}#condolences` : null, 'Show more')}
${u ? html`${problems(f)}${form(c, `${path}/condolences`, html`${area(f, 'body', 'Your message to the family', { rows: 3, max: 1000, draft: `m${m.id}` })}${button('Send condolences')}`)}` : linkBtn(`/login?next=${path}`, 'Log in to send condolences', 'quiet')}</section>`)
}
memorialPublic.get('/memorials/:id{[0-9]+}', (c) => memorialPage(c, find(c)))

memorialRoutes.post('/memorials/:id/condolences', (c) => {
  const u = me(c), m = find(c), f = c.get('form'), body = f.text('body', { label: 'a message', max: 1000 })
  if (!f.ok) return memorialPage(c, m, f)
  limit(`condolences:${u.id}`, 30, DAY)
  const id = insert('condolences', { memorial_id: m.id, author_id: u.id, body, created_at: now() })
  notify(m.owner_id, { icon: 'candle', text: `${u.name} sent condolences for ${m.name}`, url: `/memorials/${m.id}#condolences`, actor: u.id })
  return go(c, `/memorials/${m.id}?after=${id - 1}#condolences`, 'Your message was sent to the family.')
})
memorialRoutes.post('/condolences/:id/delete', (c) => {
  const k = one('SELECT k.*, m.owner_id FROM condolences k JOIN memorials m ON m.id=k.memorial_id WHERE k.id=?', idParam(c)), u = me(c)
  if (!k || (k.author_id !== u.id && k.owner_id !== u.id)) throw notFound('message')
  run('DELETE FROM condolences WHERE id=?', k.id)
  return go(c, `/memorials/${k.memorial_id}#condolences`, 'Message deleted.')
})

function memorialForm(c: C, f: Form, m?: Row) {
  return page(c, { title: m ? 'Edit memorial' : 'Add a memorial', section: 'community', cls: 'narrow', status: f.ok ? 200 : 400 }, html`${head(m ? 'Edit memorial' : 'Add a memorial', '', m ? '' : 'We’re sorry for your loss. Only the name, your relationship and a few words are needed. You can add the rest later.')}${problems(f)}
${form(c, m ? `/memorials/${m.id}/edit` : '/memorials/new', html`${input(f, 'name', 'Their full name', { max: 100 })}${input(f, 'relation', 'Your relationship to them', { max: 60, placeholder: 'Daughter, nephew, friend of the family…' })}
${upload(f, 'photo', 'Photo of them')}<div class="pair">${input(f, 'born', 'Born', { optional: true, max: 40, placeholder: '1941' })}${input(f, 'died', 'Passed away', { optional: true, max: 40, placeholder: '12 December 2026' })}</div>
${countySelect(f, 'county', 'Home county', { empty: 'Not given' })}${area(f, 'body', 'Their life', { max: 6000, rows: 7, draft: m ? '' : 'memorial', hint: 'Who they were, who they leave behind, what you want people to remember.' })}
<fieldset class="field"><legend>Funeral and wake</legend><p class="hint">Leave this empty until the plans are made.</p><div class="pair">${input(f, 'date', 'Date of the service', { type: 'date', optional: true })}${input(f, 'time', 'Time', { type: 'time', optional: true })}</div>
${select(f, 'timezone', 'Where is that time?', TIMEZONES, { optional: true, empty: 'Choose the time zone', hint: 'The local time where the service is held. We show everyone their own time too.' })}${input(f, 'place', 'Where', { optional: true, max: 200 })}${input(f, 'online_url', 'Online link', { optional: true, max: 500, mode: 'url', hint: 'Only members can see it.' })}
${area(f, 'arrangements', 'Other details', { optional: true, max: 1500, rows: 3, hint: 'Wake-keeping, burial, repast, dress colours.' })}</fieldset>
${radios(f, 'audience', 'Who can see this page', [['members', 'Members only'], ['everyone', 'Anyone', 'Choose this to share it on WhatsApp with people who haven’t joined.']])}
${m ? '' : tick(f, 'family', 'I’m family, or the family asked me to share this', 'Announcing a death that didn’t happen gets an account suspended.')}${button(m ? 'Save' : 'Share memorial', 'wide')}`, { upload: true })}`)
}
function read(f: Form) {
  const opt = (name: string, label: string, max: number) => f.text(name, { label, max, optional: true })
  const timezone = f.pick('timezone', TIMEZONES.map((t) => t[0]), 'a time zone', true), date = f.raw('date'), time = f.raw('time').slice(0, 5)
  let service_at: number | null = null
  if (date || time) {
    if (!timezone) f.fail('timezone', 'Choose the time zone where the service is held.')
    service_at = date && time ? zonedToUtc(date, time, timezone || 'UTC') : NaN
    if (Number.isNaN(service_at)) f.fail('date', 'Enter both the date and the time of the service, or leave both empty.')
  }
  return {
    name: f.text('name', { label: 'their name', max: 100, min: 2 }).replace(/\s+/g, ' '), relation: f.text('relation', { label: 'your relationship', max: 60 }),
    born: opt('born', 'this', 40), died: opt('died', 'this', 40), county: f.pick('county', COUNTIES, 'a county', true), body: f.text('body', { label: 'a few words about them', max: 6000 }),
    service_at, timezone: timezone || 'Africa/Monrovia', place: opt('place', 'the place', 200), online_url: f.url('online_url', 'the online link'), arrangements: opt('arrangements', 'the details', 1500),
    audience: f.pick('audience', ['members', 'everyone'], 'who can see this page'),
  }
}
const words = (r: Row) => `${r.body} ${r.county}`
const scope = (r: Row) => (r.audience === 'everyone' ? 'public' : 'member')

memorialRoutes.get('/memorials/new', (c) => memorialForm(c, new Form({ audience: 'members' })))
memorialRoutes.post('/memorials/new', async (c) => {
  const u = me(c), f = c.get('form'), row = read(f)
  if (!f.checked('family')) f.fail('family', 'Confirm that the family wants this shared.')
  const photo_id = await savePhoto(f, 'photo', u, scope(row))
  if (!f.ok) return memorialForm(c, f)
  limit(`memorials:${u.id}`, 3, DAY, 'You can add three memorials a day. Try again tomorrow.')
  const id = insert('memorials', { ...row, photo_id, owner_id: u.id, created_at: now() })
  index('memorial', id, row.name, words(row))
  notifyMany("SELECT other AS id FROM links WHERE me=? AND kind='family'", [u.id], { icon: 'candle', text: `${u.name} shared a memorial for ${row.name}`, url: `/memorials/${id}`, actor: u.id })
  return go(c, `/memorials/${id}`, 'The memorial is shared. Your family has been told.')
})
const owned = (c: C) => { const m = one('SELECT * FROM memorials WHERE id=?', idParam(c)); mustOwn(m, me(c), 'memorial'); return m }
memorialRoutes.get('/memorials/:id/edit', (c) => {
  const m = owned(c)
  return memorialForm(c, new Form({ ...m, timezone: m.service_at ? m.timezone : '', ...(m.service_at && { date: isoDay(m.service_at, m.timezone), time: isoTime(m.service_at, m.timezone) }) }), m)
})
memorialRoutes.post('/memorials/:id/edit', async (c) => {
  const m = owned(c), f = c.get('form'), row = read(f), added = await savePhoto(f, 'photo', me(c), scope(row))
  if (!f.ok) return memorialForm(c, f, m)
  const photo_id = added ?? m.photo_id
  update('memorials', m.id, { ...row, photo_id })
  if (added) dropPhoto(m.photo_id)
  if (photo_id) run('UPDATE media SET scope=? WHERE id=?', scope(row), photo_id)
  index('memorial', m.id, row.name, words(row))
  return go(c, `/memorials/${m.id}`, 'Memorial saved.')
})
memorialRoutes.post('/memorials/:id/delete', (c) => {
  const m = owned(c)
  run('DELETE FROM memorials WHERE id=?', m.id); unindex('memorial', m.id); dropPhoto(m.photo_id)
  return go(c, '/memorials', 'Memorial deleted.')
})
