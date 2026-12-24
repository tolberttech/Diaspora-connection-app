import { Hono } from 'hono'
import { all, count, insert, one, run, tx, update, type Row } from '../db.ts'
import { eventVisible, membership, notBlocked } from '../lib/access.ts'
import { DAY, dateTime, excerpt, now, plural } from '../lib/format.ts'
import { Form, go, idParam, limit, me, notFound, Oops, query, type C, type Env } from '../lib/http.ts'
import { notify, notifyMany } from '../lib/notify.ts'
import { COUNTIES } from '../lib/places.ts'
import { index, matchQuery, searchJoin } from '../lib/search.ts'
import { page } from '../views/layout.ts'
import { action, area, avatar, button, cloth, countySelect, empty, filters, form, head, html, icon, input, linkBtn, older, personLine, pickOne, problems, prose, radios, report, searchBox } from '../views/ui.ts'
import { communityTabs } from './events.ts'
import { composer, postCard, posts } from './feed.ts'
import { joinChat } from './messages.ts'

export const groupRoutes = new Hono<Env>()
const memberCount = `(SELECT count(*) FROM group_members m JOIN users mu ON mu.id=m.user_id WHERE m.group_id=g.id AND m.status='active' AND mu.status='active') AS members`

groupRoutes.get('/groups', (c) => {
  const u = me(c), q = query(c, 'q'), county = query(c, 'county'), match = matchQuery(q)
  const mine = q || county ? [] : all(`SELECT g.*, ${memberCount}, gm.status FROM group_members gm JOIN groups g ON g.id=gm.group_id WHERE gm.user_id=? AND g.hidden=0 ORDER BY g.name`, u.id)
  const rows = all(`SELECT g.*, ${memberCount} FROM groups g ${match ? `JOIN search ON ${searchJoin('group', 'g')}` : ''} WHERE g.hidden=0 ${match ? 'AND search MATCH @match' : ''} ${county ? 'AND g.county=@county' : ''}
    ${q || county ? '' : 'AND NOT EXISTS (SELECT 1 FROM group_members x WHERE x.group_id=g.id AND x.user_id=@me)'} ORDER BY members DESC LIMIT 60`, { me: u.id, ...(match && { match }), ...(county && { county }) })
  const line = (g: Row) => html`<li class="row"><a class="row-main" href="/groups/${g.id}">${avatar({ name: g.name, county: g.county })}<span><b>${g.name}</b><span>${excerpt(g.about, 90)}</span><span class="meta">${plural(g.members, 'member')}${g.place ? ` · ${g.place}` : ''}${g.privacy === 'private' ? ' · Private' : ''}${g.status === 'pending' ? ' · Waiting for approval' : ''}</span></span></a></li>`
  return page(c, { title: 'Groups', section: 'community', at: '/groups' }, html`${communityTabs('groups')}${head('Groups', linkBtn('/groups/new', 'Start a group'))}
${filters('/groups', html`${searchBox(q, 'County, school, church, city')}${pickOne('county', 'County', COUNTIES, county, 'Any county')}`)}
${mine.length ? html`<h2>Your groups</h2><ul class="rows">${mine.map(line)}</ul><h2>More groups</h2>` : ''}
${rows.length ? html`<ul class="rows">${rows.map(line)}</ul>` : empty(q || county ? 'No group matches. You could start it.' : 'No other groups yet.', linkBtn('/groups/new', 'Start a group', 'quiet'))}`)
})

function groupForm(c: C, f: Form, g?: Row) {
  return page(c, { title: g ? 'Edit group' : 'Start a group', section: 'community', cls: 'narrow', status: f.ok ? 200 : 400 }, html`${head(g ? 'Edit group' : 'Start a group', '', g ? '' : 'For a county association, school, church, team or family branch. Every group gets its own chat.')}${problems(f)}
${form(c, g ? `/groups/${g.id}/edit` : '/groups/new', html`${input(f, 'name', 'Group name', { max: 80, placeholder: 'Nimba Association of Minnesota' })}${area(f, 'about', 'What is it for?', { max: 1000, rows: 4 })}
<div class="pair">${countySelect(f, 'county', 'County it belongs to', { empty: 'All of Liberia' })}${input(f, 'place', 'Where members are', { optional: true, max: 80, placeholder: 'Minneapolis, or everywhere' })}</div>
${radios(f, 'privacy', 'Who can join', [['open', 'Any member', 'Any member can read posts and join.'], ['private', 'People you approve', 'Others see the name and purpose, not the posts.']])}
${button(g ? 'Save' : 'Create group', 'wide')}`)}`)
}
const readGroup = (f: Form) => ({
  name: f.text('name', { label: 'a name', max: 80, min: 3 }), about: f.text('about', { label: 'what it is for', max: 1000 }),
  county: f.pick('county', COUNTIES, 'a county', true), place: f.text('place', { label: 'the place', max: 80, optional: true }),
  privacy: f.pick('privacy', ['open', 'private'], 'who can join'),
})
groupRoutes.get('/groups/new', (c) => groupForm(c, new Form({ privacy: 'open' })))
groupRoutes.post('/groups/new', (c) => {
  const u = me(c), f = c.get('form'), g = readGroup(f)
  if (!f.ok) return groupForm(c, f)
  limit(`groups:${u.id}`, 5, DAY)
  const id = tx(() => {
    const id = insert('groups', { ...g, owner_id: u.id, created_at: now() })
    insert('group_members', { group_id: id, user_id: u.id, role: 'admin', created_at: now() })
    joinChat(insert('conversations', { kind: 'group', group_id: id, last_at: now() }), u.id)
    index('group', id, g.name, `${g.about} ${g.county} ${g.place}`)
    return id
  })
  return go(c, `/groups/${id}`, 'Group created. Share it to bring people in.')
})

function find(c: C) {
  const g = one(`SELECT g.*, ${memberCount} FROM groups g WHERE g.id=? AND g.hidden=0`, idParam(c))
  if (!g) throw notFound('group')
  return { g, m: membership(g.id, me(c).id) }
}
function adminOnly(c: C) {
  const r = find(c)
  if (r.m?.role !== 'admin') throw new Oops(403, 'Only group admins can do that.')
  return r.g
}

groupRoutes.get('/groups/:id{[0-9]+}', (c) => {
  const u = me(c), { g, m } = find(c), member = m?.status === 'active', admin = m?.role === 'admin'
  const canRead = member || g.privacy === 'open'
  const before = Number(query(c, 'before')) || 0
  const { rows, next } = canRead ? posts(u.id, 'p.group_id=@g', { g: g.id }, before) : { rows: [], next: 0 }
  const events = canRead ? all(`SELECT e.* FROM events e WHERE e.group_id=@g AND ${eventVisible} AND e.cancelled=0 AND e.ends_at>@now ORDER BY e.starts_at LIMIT 3`, { me: u.id, g: g.id, now: now() }) : []
  const chat = member ? one('SELECT id FROM conversations WHERE group_id=?', g.id) : undefined
  const pending = admin ? count("SELECT count(*) FROM group_members WHERE group_id=? AND status='pending'", g.id) : 0
  return page(c, { title: g.name, section: 'community' }, html`<section class="profile">${cloth(g.county)}<h1>${g.name}</h1>
<p class="meta">${plural(g.members, 'member')}${g.place ? ` · ${g.place}` : ''}${g.county ? ` · ${g.county} County` : ''} · ${g.privacy === 'open' ? 'Open group' : 'Private group'}</p>${prose(g.about)}
<div class="btns">${member ? html`${linkBtn(`/messages/${chat?.id}`, html`${icon('chat')} Group chat`)}${linkBtn(`/events/new?group=${g.id}`, 'Add event', 'quiet')}` : m ? html`<span class="tag">Waiting for approval</span>${action(c, `/groups/${g.id}/leave`, 'Take back request')}` : action(c, `/groups/${g.id}/join`, g.privacy === 'open' ? 'Join group' : 'Ask to join', '')}
${canRead ? linkBtn(`/groups/${g.id}/members`, pending ? `Members (${pending} waiting)` : 'Members', 'quiet') : ''}${admin ? linkBtn(`/groups/${g.id}/edit`, 'Edit', 'quiet') : ''}</div>${member ? '' : html`<p>${report('group', g.id)}</p>`}</section>
${events.length ? html`<aside class="panel upcoming">${events.map((e) => html`<a href="/events/${e.id}">${icon('calendar')}<span><b>${e.title}</b><span class="meta">${dateTime(e.starts_at, u.timezone)} your time</span></span></a>`)}</aside>` : ''}
${member && !before ? html`<details class="compose-wrap"><summary>${avatar(u as any)}<span>Write to the group</span></summary>${composer(c, new Form(), g)}</details>` : ''}
${!canRead ? empty('Posts in this group are only for its members.') : rows.length ? rows.map((p) => postCard(c, p)) : empty('No posts yet.')}${older(next ? `/groups/${g.id}?before=${next}` : null)}`)
})
groupRoutes.get('/groups/:id/edit', (c) => { const g = adminOnly(c); return groupForm(c, new Form(g), g) })
groupRoutes.post('/groups/:id/edit', (c) => {
  const g = adminOnly(c), f = c.get('form'), row = readGroup(f)
  if (!f.ok) return groupForm(c, f, g)
  update('groups', g.id, row)
  index('group', g.id, row.name, `${row.about} ${row.county} ${row.place}`)
  return go(c, `/groups/${g.id}`, 'Group saved.')
})
const enterChat = (groupId: number, userId: number) => {
  const chat = one('SELECT id FROM conversations WHERE group_id=?', groupId)
  if (chat) joinChat(chat.id, userId)
}
groupRoutes.post('/groups/:id/join', (c) => {
  const u = me(c), { g, m } = find(c)
  if (m) return go(c, `/groups/${g.id}`)
  const open = g.privacy === 'open'
  tx(() => {
    insert('group_members', { group_id: g.id, user_id: u.id, status: open ? 'active' : 'pending', created_at: now() })
    if (open) enterChat(g.id, u.id)
  })
  if (!open) notifyMany("SELECT user_id AS id FROM group_members WHERE group_id=? AND role='admin'", [g.id], { icon: 'group', text: `${u.name} asked to join ${g.name}`, url: `/groups/${g.id}/members`, actor: u.id })
  return go(c, `/groups/${g.id}`, open ? `Welcome to ${g.name}.` : 'Request sent to the group admins.')
})
function removeMember(groupId: number, userId: number) {
  tx(() => {
    run('DELETE FROM group_members WHERE group_id=? AND user_id=?', groupId, userId)
    run('DELETE FROM conversation_members WHERE user_id=? AND conversation_id=(SELECT id FROM conversations WHERE group_id=?)', userId, groupId)
  })
}
groupRoutes.post('/groups/:id/leave', (c) => {
  const u = me(c), { g, m } = find(c)
  if (m?.role === 'admin' && count("SELECT count(*) FROM group_members WHERE group_id=? AND role='admin'", g.id) === 1) throw new Oops(409, 'You’re the only admin. Make someone else an admin before you leave.')
  removeMember(g.id, u.id)
  return go(c, `/groups/${g.id}`, m?.status === 'active' ? 'You left the group.' : 'Request taken back.')
})
groupRoutes.get('/groups/:id/members', (c) => {
  const u = me(c), { g, m } = find(c), admin = m?.role === 'admin'
  if (g.privacy === 'private' && m?.status !== 'active') throw new Oops(403, 'Only members can see who is in this group.')
  const rows = all(`SELECT u.*, m.role AS group_role, m.status AS state FROM group_members m JOIN users u ON u.id=m.user_id WHERE m.group_id=@g AND u.status='active' AND ${notBlocked('u.id')} ORDER BY m.role='admin' DESC, u.name COLLATE NOCASE LIMIT 500`, { g: g.id, me: u.id })
  const waiting = admin ? rows.filter((r) => r.state === 'pending') : []
  const set = (r: Row, act: string, label: string, cls = 'quiet small', confirm = '') => action(c, `/groups/${g.id}/members`, label, cls, { user: String(r.id), act }, confirm)
  return page(c, { title: 'Members', section: 'community' }, html`<p><a href="/groups/${g.id}">‹ ${g.name}</a></p>${head('Members')}
${waiting.length ? html`<h2>Asking to join</h2><ul class="rows">${waiting.map((r) => personLine({ ...r, role: '' }, r.occupation, html`<span class="btns">${set(r, 'approve', 'Approve', 'small')}${set(r, 'remove', 'Decline')}</span>`))}</ul><h2>In the group</h2>` : ''}
<ul class="rows">${rows.filter((r) => r.state === 'active').map((r) => personLine({ ...r, role: '' }, r.group_role === 'admin' ? 'Group admin' : r.occupation, admin && r.id !== u.id ? html`<span class="btns">${r.group_role === 'admin' ? '' : set(r, 'admin', 'Make admin', 'quiet small', `Make ${r.name} an admin? They can remove posts and members.`)}${r.group_role === 'admin' ? '' : set(r, 'remove', 'Remove', 'quiet small', `Remove ${r.name} from the group?`)}</span>` : ''))}</ul>
${m ? action(c, `/groups/${g.id}/leave`, 'Leave group', 'danger', {}, `Leave ${g.name}?`) : ''}`)
})
groupRoutes.post('/groups/:id/members', (c) => {
  const g = adminOnly(c), f = c.get('form'), userId = Number(f.raw('user')), act = f.pick('act', ['approve', 'remove', 'admin'], 'an action')
  const target = membership(g.id, userId)
  if (!target || !act) throw notFound('member')
  if (act === 'remove') {
    if (target.role === 'admin') throw new Oops(403, "You can't remove another admin.")
    removeMember(g.id, userId)
  } else if (act === 'approve') {
    run("UPDATE group_members SET status='active' WHERE group_id=? AND user_id=?", g.id, userId)
    enterChat(g.id, userId)
    notify(userId, { icon: 'group', text: `You're now a member of ${g.name}`, url: `/groups/${g.id}`, actor: me(c).id })
  } else {
    if (target.status !== 'active') throw new Oops(409, 'Approve them first.')
    run("UPDATE group_members SET role='admin' WHERE group_id=? AND user_id=?", g.id, userId)
    notify(userId, { icon: 'group', text: `You're now an admin of ${g.name}`, url: `/groups/${g.id}`, actor: me(c).id })
  }
  return go(c, `/groups/${g.id}/members`, 'Done.')
})
