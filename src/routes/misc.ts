import { Hono } from 'hono'
import { lifespan } from './memorials.ts'
import { readVoice, voiceInfo } from '../lib/voice.ts'
import { config } from '../config.ts'
import { all, one, run, type Row } from '../db.ts'
import { eventVisible, fundraiserVisible, listingVisible, memorialVisible, locationFor, notBlocked, personListed, postVisible } from '../lib/access.ts'
import { ago, dateTime, dayLabel, excerpt, isoDay, now, slug } from '../lib/format.ts'
import { go, me, notFound, query, type Env, type User } from '../lib/http.ts'
import { photoInfo, readPhoto } from '../lib/media.ts'
import { badges } from '../lib/notify.ts'
import { COUNTIES } from '../lib/places.ts'
import { matchQuery, searchJoin, type SearchKind } from '../lib/search.ts'
import { page } from '../views/layout.ts'
import { action, avatar, empty, filters, head, html, icon, linkBtn, searchBox, older } from '../views/ui.ts'
import { stillOpen } from './work.ts'

export const publicRoutes = new Hono<Env>()
export const mediaRoutes = new Hono<Env>()
export const searchRoutes = new Hono<Env>()

publicRoutes.get('/', (c, next) => {
  if (c.get('user')) return next()
  const t = now(), today = isoDay(t, 'Africa/Monrovia')
  const events = all(`SELECT e.* FROM events e WHERE ${eventVisible} AND e.cancelled=0 AND e.ends_at>@t ORDER BY e.starts_at LIMIT 3`, { me: 0, t })
  const opps = all(`SELECT o.* FROM opportunities o WHERE ${listingVisible('o')} AND ${stillOpen} ORDER BY o.id DESC LIMIT 3`, { today })
  const funds = all(`SELECT f.* FROM fundraisers f WHERE ${fundraiserVisible} AND f.status='active' ORDER BY f.id DESC LIMIT 3`)
  const now_ = [
    ...opps.map((o) => ({ href: `/opportunities/${o.id}`, ic: 'work', title: o.title, sub: `${o.org}${o.deadline ? `, apply by ${dayLabel(o.deadline)}` : ''}` })),
    ...events.map((e) => ({ href: `/events/${e.id}`, ic: 'calendar', title: e.title, sub: dateTime(e.starts_at, e.timezone) + (e.place ? `, ${e.place}` : '') })),
    ...funds.map((f) => ({ href: `/fundraisers/${f.id}`, ic: 'give', title: f.title, sub: [f.place, `${f.county} County`].filter(Boolean).join(', ') })),
  ]
  return page(c, { title: config.appName, cls: 'landing' }, html`<section class="hero"><h1>One people, wherever we live.</h1>
<p>Share family news, find work and schools, back projects at home, and keep up with events. For Liberians in all fifteen counties and everywhere abroad.</p>
<div class="btns">${linkBtn('/register', 'Join free')}${linkBtn('/login', 'Log in', 'quiet')}</div>
<p class="meta">Works on any phone. A page uses less data than one photo.</p></section>
<ul class="loom" aria-label="The fifteen counties">${COUNTIES.map((n) => html`<li><span class="cloth c-${slug(n)}"></span><span>${n}</span></li>`)}</ul>
${now_.length ? html`<h2>Happening now</h2><ul class="rows">${now_.map((x) => html`<li class="row"><a class="row-main" href="${x.href}">${icon(x.ic, 'lead')}<span><b>${x.title}</b><span class="meta">${x.sub}</span></span></a></li>`)}</ul>` : ''}
<h2>You stay in control</h2><p>Choose who sees each post: all members, your connections, or family only. Your phone number stays hidden unless you share it. Moderators check every fundraising project before it goes public.</p>`)
})

publicRoutes.get('/rules', (c) => page(c, { title: 'Community rules', cls: 'narrow' }, html`<article class="detail text">${head('Community rules')}
<ol><li><b>Be who you are.</b> Use your real name. Don't pretend to be someone else or invent an organisation.</li>
<li><b>Respect every tribe, faith and party.</b> No threats, bullying, or hate against anyone for their ethnicity, religion, gender, politics or where they live.</li>
<li><b>Be honest about money.</b> Never ask someone to pay to get a job, visa or scholarship. If you raise money, show what you did with it.</li>
<li><b>Share what is true.</b> Check news before you post it. Correct it if you got it wrong. Never announce a death unless you're sure and the family agrees.</li>
<li><b>Protect privacy.</b> Don't post other people's numbers, addresses, documents or photos without asking.</li>
<li><b>Keep children safe.</b> Anything that harms or sexualises a child is removed at once and reported to the authorities.</li></ol>
<h2>What happens when someone breaks a rule</h2><p>Anyone can report a post, message, listing or person. Moderators can hide content and suspend accounts. Every action they take is logged.</p>
<h2>Staying safe with money</h2><ul><li>Call the person on a number you already know before you send anything.</li><li>Look at who has vouched for them.</li><li>Never share a mobile money PIN, a login code or your recovery code.</li></ul></article>`))

publicRoutes.get('/privacy', (c) => page(c, { title: 'Privacy', cls: 'narrow' }, html`<article class="detail text">${head('Privacy notice')}
<h2>What we keep</h2><p>Your name, phone number or email, what you add to your profile, what you post and send, the browser you log in from, and records of donations you pledge.</p>
<h2>Who sees it</h2><ul><li>Posts go only to the audience you pick.</li><li>Your phone number or email is shown to family only, unless you change it. Your home town and county are shown to members.</li><li>Jobs, businesses, events and approved projects can be seen by anyone with the link, including your name.</li><li>Moderators can read posts and messages that someone reports. They have no screen for reading other private messages. A reported item is kept for them until they've reviewed it, even if it or the account behind it is deleted, and is then erased.</li><li>Your birthday is optional, never includes the year, and is shown to family unless you choose all your connections.</li><li>A memorial is for members only unless the person who adds it chooses “Anyone”.</li></ul>
<h2>What we don't do</h2><p>There are no ads and no trackers, and we don't sell data. If you turn on phone alerts, they travel through your browser's alert service (Google, Mozilla, Microsoft or Apple), encrypted, and never include what a message says. If you give an email address, our email provider handles it to deliver codes and security notices. Messages are not end-to-end encrypted: whoever runs this server could technically read them.</p>
<h2>On your phone</h2><p>Pages you visit are saved on your phone so they open without internet. Logging out clears them. Always log out on a shared phone.</p>
<h2>Your choices</h2><p>You can change who sees your details, download your data, or delete your account at any time from the menu.</p></article>`))

// ---------------------------------------------------------------- photos follow the privacy of the thing they're attached to
/** Someone in the chat, or a moderator once the message is reported. */
const heardIn = (col: 'photo_id' | 'voice_id', id: string, u: User) =>
  one(`SELECT 1 FROM messages x JOIN conversation_members q ON q.conversation_id=x.conversation_id AND q.user_id=@me WHERE x.${col}=@id AND x.hidden=0 AND x.id>q.joined_after AND ${notBlocked('x.sender_id')}`, { id, me: u.id })
  || (u.role !== 'member' && one(`SELECT 1 FROM messages x JOIN reports r ON r.kind='message' AND r.ref=x.id WHERE x.${col}=?`, id))
  || (u.role !== 'member' && one(`SELECT 1 FROM reports WHERE status='open' AND ${col}=?`, id))

mediaRoutes.get('/voice/:id', async (c) => {
  const id = c.req.param('id'), v = voiceInfo(id), u = c.get('user')
  if (!v || !u || !heardIn('voice_id', id, u)) throw notFound('voice note')
  const body = await readVoice(v as any).catch(() => { throw notFound('voice note') }), size = body.length
  const headers = { 'Content-Type': `audio/${v.type}`, 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, max-age=604800' }
  // iPhones refuse to play sound unless the server can send it in pieces.
  const m = /^bytes=(\d*)-(\d*)$/.exec(c.req.header('range') ?? '')
  if (!m || (!m[1] && !m[2])) return c.body(body, 200, headers)
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2])), end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1
  if (start > end) return c.body(null, 416, { 'Content-Range': `bytes */${size}` })
  return c.body(new Uint8Array(body.subarray(start, end + 1)), 206, { ...headers, 'Content-Range': `bytes ${start}-${end}/${size}` })
})

mediaRoutes.get('/media/:id', async (c) => {
  const id = c.req.param('id'), m = photoInfo(id), u = c.get('user')
  if (!m) throw notFound('photo')
  if (m.scope !== 'public') {
    if (!u) throw notFound('photo')
    // Moderators also see photos on posts that someone reported.
    const reported = u.role === 'member' ? '0' : "EXISTS (SELECT 1 FROM reports r WHERE r.kind='post' AND r.ref=p.id)"
    const allowed = m.scope === 'member' || m.owner_id === u.id || one(`SELECT 1 FROM posts p WHERE p.photo_id=@id AND (${postVisible} OR ${reported})`, { id, me: u.id })
      || heardIn('photo_id', id, u)
    if (!allowed) throw notFound('photo')
  }
  const body = await readPhoto(id, c.req.query('s') === 'thumb' ? 'thumb' : 'full').catch(() => { throw notFound('photo') })
  return c.body(body, 200, { 'Content-Type': 'image/webp', 'Cache-Control': m.scope === 'public' ? 'public, max-age=31536000, immutable' : 'private, max-age=604800' })
})

// ---------------------------------------------------------------- search and notifications
searchRoutes.get('/search', (c) => {
  const u = me(c), q = query(c, 'q'), match = matchQuery(q), today = isoDay(now(), 'Africa/Monrovia')
  const find = (kind: SearchKind, table: string, a: string, where: string) =>
    all(`SELECT ${a}.* FROM ${table} ${a} JOIN search ON ${searchJoin(kind, a)} WHERE search MATCH @match AND ${where} ORDER BY rank LIMIT 6`, { match, me: u.id, today })
  type Hit = [string, any, string, any]
  const line = ([href, lead, title, sub]: Hit) => html`<li class="row"><a class="row-main" href="${href}">${lead}<span><b>${title}</b><span class="meta">${sub}</span></span></a></li>`
  const sections: [string, string, Row[], (r: Row) => Hit][] = match ? [
    ['People', '/people', find('person', 'users', 'u', personListed), (r) => [`/people/${r.id}`, avatar(r as any), r.name, [r.occupation, locationFor(r, u.id)].filter(Boolean).join(' · ')]],
    ['Jobs and scholarships', '/opportunities', find('opportunity', 'opportunities', 'o', `${listingVisible('o')} AND ${stillOpen}`), (r) => [`/opportunities/${r.id}`, icon('work', 'lead'), r.title, r.org]],
    ['Businesses', '/businesses', find('business', 'businesses', 'b', listingVisible('b')), (r) => [`/businesses/${r.id}`, icon('shop', 'lead'), r.name, `${r.category} · ${r.city}`]],
    ['Groups', '/groups', find('group', 'groups', 'g', 'g.hidden=0'), (r) => [`/groups/${r.id}`, icon('group', 'lead'), r.name, excerpt(r.about, 80)]],
    ['Events', '', find('event', 'events', 'e', eventVisible), (r) => [`/events/${r.id}`, icon('calendar', 'lead'), r.title, dateTime(r.starts_at, u.timezone)]],
    ['Local projects', '/fundraisers', find('fundraiser', 'fundraisers', 'f', fundraiserVisible), (r) => [`/fundraisers/${r.id}`, icon('give', 'lead'), r.title, `${r.place}, ${r.county}`]],
    ['Memorials', '', find('memorial', 'memorials', 'm', memorialVisible), (r) => [`/memorials/${r.id}`, icon('candle', 'lead'), r.name, [lifespan(r), r.county].filter(Boolean).join(' · ')]],
    ['Posts', '', find('post', 'posts', 'p', postVisible), (r) => [`/posts/${r.id}`, icon('comment', 'lead'), excerpt(r.body, 70), ago(r.created_at)]],
  ] : []
  const hits = sections.filter((s) => s[2].length)
  return page(c, { title: q ? `Search: ${q}` : 'Search', at: '/search' }, html`${head('Search')}${filters('/search', searchBox(q, 'People, jobs, events, posts'))}
${hits.length ? hits.map(([title, more, rows, fn]) => html`<h2>${title}</h2><ul class="rows">${rows.slice(0, 5).map((r) => line(fn(r)))}</ul>${rows.length > 5 && more ? html`<p><a href="${more}?q=${encodeURIComponent(q)}">See all</a></p>` : ''}`)
    : empty(match ? html`Nothing found for “${q}”. Try a shorter word or a different spelling.` : 'Search for a name, a skill, a town, a school or a job.')}`)
})

searchRoutes.get('/notifications', (c) => {
  const u = me(c), before = Number(query(c, 'before')) || 0
  const rows = all(`SELECT * FROM notifications WHERE user_id=@me ${before ? 'AND id<@before' : ''} ORDER BY id DESC LIMIT 31`, { me: u.id, ...(before && { before }) })
  const unread = rows.some((n) => !n.read)
  return page(c, { title: 'Notifications', at: '/notifications' }, html`${head('Notifications', unread ? action(c, '/notifications/read', 'Mark all as read') : '')}
${rows.length ? html`<ul class="rows">${rows.slice(0, 30).map((n) => html`<li class="row ${n.read ? '' : 'unread'}"><a class="row-main" href="/notifications/${n.id}">${icon(n.icon, 'lead')}<span>${n.text}<span class="meta">${ago(n.created_at)}</span></span></a></li>`)}</ul>${older(rows.length > 30 ? `/notifications?before=${rows[29]!.id}` : null)}` : empty('Nothing yet. Requests, replies and event changes show up here.')}`)
})
searchRoutes.get('/notifications/:id{[0-9]+}', (c) => {
  const n = one('SELECT * FROM notifications WHERE id=? AND user_id=?', Number(c.req.param('id')), me(c).id)
  if (!n) return go(c, '/notifications')
  run('UPDATE notifications SET read=1 WHERE user_id=? AND url=?', n.user_id, n.url)
  return go(c, n.url)
})
searchRoutes.post('/notifications/read', (c) => {
  run('UPDATE notifications SET read=1 WHERE user_id=?', me(c).id)
  return go(c, '/notifications')
})
searchRoutes.get('/badges', (c) => c.json(badges(me(c).id)))
