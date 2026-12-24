import { Hono } from 'hono'
import { all, count, insert, one, run, type Row } from '../db.ts'
import { inMyFeed, isGroupMember, membership, notBlocked, postVisible, eventVisible, fundraiserVisible, memorialVisible, activeUser } from '../lib/access.ts'
import { birthdayText, upcomingBirthdays } from '../lib/birthdays.ts'
import { ago, DAY, dateTime, excerpt, HOUR, money, now, plural } from '../lib/format.ts'
import { back, go, idParam, isMod, limit, me, notFound, Oops, query, type C, type Env, Form } from '../lib/http.ts'
import { dropPhoto, savePhoto } from '../lib/media.ts'
import { mailOn } from '../lib/mail.ts'
import { notify, notifyMany } from '../lib/notify.ts'
import { index, unindex } from '../lib/search.ts'
import { page } from '../views/layout.ts'
import { action, area, avatar, button, empty, form, html, icon, linkBtn, older, options, photo, problems, prose, report, tabs, upload } from '../views/ui.ts'

export const feedRoutes = new Hono<Env>()
const PAGE = 15

export const postColumns = `p.*, u.name, u.county, u.photo_id AS avatar_id, u.role, g.name AS group_name,
  (SELECT count(*) FROM likes WHERE post_id=p.id) AS likes,
  EXISTS (SELECT 1 FROM likes WHERE post_id=p.id AND user_id=@me) AS liked,
  (SELECT count(*) FROM comments k WHERE k.post_id=p.id AND k.hidden=0 AND ${activeUser('k.author_id')} AND ${notBlocked('k.author_id')}) AS comments`
export const postFrom = `posts p JOIN users u ON u.id=p.author_id LEFT JOIN groups g ON g.id=p.group_id`

export function posts(meId: number, where: string, params: Row = {}, before = 0) {
  const rows = all(`SELECT ${postColumns} FROM ${postFrom} WHERE ${postVisible} AND ${where} ${before ? 'AND p.id<@before' : ''} ORDER BY p.id DESC LIMIT ${PAGE + 1}`,
    { me: meId, ...params, ...(before ? { before } : {}) })
  const more = rows.length > PAGE
  return { rows: rows.slice(0, PAGE), next: more ? (rows[PAGE - 1]!.id as number) : 0 }
}

const AUDIENCE: Record<string, [string, string]> = {
  members: ['globe', 'All members'], connections: ['people', 'Connections'], family: ['family', 'Family only'], group: ['group', 'Group'],
}

export function likeButton(c: C, p: Row) {
  return form(c, `/posts/${p.id}/like`, html`<button class="act ${p.liked ? 'on' : ''}" aria-pressed="${p.liked ? 'true' : 'false'}">${icon('heart')}<span>${p.likes || ''}</span><span class="vh">${p.liked ? 'Liked' : 'Like'}</span></button>`, { cls: 'inline', attrs: html`data-like` })
}

export function postCard(c: C, p: Row, full = false) {
  const [ic, label] = AUDIENCE[p.audience]!
  const long = !full && p.body.length > 600
  return html`<article class="post ${p.kind === 'announcement' ? 'announce' : ''}" id="p${p.id}">
<header><a class="row-main" href="/people/${p.author_id}">${avatar({ name: p.name, county: p.county, photo_id: p.avatar_id })}<span><b>${p.name}</b>
<span class="meta">${p.group_name ? p.group_name : html`${icon(ic, 'xs')} ${label}`} · ${ago(p.created_at)}${p.edited_at ? ' · edited' : ''}</span></span></a>${p.kind !== 'update' ? html`<span class="tag">${p.kind === 'news' ? 'News' : 'Announcement'}</span>` : ''}</header>
${prose(long ? excerpt(p.body, 500) : p.body)}${long ? html`<p><a href="/posts/${p.id}">Read the rest</a></p>` : ''}
${photo(c, p.photo_id, `Photo from ${p.name}`)}
<footer>${likeButton(c, p)}<a class="act" href="/posts/${p.id}#comments">${icon('comment')}<span>${p.comments || ''}</span><span class="vh">${full ? 'Comments' : 'Open comments'}</span></a><span class="grow"></span>
${p.author_id === me(c).id ? html`<a class="quiet-link" href="/posts/${p.id}/edit">Edit</a>${action(c, `/posts/${p.id}/delete`, 'Delete', 'link', {}, 'Delete this post and its comments?')}` : report('post', p.id)}</footer></article>`
}

export function composer(c: C, f: Form, group?: Row) {
  const u = me(c)
  const opts: [string, string][] = [['members', 'All members'], ['connections', 'My connections'], ['family', 'Family only']]
  const kinds: [string, string][] = [['update', 'Update'], ['news', 'Community news'], ...(isMod(u) && !group ? [['announcement', 'Announcement'] as [string, string]] : [])]
  return form(c, '/posts', html`${problems(f)}
${area(f, 'body', group ? `Write to ${group.name}` : 'Share an update', { rows: 3, max: 5000, draft: group ? `g${group.id}` : 'post' })}
${upload(f)}
<div class="compose-bar">${group ? html`<input type="hidden" name="group_id" value="${group.id}">` : html`<label><span class="vh">Who can see this</span><select name="audience">${options(opts, f.raw('audience') || 'members')}</select></label>`}
<label><span class="vh">Type of post</span><select name="kind">${options(kinds, f.raw('kind') || 'update')}</select></label>${button('Post')}</div>`, { cls: 'composer', upload: true })
}

feedRoutes.get('/', (c) => {
  const u = me(c)
  const view = query(c, 'show')
  const before = Number(query(c, 'before')) || 0
  const where = view === 'family' ? `p.audience='family'` : view === 'news' ? `p.kind IN ('news','announcement')` : inMyFeed
  const { rows, next } = posts(u.id, where, {}, before)
  const first = !before && !view
  const event = first && one(`SELECT e.* FROM events e WHERE ${eventVisible} AND e.cancelled=0 AND e.ends_at>@now ORDER BY e.starts_at LIMIT 1`, { me: u.id, now: now() })
  const project = first && one(`SELECT f.*, (SELECT coalesce(sum(amount_cents),0) FROM donations d WHERE d.fundraiser_id=f.id AND d.status='received') AS raised
    FROM fundraisers f WHERE ${fundraiserVisible} AND f.status='active' ORDER BY f.id DESC LIMIT 1`, { me: u.id })
  const memorial = first && one(`SELECT m.* FROM memorials m WHERE ${memorialVisible} AND m.created_at>@since ORDER BY m.id DESC LIMIT 1`, { me: u.id, since: now() - 7 * DAY })
  const birthdays = first ? upcomingBirthdays(u.id, u.timezone).slice(0, 3) : []
  const unproved = first && mailOn() && u.email && !u.email_verified
  const setup = first && !unproved && (!u.city || !u.skills || !u.ties)
  return page(c, { title: 'Home', section: 'home', at: '/' }, html`<h1 class="vh">Home</h1>
${tabs([['/', 'Everything', !view], ['/?show=family', 'Family', view === 'family'], ['/?show=news', 'News', view === 'news']])}
${before ? '' : html`<details class="compose-wrap"><summary>${avatar(u as any)}<span>Share an update, ${u.name.split(' ')[0]}</span></summary>${composer(c, new Form(view === 'family' ? { audience: 'family' } : {}))}</details>`}
${unproved ? html`<aside class="panel"><p><b>Confirm your email.</b> You’ll need it to reset your password if you forget it.</p>${linkBtn('/settings/email', 'Confirm email', 'quiet')}</aside>` : ''}
${setup ? html`<aside class="panel"><p><b>Help people find you.</b> Add your town, skills, schools and community ties.</p>${linkBtn('/settings/profile', 'Finish your profile', 'quiet')}</aside>` : ''}
${event || project || memorial || birthdays.length ? html`<aside class="panel upcoming" aria-label="Coming up">
${birthdays.map((b) => html`<a href="/people/${b.id}">${icon('cake')}<span><b>${b.inDays ? `${b.name}’s birthday` : `It’s ${b.name}’s birthday today`}</b><span class="meta">${b.inDays === 0 ? 'Send them a message' : b.inDays === 1 ? 'Tomorrow' : birthdayText(b.birthday)}</span></span></a>`)}
${memorial ? html`<a href="/memorials/${memorial.id}">${icon('candle')}<span><b>In memory of ${memorial.name}</b><span class="meta">${memorial.service_at && memorial.service_at > now() ? `Service ${dateTime(memorial.service_at, u.timezone)} your time` : 'Send condolences to the family'}</span></span></a>` : ''}
${event ? html`<a href="/events/${event.id}">${icon('calendar')}<span><b>${event.title}</b><span class="meta">${dateTime(event.starts_at, u.timezone)} your time</span></span></a>` : ''}
${project ? html`<a href="/fundraisers/${project.id}">${icon('give')}<span><b>${project.title}</b><span class="meta">${money(project.raised, project.currency)} of ${money(project.goal_cents, project.currency)} received</span></span></a>` : ''}</aside>` : ''}
${rows.length ? rows.map((p) => postCard(c, p)) : before ? empty('That’s everything.') : view === 'family'
    ? empty('Posts shared with “Family only” show up here. Add relatives as family to start.', linkBtn('/people', 'Find family'))
    : empty('Nothing here yet. Share the first update, or find people you know.', linkBtn('/people', 'Find people'))}
${older(next ? `/?${view ? `show=${view}&` : ''}before=${next}` : null)}`)
})

feedRoutes.post('/posts', async (c) => {
  const u = me(c), f = c.get('form')
  limit(`posts:${u.id}`, 20, HOUR)
  const groupId = Number(f.raw('group_id')) || null
  if (groupId && !isGroupMember(groupId, u.id)) throw new Oops(403, 'Join this group to post in it.')
  if (groupId && one('SELECT hidden FROM groups WHERE id=?', groupId)?.hidden) throw notFound('group')
  const body = f.text('body', { label: 'a message', max: 5000 })
  const audience = groupId ? 'group' : f.pick('audience', ['members', 'connections', 'family'], 'who can see this')
  const kind = f.pick('kind', isMod(u) && !groupId ? ['update', 'news', 'announcement'] : ['update', 'news'], 'a type of post')
  if (kind === 'announcement' && audience !== 'members') f.fail('body', 'Announcements go to all members. Choose “All members”.')
  const photo_id = await savePhoto(f, 'photo', u, 'post')
  if (!f.ok) {
    const group = groupId ? one('SELECT * FROM groups WHERE id=?', groupId) : undefined
    return page(c, { title: 'Share an update', section: 'home', status: 400 }, html`<h1>Share an update</h1>${composer(c, f, group)}`)
  }
  const id = insert('posts', { author_id: u.id, group_id: groupId, kind, audience, body, photo_id, created_at: now() })
  index('post', id, '', body)
  const url = `/posts/${id}`
  if (kind === 'announcement') notifyMany(`SELECT id FROM users WHERE status='active'`, [], { icon: 'bell', text: `Announcement: ${excerpt(body, 80)}`, url, actor: u.id })
  else if (audience === 'family') notifyMany(`SELECT other AS id FROM links WHERE me=? AND kind='family'`, [u.id], { icon: 'family', text: `${u.name} shared a family update`, url, actor: u.id })
  return go(c, groupId ? `/groups/${groupId}` : '/', 'Posted.')
})

function visiblePost(c: C) {
  const p = one(`SELECT ${postColumns} FROM ${postFrom} WHERE p.id=@id AND ${postVisible}`, { me: me(c).id, id: idParam(c) })
  if (!p) throw notFound('post')
  return p
}

feedRoutes.get('/posts/:id', (c) => {
  const u = me(c), p = visiblePost(c)
  const after = Number(query(c, 'after')) || 0
  const rows = all(`SELECT k.*, u.name, u.county, u.photo_id FROM comments k JOIN users u ON u.id=k.author_id
    WHERE k.post_id=@id AND k.hidden=0 AND k.id>@after AND u.status='active' AND ${notBlocked('k.author_id')} ORDER BY k.id LIMIT 51`, { me: u.id, id: p.id, after })
  const more = rows.length > 50
  const canComment = !p.group_id || isGroupMember(p.group_id, u.id)
  return page(c, { title: `Post by ${p.name}`, section: 'home' }, html`<h1 class="vh">Post by ${p.name}</h1>${postCard(c, p, true)}
<section id="comments"><h2>${p.comments ? plural(p.comments, 'comment') : 'Comments'}</h2>
${rows.length ? html`<ul class="comments">${rows.slice(0, 50).map((k) => html`<li id="c${k.id}">${avatar(k as any, 'sm')}<div><p><a href="/people/${k.author_id}"><b>${k.name}</b></a> <span class="meta">${ago(k.created_at)}</span></p>${prose(k.body)}
${k.author_id === u.id || p.author_id === u.id ? action(c, `/comments/${k.id}/delete`, 'Delete', 'link', {}, 'Delete this comment?') : ''}${k.author_id === u.id ? '' : report('comment', k.id)}</div></li>`)}</ul>` : html`<p class="meta">No comments yet.</p>`}
${older(more ? `/posts/${p.id}?after=${rows[49]!.id}#comments` : null, 'Show more comments')}
${canComment ? form(c, `/posts/${p.id}/comments`, html`${area(new Form(), 'body', 'Add a comment', { rows: 2, max: 2000, draft: `c${p.id}` })}${button('Comment')}`) : html`<p class="meta">Join ${p.group_name} to comment.</p>`}</section>`)
})

feedRoutes.post('/posts/:id/comments', (c) => {
  const u = me(c), p = visiblePost(c), f = c.get('form')
  if (p.group_id && !isGroupMember(p.group_id, u.id)) throw new Oops(403, 'Join this group to comment.')
  limit(`comments:${u.id}`, 60, HOUR)
  const body = f.text('body', { label: 'a comment', max: 2000 })
  if (!f.ok) throw new Oops(400, f.errors.body!)
  const id = insert('comments', { post_id: p.id, author_id: u.id, body, created_at: now() })
  notify(p.author_id, { icon: 'comment', text: `${u.name} commented on your post`, url: `/posts/${p.id}#comments`, actor: u.id })
  return go(c, `/posts/${p.id}#c${id}`)
})

feedRoutes.post('/posts/:id/like', (c) => {
  const u = me(c), p = visiblePost(c)
  if (p.liked) run('DELETE FROM likes WHERE post_id=? AND user_id=?', p.id, u.id)
  else {
    run('INSERT OR IGNORE INTO likes (post_id, user_id) VALUES (?,?)', p.id, u.id)
    notify(p.author_id, { icon: 'heart', text: `${u.name} liked your post`, url: `/posts/${p.id}`, actor: u.id })
  }
  if (c.req.header('x-fetch')) return c.json({ liked: !p.liked, likes: count('SELECT count(*) FROM likes WHERE post_id=?', p.id) })
  return go(c, back(c, '/') + `#p${p.id}`)
})

const mine = (c: C) => {
  const p = visiblePost(c)
  if (p.author_id !== me(c).id) throw notFound('post')
  return p
}
const editPage = (c: C, id: number, f: Form) => page(c, { title: 'Edit post', section: 'home', cls: 'narrow', status: f.ok ? 200 : 400 }, html`<h1>Edit post</h1>${problems(f)}
${form(c, `/posts/${id}/edit`, html`${area(f, 'body', 'Your post', { max: 5000, rows: 8, hint: 'It will be marked as edited. Who can see it stays the same.' })}<div class="btns">${button('Save')}${linkBtn(`/posts/${id}`, 'Cancel', 'quiet')}</div>`)}`)
feedRoutes.get('/posts/:id/edit', (c) => { const p = mine(c); return editPage(c, p.id, new Form({ body: p.body })) })
feedRoutes.post('/posts/:id/edit', (c) => {
  const p = mine(c), f = c.get('form'), body = f.text('body', { label: 'a message', max: 5000 })
  if (!f.ok) return editPage(c, p.id, f)
  if (body !== p.body) { run('UPDATE posts SET body=?, edited_at=? WHERE id=?', body, now(), p.id); index('post', p.id, '', body) }
  return go(c, `/posts/${p.id}`, 'Post saved.')
})

feedRoutes.post('/posts/:id/delete', (c) => {
  const u = me(c), p = one('SELECT * FROM posts WHERE id=?', idParam(c))
  const groupAdmin = p?.group_id && membership(p.group_id, u.id)?.role === 'admin'
  if (!p || (p.author_id !== u.id && !groupAdmin)) throw notFound('post')
  run('DELETE FROM posts WHERE id=?', p.id)
  unindex('post', p.id)
  dropPhoto(p.photo_id)
  return go(c, p.group_id ? `/groups/${p.group_id}` : '/', 'Post deleted.')
})

feedRoutes.post('/comments/:id/delete', (c) => {
  const u = me(c)
  const k = one('SELECT k.*, p.author_id AS post_author FROM comments k JOIN posts p ON p.id=k.post_id WHERE k.id=?', idParam(c))
  if (!k || (k.author_id !== u.id && k.post_author !== u.id)) throw notFound('comment')
  run('DELETE FROM comments WHERE id=?', k.id)
  return go(c, `/posts/${k.post_id}#comments`, 'Comment deleted.')
})
