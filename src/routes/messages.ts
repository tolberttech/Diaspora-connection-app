import { Hono } from 'hono'
import { all, count, insert, one, run, tx, type Row } from '../db.ts'
import { directKey, linkBetween, messageBarrier, notBlocked } from '../lib/access.ts'
import { ago, clock, DAY, dayName, isoDay, MIN, now, excerpt } from '../lib/format.ts'
import { Form, go, idParam, limit, me, notFound, Oops, query, type C, type Env, type User } from '../lib/http.ts'
import { dropPhoto, savePhoto } from '../lib/media.ts'
import { dropVoice, MAX_SECONDS, saveVoice } from '../lib/voice.ts'
import { notify } from '../lib/notify.ts'
import { push } from '../lib/push.ts'
import { randomId } from '../lib/auth.ts'
import { page } from '../views/layout.ts'
import { action, avatar, button, empty, form, head, html, icon, input, linkBtn, older, photo, problems, prose, report, voice } from '../views/ui.ts'

export const messageRoutes = new Hono<Env>()
const PAGE = 30
const wordless = (voiceId: unknown) => (voiceId ? 'Voice note' : 'Photo')

/** Opens the one-to-one conversation with someone, creating it the first time. */
export function openDirect(c: C, other: Row) {
  const u = me(c)
  if (other.id === u.id) return go(c, '/messages')
  const key = directKey(u.id, other.id)
  const found = one('SELECT id FROM conversations WHERE direct_key=?', key)
  if (found) return go(c, `/messages/${found.id}`)
  const barrier = messageBarrier(u, other)
  if (barrier) throw new Oops(403, barrier)
  if (linkBetween(u.id, other.id) === 'none') limit(`newdm:${u.id}`, 20, DAY, "You've started a lot of new conversations today. Try again tomorrow.")
  const id = tx(() => {
    const id = insert('conversations', { kind: 'direct', direct_key: key, last_at: now() })
    for (const user_id of [u.id, other.id]) insert('conversation_members', { conversation_id: id, user_id })
    return id
  })
  return go(c, `/messages/${id}`)
}

export function joinChat(conversationId: number, userId: number) {
  const last = count('SELECT coalesce(max(id),0) FROM messages WHERE conversation_id=?', conversationId)
  run('INSERT OR IGNORE INTO conversation_members (conversation_id, user_id, last_read, joined_after) VALUES (?,?,?,?)', conversationId, userId, last, last)
}

function access(c: C) {
  const u = me(c)
  const v = one(`SELECT v.*, m.last_read, m.joined_after FROM conversations v JOIN conversation_members m ON m.conversation_id=v.id AND m.user_id=? WHERE v.id=?`, u.id, idParam(c))
  if (!v) throw notFound('conversation')
  if (v.kind === 'group' && one('SELECT hidden FROM groups WHERE id=?', v.group_id)?.hidden) throw notFound('conversation')
  return v
}
const otherIn = (v: Row, u: User) => one('SELECT u.* FROM conversation_members m JOIN users u ON u.id=m.user_id WHERE m.conversation_id=? AND m.user_id<>?', v.id, u.id)

messageRoutes.get('/messages', (c) => {
  const u = me(c)
  const rows = all(`SELECT v.*, g.name AS group_name, g.county AS group_county, o.name AS other_name, o.county, o.photo_id,
      l.body, l.voice_id, l.sender_id, l.created_at AS sent_at, s.name AS sender,
      (SELECT count(*) FROM messages x WHERE x.conversation_id=v.id AND x.id>max(m.last_read, m.joined_after) AND x.sender_id<>@me AND x.hidden=0) AS unread
    FROM conversation_members m JOIN conversations v ON v.id=m.conversation_id
    LEFT JOIN groups g ON g.id=v.group_id
    LEFT JOIN users o ON v.kind='direct' AND o.id=(SELECT user_id FROM conversation_members q WHERE q.conversation_id=v.id AND q.user_id<>@me)
    LEFT JOIN messages l ON l.id=(SELECT max(id) FROM messages z WHERE z.conversation_id=v.id AND z.hidden=0 AND z.id>m.joined_after AND ${notBlocked('z.sender_id')})
    LEFT JOIN users s ON s.id=l.sender_id
    WHERE m.user_id=@me AND coalesce(g.hidden,0)=0 AND (v.kind<>'direct' OR (l.id IS NOT NULL AND ${notBlocked('o.id')}))
    ORDER BY coalesce(l.created_at, v.last_at) DESC LIMIT 100`, { me: u.id })
  return page(c, { title: 'Messages', section: 'chat', at: '/messages' }, html`${head('Messages', linkBtn('/messages/new', 'New group chat', 'quiet'))}
${rows.length ? html`<ul class="rows">${rows.map((v) => {
    const title = v.group_name ?? (v.title || v.other_name || 'Former member')
    return html`<li class="row ${v.unread ? 'unread' : ''}"><a class="row-main" href="/messages/${v.id}">${avatar({ name: title, county: v.group_county ?? v.county, photo_id: v.photo_id })}<span><b>${title}</b>
<span class="meta one-line">${v.sender_id ? html`${v.sender_id === u.id ? 'You: ' : v.kind === 'direct' ? '' : v.sender.split(' ')[0] + ': '}${excerpt(v.body, 80) || wordless(v.voice_id)}` : 'No messages yet'}</span></span></a><span class="row-end"><span class="meta">${v.sent_at ? ago(v.sent_at) : ''}</span>${v.unread ? html`<span class="badge">${v.unread}</span>` : ''}</span></li>`
  })}</ul>` : empty('No messages yet. Open someone’s profile to write to them, or start a group chat.', linkBtn('/people/connections', 'Choose someone'))}`)
})

// ---------------------------------------------------------------- group chats among connections
const connectionsOf = (id: number) => all("SELECT u.* FROM links l JOIN users u ON u.id=l.other WHERE l.me=? AND u.status='active' ORDER BY u.name COLLATE NOCASE", id)
const picker = (people: Row[], chosen: string[]) => html`<fieldset class="field"><legend>Who's in it</legend>${people.map((p) =>
  html`<label class="tick"><input type="checkbox" name="who" value="${p.id}" ${chosen.includes(String(p.id)) ? 'checked' : ''}>${avatar(p as any, 'sm')}<span>${p.name}</span></label>`)}</fieldset>`

function newChat(c: C, f: Form) {
  const people = connectionsOf(me(c).id)
  return page(c, { title: 'New group chat', section: 'chat', cls: 'narrow', status: f.ok ? 200 : 400 }, html`${head('New group chat')}${problems(f)}
${people.length ? form(c, '/messages/new', html`${input(f, 'title', 'Name of the chat', { max: 60, placeholder: 'Kollie family' })}${f.errors.who ? html`<p class="err">${f.errors.who}</p>` : ''}${picker(people, f.many('who'))}${button('Start chat', 'wide')}`)
    : empty('Group chats are for people you’re connected with. Add connections first.', linkBtn('/people', 'Find people'))}`)
}
messageRoutes.get('/messages/new', (c) => newChat(c, new Form()))
messageRoutes.post('/messages/new', (c) => {
  const u = me(c), f = c.get('form')
  const title = f.text('title', { label: 'a name', max: 60 })
  const mine = new Set(connectionsOf(u.id).map((p) => p.id))
  const who = [...new Set(f.many('who').map(Number))].filter((id) => mine.has(id))
  if (!who.length) f.fail('who', 'Choose at least one person.')
  if (who.length > 100) f.fail('who', 'A chat can have up to 100 people. Start a group for more.')
  if (!f.ok) return newChat(c, f)
  limit(`newchat:${u.id}`, 10, DAY)
  const id = tx(() => {
    const id = insert('conversations', { kind: 'chat', title, last_at: now() })
    for (const user_id of [u.id, ...who]) insert('conversation_members', { conversation_id: id, user_id })
    return id
  })
  for (const w of who) notify(w, { icon: 'chat', text: `${u.name} added you to “${title}”`, url: `/messages/${id}`, actor: u.id })
  return go(c, `/messages/${id}`)
})

messageRoutes.get('/messages/:id{[0-9]+}/people', (c) => {
  const u = me(c), v = access(c)
  if (v.kind !== 'chat') return go(c, `/messages/${v.id}`)
  const members = all("SELECT u.* FROM conversation_members m JOIN users u ON u.id=m.user_id WHERE m.conversation_id=? AND u.status='active' ORDER BY u.name", v.id)
  const inside = new Set(members.map((m) => m.id))
  const others = connectionsOf(u.id).filter((p) => !inside.has(p.id))
  return page(c, { title: v.title, section: 'chat', cls: 'narrow' }, html`<p><a href="/messages/${v.id}">‹ Back to chat</a></p>${head(v.title, '', `${members.length} people`)}
<ul class="rows">${members.map((p) => html`<li class="row"><a class="row-main" href="/people/${p.id}">${avatar(p as any)}<b>${p.name}</b></a></li>`)}</ul>
${others.length ? html`<h2>Add people</h2><p class="hint">They will only see messages sent after they join.</p>${form(c, `/messages/${v.id}/people`, html`${picker(others, [])}${button('Add')}`)}` : ''}
${action(c, `/messages/${v.id}/leave`, 'Leave chat', 'danger', {}, 'Leave this chat? You won’t see its messages any more.')}`)
})
messageRoutes.post('/messages/:id/people', (c) => {
  const u = me(c), v = access(c)
  if (v.kind !== 'chat') throw notFound()
  const mine = new Set(connectionsOf(u.id).map((p) => p.id))
  const size = count('SELECT count(*) FROM conversation_members WHERE conversation_id=?', v.id)
  const who = [...new Set(c.get('form').many('who').map(Number))].filter((id) => mine.has(id))
  if (size + who.length > 100) throw new Oops(400, 'A chat can have up to 100 people.')
  for (const w of who) { joinChat(v.id, w); notify(w, { icon: 'chat', text: `${u.name} added you to “${v.title}”`, url: `/messages/${v.id}`, actor: u.id }) }
  return go(c, `/messages/${v.id}`)
})
messageRoutes.post('/messages/:id/leave', (c) => {
  const v = access(c)
  if (v.kind !== 'chat') throw new Oops(400, v.kind === 'group' ? 'Leave the group itself to leave its chat.' : 'You can’t leave this conversation, but you can block the person.')
  run('DELETE FROM conversation_members WHERE conversation_id=? AND user_id=?', v.id, me(c).id)
  if (!count('SELECT count(*) FROM conversation_members WHERE conversation_id=?', v.id)) run('DELETE FROM conversations WHERE id=?', v.id)
  return go(c, '/messages', 'You left the chat.')
})

// ---------------------------------------------------------------- a conversation
function load(v: Row, u: User, { after, before = 0 }: { after?: number; before?: number }) {
  const rows = all(`SELECT m.*, u.name FROM messages m JOIN users u ON u.id=m.sender_id
    WHERE m.conversation_id=@id AND m.hidden=0 AND m.id>@after AND ${notBlocked('m.sender_id')} ${before ? 'AND m.id<@before' : ''} ORDER BY m.id ${after !== undefined ? 'ASC' : 'DESC'} LIMIT ${after !== undefined ? 200 : PAGE + 1}`,
    { id: v.id, me: u.id, after: Math.max(after ?? 0, v.joined_after), ...(before && { before }) })
  return after !== undefined ? rows : rows.reverse()
}
const bubble = (c: C, m: Row, u: User, named: boolean) => html`<li class="msg ${m.sender_id === u.id ? 'mine' : ''}" data-id="${m.id}" data-cid="${m.sender_id === u.id ? m.client_id : ''}">${named && m.sender_id !== u.id ? html`<a class="who" href="/people/${m.sender_id}">${m.name}</a>` : ''}${photo(c, m.photo_id, `Photo from ${m.name}`)}${voice(m.voice_id)}${m.body ? prose(m.body) : ''}<span class="meta">${clock(m.created_at, u.timezone)} · ${m.sender_id === u.id ? html`<a class="quiet-link" href="/messages/delete/${m.id}">Delete</a>` : report('message', m.id)}</span></li>`
function bubbles(c: C, rows: Row[], v: Row, u: User, lastDay = '') {
  return rows.map((m) => {
    const day = isoDay(m.created_at, u.timezone), fresh = day !== lastDay
    lastDay = day
    return html`${fresh ? html`<li class="day" data-day="${day}">${day === isoDay(now(), u.timezone) ? 'Today' : dayName(m.created_at, u.timezone)}</li>` : ''}${bubble(c, m, u, v.kind !== 'direct')}`
  })
}
function markRead(v: Row, u: User, rows: Row[]) {
  const last = rows.at(-1)?.id ?? 0
  if (last > v.last_read) run('UPDATE conversation_members SET last_read=? WHERE conversation_id=? AND user_id=?', last, v.id, u.id)
}

messageRoutes.get('/messages/:id{[0-9]+}', (c) => {
  const u = me(c), v = access(c), before = Number(query(c, 'before')) || 0
  let rows = load(v, u, { before })
  const more = rows.length > PAGE
  if (more) rows = rows.slice(1)
  if (!before) markRead(v, u, rows)
  const other = v.kind === 'direct' ? otherIn(v, u) : undefined
  const barrier = v.kind === 'direct' ? messageBarrier(u, other) : ''
  const group = v.kind === 'group' ? one('SELECT * FROM groups WHERE id=?', v.group_id) : undefined
  const title = group?.name ?? (v.title || other?.name || 'Former member')
  const href = group ? `/groups/${group.id}` : other ? `/people/${other.id}` : `/messages/${v.id}/people`
  const stranger = other && linkBetween(u.id, other.id) === 'none'
  return page(c, { title, section: 'chat', cls: 'chat-page', bare: true }, html`<header class="chat-head"><a class="top-btn" href="/messages" aria-label="All messages">${icon('back')}</a>
<a class="row-main" href="${href}">${avatar({ name: title, county: group?.county ?? other?.county, photo_id: other?.photo_id }, 'sm')}<h1>${title}</h1></a></header>
${stranger ? html`<p class="notice">You're not connected with ${other!.name.split(' ')[0]}. Don't send money or codes to someone you haven't confirmed you know.</p>` : ''}
${older(more ? `/messages/${v.id}?before=${rows[0]!.id}` : null, 'Show older messages')}
<ol class="msgs" id="msgs" data-url="/messages/${v.id}" ${before ? 'data-old' : ''} aria-live="polite">${bubbles(c, rows, v, u)}</ol>
${before ? html`<p class="center"><a href="/messages/${v.id}">Go to newest</a></p>` : ''}
${barrier ? html`<p class="notice">${barrier}</p>` : form(c, `/messages/${v.id}`, html`<label class="attach"><span class="vh">Add a photo</span><input type="file" name="photo" accept="image/*" data-shrink>${icon('image')}</label><button type="button" class="attach" id="mic" aria-label="Record a voice note" hidden>${icon('mic')}</button><label class="grow"><span class="vh">Message</span><textarea name="body" rows="1" maxlength="4000" placeholder="Message" data-draft="v${v.id}"></textarea></label><button class="btn send" aria-label="Send">${icon('send')}</button>`, { cls: 'chat-form', upload: true, attrs: html`id="chat"` })}
${barrier ? '' : html`<div class="rec" id="rec" data-max="${MAX_SECONDS}" hidden><button type="button" class="btn quiet">Cancel</button><p role="status"></p><time></time><button type="button" class="btn">Send</button></div>`}`)
})

messageRoutes.get('/messages/:id/new', (c) => {
  const u = me(c), v = access(c), after = Number(query(c, 'after')) || 0
  const rows = load(v, u, { after })
  if (!rows.length) return c.body(null, 204)
  markRead(v, u, rows)
  return c.html(html`${bubbles(c, rows, v, u, query(c, 'day'))}`)
})

messageRoutes.get('/messages/delete/:id', (c) => {
  const m = mineToDelete(c)
  return page(c, { title: 'Delete message', section: 'chat', cls: 'narrow' }, html`${head('Delete this message?', '', 'It disappears for everyone in the chat. Someone may already have read it.')}
<blockquote>${m.body || wordless(m.voice_id)}</blockquote><div class="btns">${action(c, `/messages/delete/${m.id}`, 'Delete for everyone', 'danger')}${linkBtn(`/messages/${m.conversation_id}`, 'Keep it', 'quiet')}</div>`)
})
messageRoutes.post('/messages/delete/:id', (c) => {
  const m = mineToDelete(c)
  run('DELETE FROM messages WHERE id=?', m.id)
  dropPhoto(m.photo_id)
  dropVoice(m.voice_id)
  return go(c, `/messages/${m.conversation_id}`, 'Message deleted.')
})
function mineToDelete(c: C) {
  const m = one('SELECT * FROM messages WHERE id=? AND sender_id=?', idParam(c), me(c).id)
  if (!m) throw notFound('message')
  return m
}

/** One alert per conversation until it's opened, or half an hour passes. */
function alertMembers(v: Row, u: User, what: string) {
  const ids = all(`SELECT m.user_id FROM conversation_members m WHERE m.conversation_id=@v AND m.user_id<>@me AND ${notBlocked('m.user_id')} AND NOT EXISTS (
    SELECT 1 FROM messages x WHERE x.conversation_id=@v AND x.id>max(m.last_read, m.joined_after) AND x.sender_id<>m.user_id AND x.created_at>@since
    AND x.id<(SELECT max(id) FROM messages WHERE conversation_id=@v))`, { v: v.id, me: u.id, since: now() - 30 * MIN }).map((r) => r.user_id)
  const place = v.kind === 'direct' ? '' : ` in ${v.kind === 'group' ? one('SELECT name FROM groups WHERE id=?', v.group_id)!.name : v.title}`
  push(ids, 'messages', { title: `${u.name} sent a ${what}${place}`, url: `/messages/${v.id}` })
}

messageRoutes.post('/messages/:id', async (c) => {
  const u = me(c), v = access(c), f = c.get('form')
  if (v.kind === 'direct') {
    const barrier = messageBarrier(u, otherIn(v, u))
    if (barrier) throw new Oops(403, barrier)
  }
  // Only the script's own sends carry an id. Plain forms are protected by the one-time number every form has.
  const client_id = (c.req.header('x-fetch') && f.raw('client_id').slice(0, 64)) || randomId(9)
  const known = one('SELECT id FROM messages WHERE sender_id=? AND client_id=?', u.id, client_id)
  if (!known) {
    limit(`msg:${u.id}`, 40, MIN)
    const body = f.text('body', { label: 'a message', max: 4000, optional: !!(f.file('photo') || f.file('voice')) })
    const photo_id = await savePhoto(f, 'photo', u, 'post'), voice_id = await saveVoice(f, u)
    if (!f.ok) throw new Oops(400, Object.values(f.errors)[0]!)
    tx(() => {
      insert('messages', { conversation_id: v.id, sender_id: u.id, body, photo_id, voice_id, client_id, created_at: now() })
      run('UPDATE conversations SET last_at=? WHERE id=?', now(), v.id)
    })
    alertMembers(v, u, voice_id ? 'voice note' : 'message')
  }
  if (!c.req.header('x-fetch')) return go(c, `/messages/${v.id}#chat`)
  // Send back everything the page hasn't seen, so a message that arrived just before this one isn't skipped.
  const rows = load(v, u, { after: Number(f.raw('after')) || 0 })
  markRead(v, u, rows)
  return c.html(html`${bubbles(c, rows, v, u, f.raw('day').slice(0, 10))}`)
})
