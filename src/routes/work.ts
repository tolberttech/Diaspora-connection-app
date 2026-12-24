import { Hono } from 'hono'
import { all, insert, one, run, update, type Row } from '../db.ts'
import { listingVisible, mustOwn } from '../lib/access.ts'
import { config } from '../config.ts'
import { DAY, dayLabel, excerpt, isDate, isoDay, now, shortDate, ago } from '../lib/format.ts'
import { Form, go, idParam, limit, me, notFound, query, type C, type Env } from '../lib/http.ts'
import { dropPhoto, savePhoto } from '../lib/media.ts'
import { BUSINESS_CATEGORIES, COUNTIES, COUNTRIES } from '../lib/places.ts'
import { index, matchQuery, searchJoin, unindex } from '../lib/search.ts'
import { page } from '../views/layout.ts'
import { action, area, button, countrySelect, countySelect, empty, extLink, filters, form, head, html, input, linkBtn, older, photo, pickOne, problems, prose, report, searchBox, select, share, tabs, tick, trust, upload } from '../views/ui.ts'

export const workPublic = new Hono<Env>()
export const workRoutes = new Hono<Env>()
const SIZE = 25
const workTabs = (at: string) => tabs([['/opportunities', 'Jobs & scholarships', at === 'jobs'], ['/businesses', 'Businesses', at === 'biz']])

export const KINDS: [string, string][] = [['job', 'Job'], ['scholarship', 'Scholarship'], ['training', 'Training'], ['volunteer', 'Volunteering']]
const kindName = (k: string) => KINDS.find((x) => x[0] === k)![1]
const today = () => isoDay(now(), 'Africa/Monrovia')
export const stillOpen = `(o.deadline='' OR o.deadline>=@today)`

/** Shown to visitors in place of details that are only for members. */
const joinPrompt = (path: string, what: string) => html`<div class="panel"><p>${what}</p><div class="btns">${linkBtn('/register', 'Join')}${linkBtn(`/login?next=${encodeURIComponent(path)}`, 'Log in', 'quiet')}</div></div>`

function pager(path: string, params: Record<string, string>, offset: number, more: boolean) {
  return older(more ? `${path}?${new URLSearchParams({ ...params, from: String(offset + SIZE) })}` : null, 'Show more')
}

workPublic.get('/opportunities', (c) => {
  const u = c.get('user'), q = query(c, 'q'), kind = query(c, 'kind'), county = query(c, 'county'), offset = Math.max(0, Number(query(c, 'from')) || 0), match = matchQuery(q)
  const rows = all(`SELECT o.* FROM opportunities o ${match ? `JOIN search ON ${searchJoin('opportunity', 'o')}` : ''} WHERE ${listingVisible('o')} AND ${stillOpen} ${match ? 'AND search MATCH @match' : ''}
    ${kind ? 'AND o.kind=@kind' : ''} ${county === 'remote' ? 'AND o.remote=1' : county ? 'AND o.county=@county' : ''} ORDER BY ${match ? 'rank' : 'o.id DESC'} LIMIT ${SIZE + 1} OFFSET @offset`,
    { today: today(), offset, ...(match && { match }), ...(kind && { kind }), ...(county && county !== 'remote' && { county }) })
  return page(c, { title: 'Jobs and scholarships', section: 'work', at: '/opportunities', description: 'Jobs, scholarships, training and volunteering for Liberians at home and abroad.' }, html`${workTabs('jobs')}
${head('Jobs and scholarships', u ? linkBtn('/opportunities/new', 'Share one') : '')}
${filters('/opportunities', html`${searchBox(q, 'Job, school, organisation')}${pickOne('kind', 'Type', KINDS, kind, 'All types')}${pickOne('county', 'Place', [['remote', 'Can be done remotely'], ...COUNTIES.map((x) => [x, x] as [string, string])], county, 'Anywhere')}`)}
${rows.length ? html`<ul class="cards">${rows.slice(0, SIZE).map((o) => html`<li class="card"><a class="cover" href="/opportunities/${o.id}"><span class="tag k-${o.kind}">${kindName(o.kind)}</span><h2>${o.title}</h2></a><p>${o.org}</p>
<p class="meta">${[o.place || (o.county && `${o.county} County`), o.remote && 'Remote', o.pay].filter(Boolean).join(' · ')}</p><p class="meta">${o.deadline ? html`<b>Apply by ${dayLabel(o.deadline)}</b>` : 'No deadline given'}</p></li>`)}</ul>`
    : empty(q || kind || county ? 'Nothing matches those filters.' : 'No open listings yet.', u ? linkBtn('/opportunities/new', 'Share one', 'quiet') : '')}
${pager('/opportunities', { q, kind, county }, offset, rows.length > SIZE)}`)
})

workPublic.get('/opportunities/:id{[0-9]+}', (c) => {
  const u = c.get('user'), o = one(`SELECT o.* FROM opportunities o WHERE o.id=? AND ${listingVisible('o')}`, idParam(c))
  if (!o) throw notFound('listing')
  const owner = one('SELECT * FROM users WHERE id=?', o.owner_id)!, path = `/opportunities/${o.id}`, closed = o.deadline && o.deadline < today()
  return page(c, { title: o.title, section: 'work', description: `${kindName(o.kind)} at ${o.org}. ${excerpt(o.body, 120)}` }, html`<article class="detail"><p><span class="tag k-${o.kind}">${kindName(o.kind)}</span></p><h1>${o.title}</h1><p class="lead">${o.org}</p>
<dl>${o.place || o.county ? html`<dt>Where</dt><dd>${[o.place, o.county && `${o.county} County`].filter(Boolean).join(', ')}${o.remote ? ', or remote' : ''}</dd>` : o.remote ? html`<dt>Where</dt><dd>Remote</dd>` : ''}
${o.pay ? html`<dt>${o.kind === 'scholarship' ? 'Covers' : 'Pay'}</dt><dd>${o.pay}</dd>` : ''}<dt>Deadline</dt><dd>${o.deadline ? dayLabel(o.deadline) : 'None given'}${closed ? ' (closed)' : ''}</dd></dl>
${prose(o.body)}
${closed ? html`<p class="notice">The deadline has passed.</p>` : u ? html`<div class="btns">${o.apply_url ? extLink(o.apply_url, 'Apply on their website', 'btn') : ''}${owner.id !== u.id ? linkBtn(`/people/${owner.id}/message`, 'Message the poster', o.apply_url ? 'quiet' : '') : ''}</div>` : joinPrompt(path, 'Join to apply or message the person who shared this.')}
<p class="notice">A real employer or school won't ask you to pay to apply. If this one does, report it.</p>
${share(config.publicUrl + path, `${kindName(o.kind)}: ${o.title} at ${o.org}`)}
<h2>Shared by</h2>${u ? trust(owner, shortDate(owner.created_at)) : html`<p>${owner.name}</p>`}
<p class="meta">Shared ${ago(o.created_at)}</p>${u?.id === owner.id ? html`<div class="btns">${linkBtn(`${path}/edit`, 'Edit', 'quiet')}${action(c, `${path}/delete`, 'Delete', 'danger', {}, 'Delete this listing?')}</div>` : u ? report('opportunity', o.id) : ''}</article>`)
})

function oppForm(c: C, f: Form, o?: Row) {
  return page(c, { title: o ? 'Edit listing' : 'Share an opportunity', section: 'work', cls: 'narrow', status: f.ok ? 200 : 400 }, html`${head(o ? 'Edit listing' : 'Share an opportunity', '', o ? '' : 'Anyone with the link can see it, so it can travel on WhatsApp.')}${problems(f)}
${form(c, o ? `/opportunities/${o.id}/edit` : '/opportunities/new', html`${select(f, 'kind', 'What is it?', KINDS)}${input(f, 'title', 'Title', { max: 120, placeholder: 'Registered nurse, night shift' })}${input(f, 'org', 'Employer, school or organisation', { max: 120 })}
<div class="pair">${input(f, 'place', 'Town or city', { optional: true, max: 100 })}${countySelect(f, 'county', 'County, if in Liberia', { empty: 'Not in Liberia' })}</div>${tick(f, 'remote', 'Can be done remotely')}
<div class="pair">${input(f, 'pay', 'Pay, or what it covers', { optional: true, max: 80, placeholder: 'US$400 a month' })}${input(f, 'deadline', 'Last day to apply', { optional: true, type: 'date' })}</div>
${area(f, 'body', 'Details and who can apply', { max: 5000, rows: 8, draft: o ? '' : 'opp' })}${input(f, 'apply_url', 'Link to apply', { optional: true, max: 500, mode: 'url', hint: 'If you leave this empty, people message you.' })}
${button(o ? 'Save' : 'Share', 'wide')}`)}`)
}
function readOpp(f: Form) {
  const t = (n: string, label: string, max: number, optional = false) => f.text(n, { label, max, optional })
  const row = {
    kind: f.pick('kind', KINDS.map((k) => k[0]), 'a type'), title: t('title', 'a title', 120), org: t('org', 'who is offering it', 120), place: t('place', 'the town', 100, true),
    county: f.pick('county', COUNTIES, 'a county', true), remote: f.checked('remote'), pay: t('pay', 'the pay', 80, true), deadline: f.raw('deadline'),
    body: t('body', 'the details', 5000), apply_url: f.url('apply_url', 'the link'),
  }
  if (row.deadline && !isDate(row.deadline)) f.fail('deadline', 'Enter the date as year-month-day, for example 2027-03-31.')
  return row
}
const indexOpp = (id: number, o: ReturnType<typeof readOpp>) => index('opportunity', id, o.title, `${o.org} ${kindName(o.kind)} ${o.place} ${o.county} ${o.body}`)

workRoutes.get('/opportunities/new', (c) => oppForm(c, new Form({ kind: query(c, 'kind') || 'job' })))
workRoutes.post('/opportunities/new', (c) => {
  const u = me(c), f = c.get('form'), row = readOpp(f)
  if (row.deadline && row.deadline < today()) f.fail('deadline', 'That date has passed.')
  if (!f.ok) return oppForm(c, f)
  limit(`list:${u.id}`, 15, DAY, "You've added a lot of listings today. Try again tomorrow.")
  const id = insert('opportunities', { ...row, owner_id: u.id, created_at: now() })
  indexOpp(id, row)
  return go(c, `/opportunities/${id}`, 'Shared. Send the link to people it could help.')
})
const mine = (c: C, table: string, what: string) => { const r = one(`SELECT * FROM ${table} WHERE id=?`, idParam(c)); mustOwn(r, me(c), what); return r }
workRoutes.get('/opportunities/:id/edit', (c) => { const o = mine(c, 'opportunities', 'listing'); return oppForm(c, new Form(o), o) })
workRoutes.post('/opportunities/:id/edit', (c) => {
  const o = mine(c, 'opportunities', 'listing'), f = c.get('form'), row = readOpp(f)
  if (!f.ok) return oppForm(c, f, o)
  update('opportunities', o.id, row); indexOpp(o.id, row)
  return go(c, `/opportunities/${o.id}`, 'Saved.')
})
workRoutes.post('/opportunities/:id/delete', (c) => {
  const o = mine(c, 'opportunities', 'listing')
  run('DELETE FROM opportunities WHERE id=?', o.id); unindex('opportunity', o.id)
  return go(c, '/opportunities', 'Listing deleted.')
})

// ---------------------------------------------------------------- businesses
workPublic.get('/businesses', (c) => {
  const u = c.get('user'), q = query(c, 'q'), category = query(c, 'category'), country = query(c, 'country'), offset = Math.max(0, Number(query(c, 'from')) || 0), match = matchQuery(q)
  const rows = all(`SELECT b.* FROM businesses b ${match ? `JOIN search ON ${searchJoin('business', 'b')}` : ''} WHERE ${listingVisible('b')} ${match ? 'AND search MATCH @match' : ''} ${category ? 'AND b.category=@category' : ''} ${country ? 'AND b.country=@country' : ''}
    ORDER BY ${match ? 'rank' : 'b.id DESC'} LIMIT ${SIZE + 1} OFFSET @offset`, { offset, ...(match && { match }), ...(category && { category }), ...(country && { country }) })
  return page(c, { title: 'Businesses', section: 'work', at: '/businesses', description: 'Liberian-owned businesses at home and abroad.' }, html`${workTabs('biz')}${head('Businesses', u ? linkBtn('/businesses/new', 'Add yours') : '')}
${filters('/businesses', html`${searchBox(q, 'Name, product, service')}${pickOne('category', 'Category', BUSINESS_CATEGORIES, category, 'All categories')}${pickOne('country', 'Country', COUNTRIES, country, 'Any country')}`)}
${rows.length ? html`<ul class="cards">${rows.slice(0, SIZE).map((b) => html`<li class="card"><a class="cover" href="/businesses/${b.id}"><h2>${b.name}</h2></a><p class="meta">${b.category} · ${[b.city, b.country].filter(Boolean).join(', ')}</p><p>${excerpt(b.body, 120)}</p>${b.seeking ? html`<p class="seeking"><b>Looking for:</b> ${b.seeking}</p>` : ''}</li>`)}</ul>` : empty(q || category || country ? 'No business matches those filters.' : 'No businesses yet.', u ? linkBtn('/businesses/new', 'Add yours', 'quiet') : '')}
${pager('/businesses', { q, category, country }, offset, rows.length > SIZE)}`)
})
workPublic.get('/businesses/:id{[0-9]+}', (c) => {
  const u = c.get('user'), b = one(`SELECT b.* FROM businesses b WHERE b.id=? AND ${listingVisible('b')}`, idParam(c))
  if (!b) throw notFound('business')
  const owner = one('SELECT * FROM users WHERE id=?', b.owner_id)!, path = `/businesses/${b.id}`
  return page(c, { title: b.name, section: 'work', description: excerpt(b.body, 150) }, html`<article class="detail"><p class="meta">${b.category}</p><h1>${b.name}</h1><p class="lead">${[b.city, b.county && `${b.county} County`, b.country].filter(Boolean).join(', ')}</p>
${photo(c, b.photo_id, b.name)}${prose(b.body)}${b.seeking ? html`<div class="panel"><p><b>Looking for:</b> ${b.seeking}</p></div>` : ''}
<div class="btns">${b.phone ? html`<a class="btn" href="tel:${b.phone.replace(/[^\d+]/g, '')}">Call ${b.phone}</a>` : ''}${b.website ? extLink(b.website, 'Website', 'btn quiet') : ''}${u && u.id !== owner.id ? linkBtn(`/people/${owner.id}/message`, 'Message the owner', 'quiet') : ''}</div>
${u ? '' : joinPrompt(path, 'Join to message the owner.')}
${share(config.publicUrl + path, b.name)}<h2>Run by</h2>${u ? trust(owner, shortDate(owner.created_at)) : html`<p>${owner.name}</p>`}
${u?.id === owner.id ? html`<div class="btns">${linkBtn(`${path}/edit`, 'Edit', 'quiet')}${action(c, `${path}/delete`, 'Delete', 'danger', {}, 'Delete this business?')}</div>` : u ? report('business', b.id) : ''}</article>`)
})
function bizForm(c: C, f: Form, b?: Row) {
  return page(c, { title: b ? 'Edit business' : 'Add your business', section: 'work', cls: 'narrow', status: f.ok ? 200 : 400 }, html`${head(b ? 'Edit business' : 'Add your business', '', b ? '' : 'Anyone with the link can see this page, including the phone number.')}${problems(f)}
${form(c, b ? `/businesses/${b.id}/edit` : '/businesses/new', html`${input(f, 'name', 'Business name', { max: 100 })}${select(f, 'category', 'Category', BUSINESS_CATEGORIES, { empty: 'Choose a category' })}${area(f, 'body', 'What you sell or do', { max: 3000, rows: 6 })}
<div class="pair">${input(f, 'city', 'Town or city', { max: 80 })}${countrySelect(f)}</div>${countySelect(f, 'county', 'County, if in Liberia', { empty: 'Not in Liberia' })}
<div class="pair">${input(f, 'phone', 'Business phone', { optional: true, type: 'tel', max: 30 })}${input(f, 'website', 'Website or page', { optional: true, mode: 'url', max: 500 })}</div>
${input(f, 'seeking', 'Looking for', { optional: true, max: 200, placeholder: 'Suppliers, investors, a partner in the US…', hint: 'Partners, suppliers or customers you want to meet.' })}${upload(f)}${button(b ? 'Save' : 'Add business', 'wide')}`, { upload: true })}`)
}
function readBiz(f: Form) {
  const t = (n: string, label: string, max: number, optional = false) => f.text(n, { label, max, optional })
  const row = {
    name: t('name', 'a name', 100), category: f.pick('category', BUSINESS_CATEGORIES, 'a category'), body: t('body', 'what you do', 3000), city: t('city', 'the town', 80), country: f.pick('country', COUNTRIES, 'a country'),
    county: f.pick('county', COUNTIES, 'a county', true), phone: t('phone', 'the phone number', 30, true), website: f.url('website', 'the website'), seeking: t('seeking', 'this', 200, true),
  }
  if (row.phone && !/^\+?[\d\s()-]{6,}$/.test(row.phone)) f.fail('phone', 'Use only numbers, for example +231 77 000 0000.')
  return row
}
const indexBiz = (id: number, b: ReturnType<typeof readBiz>) => index('business', id, b.name, `${b.category} ${b.body} ${b.city} ${b.county} ${b.country} ${b.seeking}`)
workRoutes.get('/businesses/new', (c) => { const u = me(c); return bizForm(c, new Form({ country: u.country, city: u.city })) })
workRoutes.post('/businesses/new', async (c) => {
  const u = me(c), f = c.get('form'), row = readBiz(f), photo_id = await savePhoto(f, 'photo', u, 'public')
  if (!f.ok) return bizForm(c, f)
  limit(`list:${u.id}`, 15, DAY, "You've added a lot of listings today. Try again tomorrow.")
  const id = insert('businesses', { ...row, photo_id, owner_id: u.id, created_at: now() })
  indexBiz(id, row)
  return go(c, `/businesses/${id}`, 'Your business is listed.')
})
workRoutes.get('/businesses/:id/edit', (c) => { const b = mine(c, 'businesses', 'business'); return bizForm(c, new Form(b), b) })
workRoutes.post('/businesses/:id/edit', async (c) => {
  const b = mine(c, 'businesses', 'business'), f = c.get('form'), row = readBiz(f), photo_id = await savePhoto(f, 'photo', me(c), 'public')
  if (!f.ok) return bizForm(c, f, b)
  update('businesses', b.id, { ...row, photo_id: photo_id ?? b.photo_id }); indexBiz(b.id, row)
  if (photo_id) dropPhoto(b.photo_id)
  return go(c, `/businesses/${b.id}`, 'Saved.')
})
workRoutes.post('/businesses/:id/delete', (c) => {
  const b = mine(c, 'businesses', 'business')
  run('DELETE FROM businesses WHERE id=?', b.id); unindex('business', b.id); dropPhoto(b.photo_id)
  return go(c, '/businesses', 'Business deleted.')
})
