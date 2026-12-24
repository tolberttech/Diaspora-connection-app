import { Hono } from 'hono'
import { config } from '../config.ts'
import { all, count, insert, one, run, update, type Row } from '../db.ts'
import { eventVisible, isGroupMember, mustOwn, notBlocked } from '../lib/access.ts'
import { DAY, HOUR, clock, dateTime, dayName, excerpt, isoDay, isoTime, now, plural, shortDate, zonedToUtc } from '../lib/format.ts'
import { Form, go, idParam, limit, me, notFound, Oops, query, type C, type Env } from '../lib/http.ts'
import { dropPhoto, savePhoto } from '../lib/media.ts'
import { notifyMany } from '../lib/notify.ts'
import { TIMEZONES } from '../lib/places.ts'
import { index, unindex } from '../lib/search.ts'
import { page } from '../views/layout.ts'
import { action, area, avatar, button, empty, extLink, form, head, html, input, linkBtn, photo, problems, prose, report, select, share, tabs, trust, upload } from '../views/ui.ts'

export const eventPublic = new Hono<Env>()
export const eventRoutes = new Hono<Env>()

export const communityTabs = (at: 'events' | 'funds' | 'groups' | 'memorials') => tabs([['/events', 'Events', at === 'events'], ['/fundraisers', 'Projects', at === 'funds'], ['/groups', 'Groups', at === 'groups'], ['/memorials', 'Memorials', at === 'memorials']])
const HOME = 'Africa/Monrovia'
const zoneOf = (c: C) => c.get('user')?.timezone ?? HOME

/** Start time for this viewer, plus Liberia time when that's different. */
export function when(ms: number, tz: string) {
  const here = dateTime(ms, tz)
  return clock(ms, HOME) === clock(ms, tz) ? html`${here}` : html`${here} your time <span class="meta">(${isoDay(ms, HOME) === isoDay(ms, tz) ? clock(ms, HOME) : dateTime(ms, HOME)} in Liberia)</span>`
}

eventPublic.get('/events', (c) => {
  const u = c.get('user'), tz = zoneOf(c), today = isoDay(now(), tz)
  const month = /^20\d\d-(0[1-9]|1[0-2])$/.test(query(c, 'month')) ? query(c, 'month') : ''
  const shown = month || today.slice(0, 7), [y, m] = shown.split('-').map(Number) as [number, number]
  const shift = (n: number) => new Date(Date.UTC(y, m - 1 + n, 1)).toISOString().slice(0, 7)
  const from = zonedToUtc(`${shown}-01`, '00:00', tz), to = zonedToUtc(`${shift(1)}-01`, '00:00', tz)
  const params = { me: u?.id ?? 0 }
  const inMonth = all(`SELECT e.* FROM events e WHERE ${eventVisible} AND e.ends_at>=@from AND e.starts_at<@to ORDER BY e.starts_at LIMIT 300`, { ...params, from, to })
  const rows = month ? inMonth : all(`SELECT e.* FROM events e WHERE ${eventVisible} AND e.ends_at>@now ORDER BY e.starts_at LIMIT 60`, { ...params, now: now() })
  const busy = new Set(inMonth.map((e) => isoDay(Math.max(e.starts_at, from), tz)))
  const lead = (new Date(Date.UTC(y, m - 1, 1)).getUTCDay() + 6) % 7, days = new Date(Date.UTC(y, m, 0)).getUTCDate()
  const cells = [...Array(lead).fill(0), ...Array.from({ length: days }, (_, i) => i + 1)]
  while (cells.length % 7) cells.push(0)
  const weeks = Array.from({ length: cells.length / 7 }, (_, i) => cells.slice(i * 7, i * 7 + 7))
  let lastDay = ''
  const name = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(from + 15 * DAY)
  return page(c, { title: 'Events', section: 'community', at: '/events', description: 'Liberian community events at home and abroad.' }, html`${communityTabs('events')}${head('Events', u ? linkBtn('/events/new', 'Add event') : '')}
<table class="cal"><caption><a href="/events?month=${shift(-1)}" aria-label="Previous month">‹</a><span>${name}</span><a href="/events?month=${shift(1)}" aria-label="Next month">›</a></caption>
<thead><tr>${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => html`<th scope="col">${d}</th>`)}</tr></thead>
<tbody>${weeks.map((w) => html`<tr>${w.map((d) => { const iso = `${shown}-${String(d).padStart(2, '0')}`; return html`<td class="${iso === today ? 'today' : ''}">${d ? (busy.has(iso) ? html`<a href="/events?month=${shown}#d-${iso}" aria-label="${d}, has events">${d}</a>` : d) : ''}</td>` })}</tr>`)}</tbody></table>
${month ? html`<p><a href="/events">Show all upcoming events</a></p>` : ''}<h2>${month ? `In ${name}` : 'Coming up'}</h2>
${rows.length ? html`<ul class="cards">${rows.map((e) => {
    const day = isoDay(Math.max(e.starts_at, month ? from : 0), tz), fresh = day !== lastDay
    lastDay = day
    return html`${fresh ? html`<li class="day-head" id="d-${day}">${dayName(Math.max(e.starts_at, month ? from : 0), tz)}</li>` : ''}<li class="card"><a class="cover" href="/events/${e.id}"><h2>${e.title}</h2></a>${e.cancelled ? html`<p><span class="tag red">Cancelled</span></p>` : ''}<p>${when(e.starts_at, tz)}</p><p class="meta">${e.place || 'Online'}</p></li>`
  })}</ul>` : empty(month ? 'Nothing planned this month.' : 'No upcoming events.', u ? linkBtn('/events/new', 'Add an event', 'quiet') : '')}
${u ? '' : html`<p class="meta">Times are in Liberia time.</p>`}`)
})

function find(c: C) {
  const e = one(`SELECT e.*, g.name AS group_name FROM events e LEFT JOIN groups g ON g.id=e.group_id WHERE e.id=@id AND ${eventVisible}`, { id: idParam(c), me: c.get('user')?.id ?? 0 })
  if (!e) throw notFound('event')
  return e
}

eventPublic.get('/events/:id{[0-9]+}', (c) => {
  const u = c.get('user'), e = find(c), tz = zoneOf(c), path = `/events/${e.id}`, owner = one('SELECT * FROM users WHERE id=?', e.owner_id)!
  const mine = u ? one('SELECT status FROM rsvps WHERE event_id=? AND user_id=?', e.id, u.id)?.status : ''
  const going = count("SELECT count(*) FROM rsvps r JOIN users u ON u.id=r.user_id WHERE event_id=? AND r.status='going' AND u.status='active'", e.id)
  const faces = u ? all(`SELECT u.id, u.name, u.county, u.photo_id FROM rsvps r JOIN users u ON u.id=r.user_id WHERE r.event_id=@e AND r.status='going' AND u.status='active' AND ${notBlocked('u.id')} LIMIT 8`, { e: e.id, me: u.id }) : []
  const past = e.ends_at < now()
  const rsvp = (status: string, label: string) => action(c, `${path}/rsvp`, label, mine === status ? '' : 'quiet', { status: mine === status ? 'none' : status })
  return page(c, { title: e.title, section: 'community', description: `${dateTime(e.starts_at, e.timezone)}. ${e.place || 'Online'}. ${excerpt(e.body, 100)}` }, html`<article class="detail"><h1>${e.title}</h1>${e.cancelled ? html`<p class="notice bad">This event is cancelled.</p>` : ''}
<dl><dt>Starts</dt><dd>${when(e.starts_at, tz)}</dd><dt>Ends</dt><dd>${isoDay(e.starts_at, tz) === isoDay(e.ends_at, tz) ? clock(e.ends_at, tz) : dateTime(e.ends_at, tz)}</dd>
${e.timezone !== tz && e.timezone !== HOME ? html`<dt>At the venue</dt><dd>${dateTime(e.starts_at, e.timezone)}</dd>` : ''}<dt>Where</dt><dd>${e.place || 'Online'}</dd>${e.group_name ? html`<dt>Group</dt><dd>${u ? html`<a href="/groups/${e.group_id}">${e.group_name}</a>` : e.group_name}</dd>` : ''}</dl>
${photo(c, e.photo_id, e.title)}${prose(e.body)}
${e.online_url ? (u ? html`<p>${extLink(e.online_url, 'Join online', 'btn quiet')}</p>` : html`<p class="meta">Log in to see the online link.</p>`) : ''}
${past ? html`<p class="notice">This event has ended.</p>` : e.cancelled ? '' : u ? html`<div class="btns">${rsvp('going', mine === 'going' ? 'You’re going ✓' : 'I’m going')}${rsvp('maybe', mine === 'maybe' ? 'Maybe ✓' : 'Maybe')}<a class="btn quiet" href="${path}/calendar.ics">Add to my calendar</a></div>` : html`<div class="btns">${linkBtn(`/login?next=${path}`, 'Log in to say you’re going')}</div>`}
<p>${faces.length ? html`<span class="faces">${faces.map((f) => avatar(f as any, 'sm'))}</span>` : ''}${going ? `${plural(going, 'person', 'people')} going` : ''}</p>
${share(config.publicUrl + path, `${e.title}, ${dateTime(e.starts_at, e.timezone)}`)}<h2>Organised by</h2>${u ? trust(owner, shortDate(owner.created_at)) : html`<p>${owner.name}</p>`}
${u?.id === e.owner_id ? html`<div class="btns">${linkBtn(`${path}/edit`, 'Edit', 'quiet')}${e.cancelled || past ? '' : action(c, `${path}/cancel`, 'Cancel event', 'danger', {}, 'Cancel this event? Everyone who said they’re coming will be told.')}${e.cancelled || past ? action(c, `${path}/delete`, 'Delete', 'danger', {}, 'Delete this event?') : ''}</div>` : u ? report('event', e.id) : ''}</article>`)
})

const icsText = (s: string) => s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n').replace(/\r/g, '')
const icsTime = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '')
eventPublic.get('/events/:id{[0-9]+}/calendar.ics', (c) => {
  const e = find(c), url = `${config.publicUrl}/events/${e.id}`
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', `PRODID:-//${icsText(config.appName)}//EN`, 'BEGIN:VEVENT', `UID:event-${e.id}@${new URL(config.publicUrl).hostname}`, `DTSTAMP:${icsTime(e.created_at)}`,
    `DTSTART:${icsTime(e.starts_at)}`, `DTEND:${icsTime(e.ends_at)}`, `SUMMARY:${icsText(e.title)}`, `LOCATION:${icsText(e.place || 'Online')}`, `DESCRIPTION:${icsText(url)}`, `URL:${url}`, ...(e.cancelled ? ['STATUS:CANCELLED'] : []), 'END:VEVENT', 'END:VCALENDAR']
  // Long lines are folded at 60 characters, which stays under the 75-byte limit for most text.
  const body = lines.flatMap((l) => ([...l].join('').match(/.{1,60}/gsu) ?? ['']).map((part, i) => (i ? ' ' : '') + part)).join('\r\n') + '\r\n'
  return c.body(body, 200, { 'Content-Type': 'text/calendar; charset=utf-8', 'Content-Disposition': `attachment; filename="event-${e.id}.ics"` })
})

function eventForm(c: C, f: Form, e?: Row) {
  const mine = all("SELECT g.id, g.name FROM group_members m JOIN groups g ON g.id=m.group_id WHERE m.user_id=? AND m.status='active' AND g.hidden=0 ORDER BY g.name", me(c).id).map((g) => [String(g.id), g.name] as [string, string])
  return page(c, { title: e ? 'Edit event' : 'Add an event', section: 'community', cls: 'narrow', status: f.ok ? 200 : 400 }, html`${head(e ? 'Edit event' : 'Add an event')}${problems(f)}
${form(c, e ? `/events/${e.id}/edit` : '/events/new', html`${input(f, 'title', 'Name of the event', { max: 120 })}
<div class="pair">${input(f, 'date', 'Date', { type: 'date' })}${input(f, 'time', 'Starts', { type: 'time' })}</div><div class="pair">${select(f, 'hours', 'How long', [['1', '1 hour'], ['2', '2 hours'], ['3', '3 hours'], ['4', '4 hours'], ['6', '6 hours'], ['8', 'All day'], ['24', 'Two days'], ['48', 'Three days']])}${select(f, 'timezone', 'Time zone of the event', TIMEZONES)}</div>
${input(f, 'place', 'Where', { optional: true, max: 200, hint: 'Leave empty if it is only online.' })}${input(f, 'online_url', 'Online link', { optional: true, max: 500, mode: 'url', hint: 'Zoom, WhatsApp or Facebook. Only members can see it.' })}
${area(f, 'body', 'What to expect', { max: 4000, rows: 6, draft: e ? '' : 'event' })}${mine.length && !e ? select(f, 'group_id', 'Group', mine, { optional: true, empty: 'No group. Anyone can see it', hint: 'Events in a private group are only for that group.' }) : ''}
${upload(f, 'photo', 'Flyer or photo')}${button(e ? 'Save' : 'Add event', 'wide')}`, { upload: true })}`)
}
function readEvent(f: Form) {
  const timezone = f.pick('timezone', TIMEZONES.map((t) => t[0]), 'a time zone')
  const starts_at = timezone ? zonedToUtc(f.raw('date'), f.raw('time').slice(0, 5), timezone) : 0
  if (Number.isNaN(starts_at)) { f.fail('date', 'Enter the date as year-month-day, for example 2027-07-26.'); f.fail('time', 'Enter the time as hours and minutes, for example 16:00.') }
  const hours = Number(f.pick('hours', ['1', '2', '3', '4', '6', '8', '24', '48'], 'how long it lasts'))
  const row = {
    title: f.text('title', { label: 'a name', max: 120 }), body: f.text('body', { label: 'what to expect', max: 4000 }), place: f.text('place', { label: 'the place', max: 200, optional: true }),
    online_url: f.url('online_url', 'the online link'), starts_at, ends_at: starts_at + hours * HOUR, timezone,
  }
  if (!row.place && !row.online_url) f.fail('place', 'Add a place or an online link.')
  if (starts_at > now() + 3 * 365 * DAY) f.fail('date', 'Choose a date in the next three years.')
  return row
}
eventRoutes.get('/events/new', (c) => eventForm(c, new Form({ timezone: me(c).timezone, hours: '2', group_id: query(c, 'group') })))
eventRoutes.post('/events/new', async (c) => {
  const u = me(c), f = c.get('form'), row = readEvent(f), group_id = Number(f.raw('group_id')) || null
  if (row.ends_at < now()) f.fail('date', 'That time has passed.')
  if (group_id && !isGroupMember(group_id, u.id)) throw new Oops(403, 'Join this group to add events to it.')
  const photo_id = await savePhoto(f, 'photo', u, 'public')
  if (!f.ok) return eventForm(c, f)
  limit(`events:${u.id}`, 10, DAY)
  const id = insert('events', { ...row, group_id, photo_id, owner_id: u.id, created_at: now() })
  index('event', id, row.title, `${row.body} ${row.place}`)
  if (group_id) notifyMany("SELECT user_id AS id FROM group_members WHERE group_id=? AND status='active'", [group_id], { icon: 'calendar', text: `New event: ${row.title}`, url: `/events/${id}`, actor: u.id })
  return go(c, `/events/${id}`, 'Event added. Share the link to invite people.')
})
const owned = (c: C) => { const e = one('SELECT * FROM events WHERE id=?', idParam(c)); mustOwn(e, me(c), 'event'); return e }
const tellGuests = (e: Row, text: string) => notifyMany('SELECT user_id AS id FROM rsvps WHERE event_id=?', [e.id], { icon: 'calendar', text, url: `/events/${e.id}`, actor: e.owner_id })
eventRoutes.get('/events/:id/edit', (c) => {
  const e = owned(c), hours = String((e.ends_at - e.starts_at) / HOUR)
  return eventForm(c, new Form({ ...e, date: isoDay(e.starts_at, e.timezone), time: isoTime(e.starts_at, e.timezone), hours }), e)
})
eventRoutes.post('/events/:id/edit', async (c) => {
  const e = owned(c), f = c.get('form'), row = readEvent(f), photo_id = await savePhoto(f, 'photo', me(c), 'public')
  if (!f.ok) return eventForm(c, f, e)
  update('events', e.id, { ...row, photo_id: photo_id ?? e.photo_id })
  if (photo_id) dropPhoto(e.photo_id)
  index('event', e.id, row.title, `${row.body} ${row.place}`)
  if (row.starts_at !== e.starts_at || row.place !== e.place) tellGuests(e, `${row.title} has a new time or place`)
  return go(c, `/events/${e.id}`, 'Event saved.')
})
eventRoutes.post('/events/:id/cancel', (c) => {
  const e = owned(c)
  update('events', e.id, { cancelled: 1 }); tellGuests(e, `${e.title} is cancelled`)
  return go(c, `/events/${e.id}`, 'Event cancelled. Everyone who responded was told.')
})
eventRoutes.post('/events/:id/delete', (c) => {
  const e = owned(c)
  run('DELETE FROM events WHERE id=?', e.id); unindex('event', e.id); dropPhoto(e.photo_id)
  return go(c, '/events', 'Event deleted.')
})
eventRoutes.post('/events/:id/rsvp', (c) => {
  const u = me(c), e = find(c), status = c.get('form').pick('status', ['going', 'maybe', 'none'], 'an answer')
  if (e.cancelled || e.ends_at < now()) throw new Oops(409, 'This event is over or cancelled.')
  if (status === 'none' || !status) run('DELETE FROM rsvps WHERE event_id=? AND user_id=?', e.id, u.id)
  else run('INSERT INTO rsvps (event_id, user_id, status) VALUES (?,?,?) ON CONFLICT DO UPDATE SET status=excluded.status', e.id, u.id, status)
  return go(c, `/events/${e.id}`)
})
