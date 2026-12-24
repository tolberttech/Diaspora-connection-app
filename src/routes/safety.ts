import { Hono } from 'hono'
import { all, count, insert, one, run, tx, update, type Row } from '../db.ts'
import { eventVisible, fundraiserVisible, listingVisible, memorialVisible, notBlocked, postVisible } from '../lib/access.ts'
import { ago, DAY, excerpt, money, now, plural, shortDate } from '../lib/format.ts'
import { Form, go, idParam, limit, me, notFound, Oops, query, type C, type Env, type User } from '../lib/http.ts'
import { dropPhoto } from '../lib/media.ts'
import { dropVoice } from '../lib/voice.ts'
import { notifyMany } from '../lib/notify.ts'
import { matchQuery, searchJoin } from '../lib/search.ts'
import { page } from '../views/layout.ts'
import { action, area, avatar, button, empty, extLink, filters, form, head, html, photo, problems, prose, radios, searchBox, tabs, trust, voice } from '../views/ui.ts'
import { fingerprint, review } from './fundraisers.ts'

export const safetyRoutes = new Hono<Env>()
export const modRoutes = new Hono<Env>()

/** Everything that can be reported: where it lives, who wrote it, its text, and whether this viewer can see it at all. */
type Target = { label: string; table: string; owner: string; text: string; url: (r: Row) => string; visible: string }
const TARGETS: Record<string, Target> = {
  user: { label: 'person', table: 'users', owner: 'id', text: "t.name || '. ' || t.bio", url: (r) => `/people/${r.id}`, visible: "SELECT 1 FROM users u WHERE u.id=@id AND u.status='active'" },
  post: { label: 'post', table: 'posts', owner: 'author_id', text: 't.body', url: (r) => `/posts/${r.id}`, visible: `SELECT 1 FROM posts p WHERE p.id=@id AND ${postVisible}` },
  comment: { label: 'comment', table: 'comments', owner: 'author_id', text: 't.body', url: (r) => `/posts/${r.post_id}`, visible: `SELECT 1 FROM comments k JOIN posts p ON p.id=k.post_id WHERE k.id=@id AND k.hidden=0 AND ${postVisible}` },
  message: { label: 'message', table: 'messages', owner: 'sender_id', text: 't.body', url: () => '', visible: 'SELECT 1 FROM messages m JOIN conversation_members q ON q.conversation_id=m.conversation_id AND q.user_id=@me WHERE m.id=@id AND m.id>q.joined_after' },
  group: { label: 'group', table: 'groups', owner: 'owner_id', text: "t.name || '. ' || t.about", url: (r) => `/groups/${r.id}`, visible: 'SELECT 1 FROM groups WHERE id=@id AND hidden=0' },
  opportunity: { label: 'listing', table: 'opportunities', owner: 'owner_id', text: "t.title || ' at ' || t.org || '. ' || t.body", url: (r) => `/opportunities/${r.id}`, visible: `SELECT 1 FROM opportunities o WHERE o.id=@id AND ${listingVisible('o')}` },
  business: { label: 'business', table: 'businesses', owner: 'owner_id', text: "t.name || '. ' || t.body", url: (r) => `/businesses/${r.id}`, visible: `SELECT 1 FROM businesses b WHERE b.id=@id AND ${listingVisible('b')}` },
  event: { label: 'event', table: 'events', owner: 'owner_id', text: "t.title || '. ' || t.body", url: (r) => `/events/${r.id}`, visible: `SELECT 1 FROM events e WHERE e.id=@id AND ${eventVisible}` },
  fundraiser: { label: 'project', table: 'fundraisers', owner: 'owner_id', text: "t.title || '. ' || t.body", url: (r) => `/fundraisers/${r.id}`, visible: `SELECT 1 FROM fundraisers f WHERE f.id=@id AND ${fundraiserVisible}` },
  memorial: { label: 'memorial', table: 'memorials', owner: 'owner_id', text: "t.name || '. ' || t.body || ' ' || t.arrangements", url: (r) => `/memorials/${r.id}`, visible: `SELECT 1 FROM memorials m WHERE m.id=@id AND ${memorialVisible}` },
  condolence: { label: 'condolence', table: 'condolences', owner: 'author_id', text: 't.body', url: (r) => `/memorials/${r.memorial_id}`, visible: `SELECT 1 FROM condolences k JOIN memorials m ON m.id=k.memorial_id WHERE k.id=@id AND k.hidden=0 AND ${notBlocked('k.author_id')} AND ${memorialVisible}` },
}
const load = (kind: string, id: number) => {
  const t = Object.hasOwn(TARGETS, kind) ? TARGETS[kind]! : undefined
  const row = t && one(`SELECT t.*, ${t.text} AS excerpt_text, t.${t.owner} AS by_id FROM ${t.table} t WHERE t.id=?`, id)
  return t && row ? { t, row } : undefined
}

const words = (r: Row) => excerpt(r.excerpt_text, 600) || (r.voice_id ? 'Voice note' : '')
const REASONS: [string, string][] = [['scam', 'Scam or asking for money dishonestly'], ['harm', 'Threats, bullying or hate'], ['false', 'False or misleading'], ['private', 'Shares private information'], ['fake', 'Pretending to be someone else'], ['child', 'Puts a child at risk'], ['other', 'Something else']]

function reportPage(c: C, f: Form) {
  const kind = f.raw('kind'), id = Number(f.raw('id')) || 0
  const target = load(kind, id)
  if (!target || !one(target.t.visible, { me: me(c).id, id })) throw notFound('item')
  return page(c, { title: 'Report', cls: 'narrow', status: f.ok ? 200 : 400 }, html`${head(`Report this ${target.t.label}`, '', 'Moderators read every report. We don’t tell the person who reported them.')}
<blockquote>${excerpt(target.row.excerpt_text, 200)}</blockquote>${problems(f)}
${form(c, '/report', html`<input type="hidden" name="kind" value="${kind}"><input type="hidden" name="id" value="${id}">${radios(f, 'reason', 'What’s wrong?', REASONS)}${area(f, 'note', 'Anything else we should know', { optional: true, max: 1000, rows: 3 })}${button('Send report', 'wide')}`)}
${target.row.by_id && target.row.by_id !== me(c).id ? html`<p class="meta">You can also <a href="/people/${target.row.by_id}">block this person</a> from their profile, under More.</p>` : ''}`)
}
safetyRoutes.get('/report', (c) => reportPage(c, new Form({ kind: query(c, 'kind'), id: query(c, 'id') })))
safetyRoutes.post('/report', (c) => {
  const u = me(c), f = c.get('form'), kind = f.raw('kind'), id = Number(f.raw('id')) || 0
  const reason = f.pick('reason', REASONS.map((r) => r[0]), 'what’s wrong'), note = f.text('note', { label: 'your note', max: 1000, optional: true })
  const target = load(kind, id)
  if (!target || !one(target.t.visible, { me: u.id, id })) throw notFound('item')
  if (!f.ok) return reportPage(c, f)
  limit(`report:${u.id}`, 20, DAY)
  run("INSERT INTO reports (reporter_id, kind, ref, reason, note, created_at, snapshot, by_id, photo_id, voice_id) VALUES (?,?,?,?,?,?,?,?,?,?) ON CONFLICT (reporter_id, kind, ref) DO UPDATE SET reason=excluded.reason, note=excluded.note, status='open', created_at=excluded.created_at, snapshot=iif(reports.status='open', reports.snapshot, excluded.snapshot), photo_id=iif(reports.status='open', reports.photo_id, excluded.photo_id), voice_id=iif(reports.status='open', reports.voice_id, excluded.voice_id)", u.id, kind, id, reason, note, now(), words(target.row), target.row.by_id, target.row.photo_id ?? null, target.row.voice_id ?? null)
  notifyMany("SELECT id FROM users WHERE role<>'member' AND status='active'", [], { icon: 'flag', text: `New report about a ${target.t.label}`, url: '/mod', actor: null })
  return go(c, '/', 'Report sent. A moderator will look at it. Thank you for keeping people safe.')
})

// ---------------------------------------------------------------- moderators
const log = (actor: User, what: string, target: string, note = '') => insert('audit_log', { actor_id: actor.id, action: what, target, note, created_at: now() })
const modTabs = (at: string) => {
  const reports = count("SELECT count(DISTINCT kind || ref) FROM reports WHERE status='open'"), projects = count("SELECT count(*) FROM fundraisers WHERE status='pending' AND hidden=0")
  return tabs([['/mod', `Reports${reports ? ` (${reports})` : ''}`, at === 'reports'], ['/mod/projects', `Projects${projects ? ` (${projects})` : ''}`, at === 'projects'], ['/mod/members', 'Members', at === 'members'], ['/mod/log', 'Log', at === 'log']])
}

const reasons = (g: Row) => g.reasons.split(',').map((r: string) => html`<span class="tag red">${REASONS.find((k) => k[0] === r)?.[1] ?? r}</span> `)
modRoutes.get('/mod', (c) => {
  const groups = all(`SELECT kind, ref, count(*) AS n, group_concat(DISTINCT reason) AS reasons, max(created_at) AS latest FROM reports WHERE status='open' GROUP BY kind, ref ORDER BY max(reason='child') DESC, n DESC, latest DESC LIMIT 100`)
  return page(c, { title: 'Moderation', at: '/mod' }, html`${modTabs('reports')}${head('Reports')}${groups.length ? html`<ul class="cards">${groups.map((g) => {
    const x = load(g.kind, g.ref), by = x?.row.by_id ? one('SELECT * FROM users WHERE id=?', x.row.by_id) : undefined
    const notes = all("SELECT note FROM reports WHERE kind=? AND ref=? AND status='open' AND note<>''", g.kind, g.ref)
    const act = (a: string, label: string, cls = 'quiet', confirm = '') => action(c, '/mod/act', label, cls, { kind: g.kind, id: String(g.ref), act: a }, confirm)
    const first = one("SELECT snapshot, by_id, photo_id, voice_id FROM reports WHERE kind=? AND ref=? AND status='open' ORDER BY id LIMIT 1", g.kind, g.ref)!
    if (!x) {
      const author = first.by_id ? one('SELECT * FROM users WHERE id=?', first.by_id) : undefined
      return html`<li class="card"><p><b>Deleted by its author after it was reported.</b> It’s kept here until you decide, then erased.</p><p>${reasons(g)}</p><blockquote>${first.snapshot || 'Photo'}</blockquote>${photo(c, first.photo_id, 'Reported photo')}${voice(first.voice_id)}${notes.map((n) => html`<p class="meta">Reporter: “${n.note}”</p>`)}${author ? html`<p>By <a href="/mod/members?q=${encodeURIComponent(author.name)}">${author.name}</a>${author.status === 'suspended' ? ' (suspended)' : ''}</p>` : html`<p class="meta">They have deleted their account.</p>`}
<div class="btns">${author && author.role === 'member' && author.status === 'active' ? act('suspend', 'Suspend them and erase it', 'danger', `Suspend ${author.name}? They’ll be logged out and everything they posted will be hidden.`) : ''}${act('dismiss', 'Erase it')}</div></li>`
    }
    const changed = first.snapshot && first.snapshot !== words(x.row)
    return html`<li class="card"><p><b>${plural(g.n, 'report')} about a ${x.t.label}</b> <span class="meta">${ago(g.latest)}</span></p><p>${reasons(g)}</p>
<blockquote>${words(x.row)}</blockquote>${changed ? html`<p class="meta"><b>Edited since the report.</b> It first said:</p><blockquote>${first.snapshot}</blockquote>` : ''}${x.row.photo_id && g.kind !== 'user' ? photo(c, x.row.photo_id, 'Reported photo') : ''}${voice(x.row.voice_id)}${first.photo_id && first.photo_id !== x.row.photo_id ? html`<p class="meta"><b>The photo was changed or removed.</b> It was:</p>${photo(c, first.photo_id, 'Reported photo')}` : ''}${notes.map((n) => html`<p class="meta">Reporter: “${n.note}”</p>`)}${by ? html`<p>By <a href="/mod/members?q=${encodeURIComponent(by.name)}">${by.name}</a>${by.status === 'suspended' ? ' (suspended)' : ''}</p>` : ''}
<div class="btns">${g.kind === 'user' ? '' : act('hide', 'Hide it', '')}${by && by.role === 'member' && by.status === 'active' ? act('suspend', g.kind === 'user' ? 'Suspend' : 'Hide it and suspend them', 'danger', `Suspend ${by.name}? They’ll be logged out and everything they posted will be hidden.`) : ''}${act('dismiss', 'Nothing wrong')}</div></li>`
  })}</ul>` : empty('No open reports.')}`)
})

function suspend(actor: User, target: Row | undefined) {
  if (!target) throw notFound('member')
  if (target.id === actor.id) throw new Oops(403, "You can't suspend yourself.")
  if (target.role !== 'member') throw new Oops(403, 'Remove their moderator role first.')
  update('users', target.id, { status: 'suspended' })
  run('DELETE FROM sessions WHERE user_id=?', target.id)
  log(actor, 'Suspended', target.name)
}
modRoutes.post('/mod/act', (c) => {
  const u = me(c), f = c.get('form'), kind = f.raw('kind'), id = Number(f.raw('id')), act = f.pick('act', ['hide', 'suspend', 'dismiss'], 'an action')
  if (!act) throw new Oops(400, f.errors.act!)
  const x = load(kind, id), open = all("SELECT * FROM reports WHERE kind=? AND ref=? AND status='open'", kind, id)
  tx(() => {
    if (!x && act !== 'dismiss') {
      if (act !== 'suspend' || !open[0]?.by_id) throw notFound('item')
      suspend(u, one('SELECT * FROM users WHERE id=?', open[0].by_id))
    } else if (x && act !== 'dismiss') {
      if (act === 'suspend') suspend(u, one('SELECT * FROM users WHERE id=?', x.row.by_id))
      if (kind !== 'user') {
        run(`UPDATE ${x.t.table} SET hidden=1 WHERE id=?`, id)
        log(u, `Hid a ${x.t.label}`, `${kind} ${id}`, excerpt(x.row.excerpt_text, 200))
      }
    } else log(u, 'Dismissed reports', `${kind} ${id}`)
    run("UPDATE reports SET status=? WHERE kind=? AND ref=? AND status='open'", act === 'dismiss' ? 'dismissed' : 'actioned', kind, id)
    // The original is gone, so nothing about it is kept after the decision.
    if (!x) run('DELETE FROM reports WHERE kind=? AND ref=?', kind, id)
  })
  for (const r of open) {
    if (r.photo_id && r.photo_id !== x?.row.photo_id) dropPhoto(r.photo_id)
    if (r.voice_id && r.voice_id !== x?.row.voice_id) dropVoice(r.voice_id)
  }
  return go(c, '/mod', !x ? 'Done. What was kept is erased.' : act === 'dismiss' ? 'Reports cleared.' : 'Done. It’s hidden from everyone.')
})
modRoutes.post('/mod/restore/:id', (c) => {
  const u = me(c), entry = one("SELECT * FROM audit_log WHERE id=? AND action LIKE 'Hid a %'", idParam(c))
  const [kind, id] = String(entry?.target ?? '').split(' '), t = kind && TARGETS[kind]
  if (!t || kind === 'user') throw notFound('entry')
  run(`UPDATE ${t.table} SET hidden=0 WHERE id=?`, Number(id))
  log(u, `Restored a ${t.label}`, entry!.target)
  return go(c, '/mod/log', 'Restored.')
})

modRoutes.get('/mod/projects', (c) => {
  const u = me(c), rows = all("SELECT * FROM fundraisers WHERE status='pending' AND hidden=0 ORDER BY id")
  return page(c, { title: 'Projects to review', at: '/mod' }, html`${modTabs('projects')}${head('Projects to review', '', 'Confirm the organiser is real and the account is theirs, ideally by calling someone in the community, before you approve.')}
${rows.length ? html`<ul class="cards">${rows.map((p) => {
    const owner = one('SELECT * FROM users WHERE id=?', p.owner_id), before = count('SELECT count(*) FROM donations WHERE fundraiser_id=?', p.id)
    return html`<li class="card"><h2><a href="/fundraisers/${p.id}">${p.title}</a></h2><p class="meta">${p.place}, ${p.county} · Goal ${money(p.goal_cents, p.currency)}${before ? ` · Edited after ${plural(before, 'pledge')}. Check the payment details again.` : ''}</p>${prose(p.body)}${photo(c, p.photo_id, p.title)}
<dl><dt>Account name</dt><dd>${p.account_name}</dd>${p.orange ? html`<dt>Orange Money</dt><dd>${p.orange}</dd>` : ''}${p.mtn ? html`<dt>MTN MoMo</dt><dd>${p.mtn}</dd>` : ''}${p.bank ? html`<dt>Bank</dt><dd class="prose">${p.bank}</dd>` : ''}${p.pay_url ? html`<dt>Link</dt><dd>${extLink(p.pay_url, p.pay_url)}</dd>` : ''}</dl>${trust(owner, owner ? shortDate(owner.created_at) : '')}
${p.owner_id === u.id ? html`<p class="notice">Someone else on the team has to review your own project.</p>` : form(c, `/mod/projects/${p.id}`, html`<input type="hidden" name="seen" value="${fingerprint(p)}">${area(new Form(), 'note', 'What needs to change', { optional: true, max: 500, rows: 2, hint: 'The organiser sees this if you send it back.' })}<div class="btns"><button class="btn" name="act" value="approve">Approve</button><button class="btn quiet" name="act" value="reject">Send back</button></div>`)}</li>`
  })}</ul>` : empty('Nothing waiting.')}`)
})
modRoutes.post('/mod/projects/:id', (c) => {
  const u = me(c), f = c.get('form'), act = f.pick('act', ['approve', 'reject'], 'an answer'), note = f.text('note', { label: 'your note', max: 500, optional: true })
  if (act === 'reject' && !note) throw new Oops(400, 'Say what needs to change, so the organiser can fix it.')
  if (!f.ok) throw new Oops(400, Object.values(f.errors)[0]!)
  const p = review(idParam(c), act === 'approve', note, f.raw('seen'), u.id)
  log(u, act === 'approve' ? 'Approved a project' : 'Sent back a project', p.title, note)
  return go(c, '/mod/projects', act === 'approve' ? 'Approved. It’s public now.' : 'Sent back to the organiser.')
})

modRoutes.get('/mod/members', (c) => {
  const u = me(c), q = query(c, 'q'), match = matchQuery(q)
  const rows = match ? all(`SELECT u.* FROM users u JOIN search ON ${searchJoin('person', 'u')} WHERE search MATCH ? ORDER BY rank LIMIT 50`, match) : all("SELECT * FROM users ORDER BY status='suspended' DESC, role<>'member' DESC, id DESC LIMIT 50")
  const act = (r: Row, a: string, label: string, confirm = '') => action(c, `/mod/members/${r.id}`, label, 'quiet small', { act: a }, confirm)
  return page(c, { title: 'Members', at: '/mod' }, html`${modTabs('members')}${head('Members', '', plural(count('SELECT count(*) FROM users'), 'member'))}${filters('/mod/members', searchBox(q, 'Name'))}
<ul class="rows">${rows.map((r) => html`<li class="row wrap"><a class="row-main" href="/people/${r.id}">${avatar(r as any)}<span><b>${r.name}</b><span class="meta">${r.status === 'suspended' ? 'Suspended' : r.role} · Joined ${shortDate(r.created_at)}</span></span></a><span class="btns">${r.id === u.id ? '' : html`${r.status === 'suspended' ? act(r, 'reinstate', 'Lift suspension') : r.role === 'member' ? act(r, 'suspend', 'Suspend', `Suspend ${r.name}?`) : ''}
${u.role === 'admin' && r.status === 'active' ? (r.role === 'member' ? act(r, 'promote', 'Make moderator', `Make ${r.name} a moderator? They’ll be able to hide content and suspend members.`) : r.role === 'moderator' ? act(r, 'demote', 'Remove as moderator') : '') : ''}`}</span></li>`)}</ul>`)
})
modRoutes.post('/mod/members/:id', (c) => {
  const u = me(c), r = one('SELECT * FROM users WHERE id=?', idParam(c)), act = c.get('form').pick('act', ['suspend', 'reinstate', 'promote', 'demote'], 'an action')
  if (!r || !act || r.id === u.id) throw notFound('member')
  if (act === 'suspend') suspend(u, r)
  else if (act === 'reinstate') { update('users', r.id, { status: 'active' }); log(u, 'Lifted suspension', r.name) }
  else {
    if (u.role !== 'admin' || r.role === 'admin') throw new Oops(403, 'Only admins can change roles.')
    update('users', r.id, { role: act === 'promote' ? 'moderator' : 'member' }); log(u, act === 'promote' ? 'Made moderator' : 'Removed as moderator', r.name)
  }
  return go(c, '/mod/members', 'Done.')
})
modRoutes.get('/mod/log', (c) => {
  const rows = all('SELECT l.*, u.name FROM audit_log l LEFT JOIN users u ON u.id=l.actor_id ORDER BY l.id DESC LIMIT 200')
  return page(c, { title: 'Moderation log', at: '/mod' }, html`${modTabs('log')}${head('Log')}${rows.length ? html`<ul class="rows">${rows.map((l) => html`<li class="row wrap"><span><b>${l.action}</b>: ${l.target}${l.note ? html`<span>${l.note}</span>` : ''}<span class="meta">${l.name ?? 'Former member'} · ${ago(l.created_at)}</span></span>${l.action.startsWith('Hid a ') ? action(c, `/mod/restore/${l.id}`, 'Restore', 'quiet small') : ''}</li>`)}</ul>` : empty('Nothing yet.')}`)
})
