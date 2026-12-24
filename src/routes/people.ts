import { Hono } from 'hono'
import { all, count, insert, one, run, tx, type Row } from '../db.ts'
import { allows, blockedEitherWay, linkBetween, locationFor, messageBarrier, notBlocked, personListed } from '../lib/access.ts'
import { DAY, list, now, plural, shortDate } from '../lib/format.ts'
import { go, idParam, limit, me, notFound, Oops, query, type C, type Env, Form } from '../lib/http.ts'
import { birthdayText } from '../lib/birthdays.ts'
import { notify } from '../lib/notify.ts'
import { COUNTIES, COUNTRIES } from '../lib/places.ts'
import { matchQuery, searchJoin } from '../lib/search.ts'
import { page } from '../views/layout.ts'
import { action, area, avatar, button, cloth, empty, filters, form, head, html, icon, linkBtn, older, personLine, pickOne, prose, report, searchBox, tabs, vouchCount } from '../views/ui.ts'
import { postCard, posts } from './feed.ts'
import { openDirect } from './messages.ts'

export const peopleRoutes = new Hono<Env>()

const peopleTabs = (at: string) => tabs([['/people', 'Find people', at === 'find'], ['/people/connections', 'Connections', at === 'mine'], ['/mentors', 'Mentors', at === 'mentors']])
const SIZE = 30

function subline(u: Row, meId: number) {
  return [u.occupation, locationFor(u, meId) || (u.county && `${u.county} County`)].filter(Boolean).join(' · ')
}

peopleRoutes.get('/people', (c) => {
  const u = me(c), q = query(c, 'q'), county = query(c, 'county'), country = query(c, 'country'), offset = Math.max(0, Number(query(c, 'from')) || 0)
  const match = matchQuery(q)
  // Filtering by country only matches people who let this viewer see their location.
  const rows = all(`SELECT u.* FROM users u ${match ? `JOIN search ON ${searchJoin('person', 'u')}` : ''}
    WHERE ${personListed} AND u.id<>@me ${match ? 'AND search MATCH @match' : ''} ${county ? 'AND u.county=@county' : ''}
    ${country ? `AND u.country=@country AND (u.location_vis='members' OR EXISTS (SELECT 1 FROM links l WHERE l.me=@me AND l.other=u.id AND (u.location_vis='connections' OR (u.location_vis='family' AND l.kind='family'))))` : ''}
    ORDER BY ${match ? 'rank' : 'u.county=@mine DESC, u.id DESC'} LIMIT ${SIZE + 1} OFFSET @offset`,
    { me: u.id, offset, ...(match ? { match } : { mine: u.county || '-' }), ...(county && { county }), ...(country && { country }) })
  const more = rows.length > SIZE
  const qs = new URLSearchParams({ q, county, country, from: String(offset + SIZE) })
  return page(c, { title: 'Find people', section: 'people', at: '/people' }, html`${peopleTabs('find')}<h1 class="vh">Find people</h1>
${filters('/people', html`${searchBox(q, 'Name, skill, school, church')}${pickOne('county', 'Home county', COUNTIES, county, 'Any county')}${pickOne('country', 'Lives in', COUNTRIES, country, 'Any country')}`)}
${rows.length ? html`<ul class="rows">${rows.slice(0, SIZE).map((p) => personLine(p, subline(p, u.id)))}</ul>` : empty(q || county || country ? 'No one matches. Try fewer filters, or a shorter word.' : 'You’re one of the first here. Share the app with family to bring them in.')}
${older(more ? `/people?${qs}` : null, 'Show more')}
<p class="center">Someone missing? <a href="/invite">Invite them</a></p>`)
})

const pair = (a: number, b: number) => [Math.min(a, b), Math.max(a, b)] as const
const connection = (a: number, b: number) => one('SELECT * FROM connections WHERE lo=? AND hi=?', ...pair(a, b))

peopleRoutes.get('/people/connections', (c) => {
  const u = me(c)
  const asks = all(`SELECT u.*, k.ask_kind, k.kind AS link FROM connections k JOIN users u ON u.id=k.ask_by
    WHERE (k.lo=@me OR k.hi=@me) AND k.ask_by IS NOT NULL AND k.ask_by<>@me AND u.status='active' AND ${notBlocked('u.id')} ORDER BY k.created_at DESC`, { me: u.id })
  const mine = all(`SELECT u.*, l.kind AS link FROM links l JOIN users u ON u.id=l.other WHERE l.me=? AND u.status='active' ORDER BY u.name COLLATE NOCASE`, u.id)
  const block = (title: string, rows: Row[]) => rows.length ? html`<h2>${title}</h2><ul class="rows">${rows.map((p) => personLine(p, subline(p, u.id), html`<a class="btn quiet" href="/people/${p.id}/message" aria-label="Message ${p.name}">${icon('chat')}</a>`))}</ul>` : ''
  return page(c, { title: 'Family and connections', section: 'people', at: '/people/connections' }, html`${peopleTabs('mine')}<h1 class="vh">Family and connections</h1>
${asks.length ? html`<h2>Waiting for your answer</h2><ul class="rows">${asks.map((p) => html`<li class="row wrap">${html`<a class="row-main" href="/people/${p.id}">${avatar(p as any)}<span><b>${p.name}</b><span class="meta">${p.ask_kind === 'family' ? 'Says you’re family' : 'Wants to connect'}</span></span></a>`}
<span class="btns">${action(c, `/people/${p.id}/accept`, p.ask_kind === 'family' ? 'Yes, family' : 'Accept', '')}${action(c, `/people/${p.id}/decline`, 'Decline')}</span></li>`)}</ul>` : ''}
${block('Family', mine.filter((p) => p.link === 'family'))}${block('Connections', mine.filter((p) => p.link === 'friend'))}
${!asks.length && !mine.length ? empty('No connections yet. Find family and friends, then send a request.', linkBtn('/people', 'Find people')) : ''}
<div class="btns">${linkBtn('/invite', 'Invite family and friends', 'quiet')}</div>`)
})

function person(c: C) {
  const u = me(c), p = one('SELECT * FROM users WHERE id=?', idParam(c))
  if (!p || p.status !== 'active' || blockedEitherWay(u.id, p.id)) throw notFound('person')
  return p
}

peopleRoutes.get('/people/:id{[0-9]+}', (c) => {
  const u = me(c), p = person(c), self = p.id === u.id
  const link = linkBetween(u.id, p.id), k = connection(u.id, p.id), first = p.name.split(' ')[0]
  const where = locationFor(p, u.id, link)
  const contact = allows(p.contact_vis, link, self)
  const vouches = vouchCount(p.id)
  const iVouched = !!one('SELECT 1 FROM vouches WHERE voucher=? AND user_id=?', u.id, p.id)
  const shared = self ? 0 : count("SELECT count(*) FROM links a JOIN links b ON a.other=b.other JOIN users m ON m.id=a.other AND m.status='active' WHERE a.me=? AND b.me=?", u.id, p.id)
  const before = Number(query(c, 'before')) || 0
  const { rows, next } = posts(u.id, `p.author_id=@author AND p.group_id IS NULL`, { author: p.id }, before)
  const chips = (label: string, s: string) => s ? html`<dt>${label}</dt><dd class="chips">${list(s).map((x) => html`<a href="/people?q=${encodeURIComponent(x)}">${x}</a>`)}</dd>` : ''
  const line = (label: string, v: any) => (v ? html`<dt>${label}</dt><dd>${v}</dd>` : '')
  const asked = k?.ask_by === u.id, asking = k?.ask_by === p.id
  return page(c, { title: p.name, section: 'people' }, html`<section class="profile">${cloth(p.county)}
<div class="profile-top">${avatar(p as any, 'lg')}<div><h1>${p.name}</h1><p>${p.occupation}</p><p class="meta">${[where, link === 'family' ? 'Your family' : link === 'friend' ? 'Connected' : '', shared ? plural(shared, 'shared connection') : ''].filter(Boolean).join(' · ')}</p></div></div>
<div class="btns">${self ? linkBtn('/settings/profile', 'Edit profile', 'quiet') : html`
${asking ? html`${action(c, `/people/${p.id}/accept`, k!.ask_kind === 'family' ? 'Accept as family' : 'Accept request', '')}${action(c, `/people/${p.id}/decline`, 'Decline')}`
    : asked ? action(c, `/people/${p.id}/decline`, 'Cancel request')
      : link === 'none' ? html`${action(c, `/people/${p.id}/connect`, 'Connect', '', { kind: 'friend' })}${action(c, `/people/${p.id}/connect`, 'Add as family', 'quiet', { kind: 'family' })}` : ''}
${messageBarrier(u, p) ? '' : linkBtn(`/people/${p.id}/message`, 'Message', link === 'none' ? 'quiet' : '')}`}</div>
${p.bio ? prose(p.bio) : ''}
<dl>${line('From', [p.hometown, p.county && `${p.county} County`].filter(Boolean).join(', '))}${chips('Skills', p.skills)}${chips('Interests', p.interests)}${chips('Community ties', p.ties)}
${contact ? line(p.phone ? 'Phone' : 'Email', html`<a href="${p.phone ? 'tel:' + p.phone : 'mailto:' + p.email}">${p.phone ?? p.email}</a>`) : ''}
${p.birthday && allows(p.birthday_vis, link, self) ? line('Birthday', birthdayText(p.birthday)) : ''}
${line('Member since', shortDate(p.created_at))}
${line('Trust', html`${vouches ? `${plural(vouches, 'member')} vouched for ${self ? 'you' : first}` : self ? 'No one has vouched for you yet. Ask someone who knows you in person.' : `No one has vouched for ${first} yet`}
${!self && link !== 'none' ? action(c, `/people/${p.id}/vouch`, iVouched ? 'Take back my vouch' : `I know ${first} in person`, 'quiet small', iVouched ? { undo: '1' } : {}) : ''}`)}</dl>
${p.is_mentor ? html`<div class="panel"><p><b>${self ? 'You mentor' : `${first} mentors`}: ${p.mentor_topics}</b></p>${p.mentor_note ? html`<p class="meta">${p.mentor_note}</p>` : ''}${self ? linkBtn('/mentors/requests', 'See requests', 'quiet') : linkBtn(`/mentors/${p.id}/ask`, 'Ask for mentoring', 'quiet')}</div>` : ''}
${self ? '' : html`<details class="more"><summary>More</summary><div class="btns">${link === 'friend' && !asked && !asking ? action(c, `/people/${p.id}/connect`, 'We’re family', 'quiet', { kind: 'family' }) : ''}
${link === 'family' ? action(c, `/people/${p.id}/unfamily`, 'Change to connection') : ''}${link !== 'none' ? action(c, `/people/${p.id}/disconnect`, 'Remove connection', 'quiet', {}, `Remove ${p.name} from your connections?`) : ''}
${action(c, `/people/${p.id}/block`, 'Block', 'danger', {}, `Block ${p.name}? You won't see each other or be able to message.`)}</div>${report('user', p.id, `Report ${first}`)}</details>`}</section>
<h2>Posts</h2>${rows.length ? rows.map((x) => postCard(c, x)) : html`<p class="meta">${self ? 'You haven’t posted yet.' : 'No posts you can see yet.'}</p>`}
${older(next ? `/people/${p.id}?before=${next}` : null)}`)
})

peopleRoutes.post('/people/:id/connect', (c) => {
  const u = me(c), p = person(c), kind = c.get('form').pick('kind', ['friend', 'family'], 'a type')
  if (!kind || p.id === u.id) throw new Oops(400, "That connection isn't possible.")
  const k = connection(u.id, p.id), to = `/people/${p.id}`
  if (k?.kind === kind || k?.ask_by === u.id) return go(c, to)
  // They already asked. Agreeing to the same thing, or less, is a yes.
  if (k?.ask_by === p.id && (k!.ask_kind === kind)) return accept(c, p)
  limit(`connect:${u.id}`, 40, DAY, "You've sent a lot of requests today. Try again tomorrow.")
  run(`INSERT INTO connections (lo, hi, ask_kind, ask_by, created_at) VALUES (?,?,?,?,?)
    ON CONFLICT (lo, hi) DO UPDATE SET ask_kind=excluded.ask_kind, ask_by=excluded.ask_by, created_at=excluded.created_at`, ...pair(u.id, p.id), kind, u.id, now())
  notify(p.id, { icon: 'people', text: kind === 'family' ? `${u.name} says you're family` : `${u.name} wants to connect`, url: '/people/connections', actor: u.id })
  return go(c, to, `Request sent. ${p.name.split(' ')[0]} needs to accept.`)
})
function accept(c: C, p: Row) {
  const u = me(c), k = connection(u.id, p.id)
  if (k?.ask_by !== p.id) throw new Oops(409, 'That request was taken back.')
  run('UPDATE connections SET kind=ask_kind, ask_kind=NULL, ask_by=NULL WHERE lo=? AND hi=?', ...pair(u.id, p.id))
  notify(p.id, { icon: 'people', text: `${u.name} accepted your request`, url: `/people/${u.id}`, actor: u.id })
  return go(c, `/people/${p.id}`, k!.ask_kind === 'family' ? `You and ${p.name} are now family here.` : `You're connected with ${p.name}.`)
}
peopleRoutes.post('/people/:id/accept', (c) => accept(c, person(c)))
peopleRoutes.post('/people/:id/decline', (c) => {
  const u = me(c), p = person(c)
  run("DELETE FROM connections WHERE lo=? AND hi=? AND kind='none'", ...pair(u.id, p.id))
  run('UPDATE connections SET ask_kind=NULL, ask_by=NULL WHERE lo=? AND hi=?', ...pair(u.id, p.id))
  return go(c, '/people/connections', 'Request removed.')
})
peopleRoutes.post('/people/:id/unfamily', (c) => {
  const u = me(c), p = person(c)
  run("UPDATE connections SET kind='friend' WHERE lo=? AND hi=? AND kind='family'", ...pair(u.id, p.id))
  return go(c, `/people/${p.id}`, 'They no longer see your family posts.')
})
function sever(a: number, b: number) {
  run('DELETE FROM connections WHERE lo=? AND hi=?', ...pair(a, b))
  run('DELETE FROM vouches WHERE (voucher=? AND user_id=?) OR (voucher=? AND user_id=?)', a, b, b, a)
}
peopleRoutes.post('/people/:id/disconnect', (c) => {
  const u = me(c), p = person(c)
  sever(u.id, p.id)
  return go(c, `/people/${p.id}`, 'Connection removed.')
})
peopleRoutes.post('/people/:id/block', (c) => {
  const u = me(c), p = person(c)
  if (p.id === u.id) throw new Oops(400, "You can't block yourself.")
  tx(() => {
    sever(u.id, p.id)
    run('INSERT OR IGNORE INTO blocks (blocker, blocked) VALUES (?,?)', u.id, p.id)
    run("UPDATE mentorships SET status='ended' WHERE status IN ('pending','accepted') AND ((mentor_id=? AND mentee_id=?) OR (mentor_id=? AND mentee_id=?))", u.id, p.id, p.id, u.id)
  })
  return go(c, '/people', `${p.name} is blocked. You can undo this in Privacy settings.`)
})
peopleRoutes.post('/people/:id/unblock', (c) => {
  run('DELETE FROM blocks WHERE blocker=? AND blocked=?', me(c).id, idParam(c))
  return go(c, '/settings/privacy', 'Unblocked.')
})
peopleRoutes.post('/people/:id/vouch', (c) => {
  const u = me(c), p = person(c)
  if (c.get('form').raw('undo')) run('DELETE FROM vouches WHERE voucher=? AND user_id=?', u.id, p.id)
  else {
    if (linkBetween(u.id, p.id) === 'none') throw new Oops(403, 'Connect first. You can only vouch for people you know.')
    run('INSERT OR IGNORE INTO vouches (voucher, user_id, created_at) VALUES (?,?,?)', u.id, p.id, now())
    notify(p.id, { icon: 'check', text: `${u.name} vouched for you`, url: `/people/${p.id}`, actor: u.id })
  }
  return go(c, `/people/${p.id}`)
})
peopleRoutes.get('/people/:id/message', (c) => openDirect(c, person(c)))

// ---------------------------------------------------------------- mentoring
peopleRoutes.get('/mentors', (c) => {
  const u = me(c), q = query(c, 'q'), match = matchQuery(q)
  const rows = all(`SELECT u.* FROM users u ${match ? `JOIN search ON ${searchJoin('person', 'u')}` : ''} WHERE ${personListed} AND u.is_mentor=1 AND u.id<>@me ${match ? 'AND search MATCH @match' : ''} ORDER BY ${match ? 'rank' : 'u.id DESC'} LIMIT 60`,
    { me: u.id, ...(match && { match }) })
  return page(c, { title: 'Mentors', section: 'people', at: '/mentors' }, html`${peopleTabs('mentors')}
${head('Mentors', linkBtn('/mentors/requests', 'My requests', 'quiet'), 'People who offered to help with school, work and business.')}
${filters('/mentors', searchBox(q, 'What do you need help with?'))}
${rows.length ? html`<ul class="rows">${rows.map((p) => html`<li class="row">${html`<a class="row-main" href="/people/${p.id}">${avatar(p as any)}<span><b>${p.name}</b><span>${p.mentor_topics}</span><span class="meta">${subline(p, u.id)}</span></span></a>`}${linkBtn(`/mentors/${p.id}/ask`, 'Ask', 'quiet')}</li>`)}</ul>` : empty(q ? 'No mentor matches that yet. Try a broader word.' : 'No mentors yet. You could be the first.')}
${u.is_mentor ? '' : html`<p class="center">Could you help someone? <a href="/settings/profile#f-is_mentor">Offer to mentor</a></p>`}`)
})
function mentor(c: C) {
  const p = person(c)
  if (!p.is_mentor || p.id === me(c).id) throw notFound('mentor')
  return p
}
function askPage(c: C, p: Row, f: Form) {
  return page(c, { title: `Ask ${p.name}`, section: 'people', cls: 'narrow', status: f.ok ? 200 : 400 }, html`${head(`Ask ${p.name} to mentor you`, '', p.mentor_topics)}
${p.mentor_note ? html`<p>${p.mentor_note}</p>` : ''}${form(c, `/mentors/${p.id}/ask`, html`${area(f, 'message', 'What would you like help with?', { max: 1000, rows: 6, hint: 'Say where you are now, what you want to reach, and one thing you need help with first.', draft: `m${p.id}` })}${button('Send request', 'wide')}`)}`)
}
peopleRoutes.get('/mentors/:id{[0-9]+}/ask', (c) => askPage(c, mentor(c), new Form()))
peopleRoutes.post('/mentors/:id{[0-9]+}/ask', (c) => {
  const u = me(c), p = mentor(c), f = c.get('form')
  const message = f.text('message', { label: 'a message', max: 1000, min: 20 })
  if (!f.ok) return askPage(c, p, f)
  limit(`mentor:${u.id}`, 10, DAY, "You've sent several requests today. Give people time to answer.")
  if (one("SELECT 1 FROM mentorships WHERE mentor_id=? AND mentee_id=? AND status IN ('pending','accepted')", p.id, u.id)) return go(c, '/mentors/requests', `You already asked ${p.name}.`)
  insert('mentorships', { mentor_id: p.id, mentee_id: u.id, message, created_at: now() })
  notify(p.id, { icon: 'mentor', text: `${u.name} asked you to be their mentor`, url: '/mentors/requests', actor: u.id })
  return go(c, '/mentors/requests', 'Request sent.')
})
peopleRoutes.get('/mentors/requests', (c) => {
  const u = me(c)
  const rows = all(`SELECT s.*, u.name, u.county, u.photo_id, u.id AS other FROM mentorships s JOIN users u ON u.id=CASE WHEN s.mentor_id=@me THEN s.mentee_id ELSE s.mentor_id END
    WHERE (s.mentor_id=@me OR s.mentee_id=@me) AND u.status='active' AND ${notBlocked('u.id')} ORDER BY s.status='pending' DESC, s.id DESC LIMIT 100`, { me: u.id })
  const label: Record<string, string> = { pending: 'Waiting for an answer', accepted: 'Mentoring now', declined: 'Declined', ended: 'Ended' }
  const card = (r: Row) => {
    const mine = r.mentor_id === u.id
    return html`<li class="card"><a class="row-main" href="/people/${r.other}">${avatar(r as any)}<span><b>${r.name}</b><span class="meta">${mine ? 'Asked you' : 'You asked'} · ${label[r.status]}</span></span></a>${prose(r.message)}
<div class="btns">${mine && r.status === 'pending' ? html`${action(c, `/mentorships/${r.id}/accept`, 'Accept', '')}${action(c, `/mentorships/${r.id}/decline`, 'Decline')}` : ''}
${r.status === 'accepted' ? html`${linkBtn(`/people/${r.other}/message`, 'Message', '')}${action(c, `/mentorships/${r.id}/end`, 'End mentoring', 'quiet', {}, 'End this mentorship?')}` : ''}${!mine && r.status === 'pending' ? action(c, `/mentorships/${r.id}/end`, 'Take back request') : ''}</div></li>`
  }
  return page(c, { title: 'Mentorship requests', section: 'people' }, html`${peopleTabs('mentors')}${head('Mentorship requests')}
${rows.length ? html`<ul class="cards">${rows.map(card)}</ul>` : empty('No requests yet.', linkBtn('/mentors', 'Find a mentor'))}`)
})
peopleRoutes.post('/mentorships/:id/:act{accept|decline|end}', (c) => {
  const u = me(c), act = c.req.param('act'), r = one('SELECT * FROM mentorships WHERE id=?', idParam(c))
  if (!r || (r.mentor_id !== u.id && r.mentee_id !== u.id)) throw notFound('request')
  if (act !== 'end' && (r.mentor_id !== u.id || r.status !== 'pending')) throw new Oops(409, 'This request was already answered.')
  if (act === 'end' && !['pending', 'accepted'].includes(r.status)) return go(c, '/mentors/requests')
  run('UPDATE mentorships SET status=? WHERE id=?', act === 'accept' ? 'accepted' : act === 'decline' ? 'declined' : 'ended', r.id)
  if (act === 'accept') notify(r.mentee_id, { icon: 'mentor', text: `${u.name} agreed to mentor you. Say hello.`, url: `/people/${u.id}/message`, actor: u.id })
  if (act === 'decline') notify(r.mentee_id, { icon: 'mentor', text: `${u.name} can't take on mentoring right now`, url: '/mentors', actor: u.id })
  return go(c, '/mentors/requests', act === 'accept' ? 'Accepted. You can message each other now.' : 'Saved.')
})
