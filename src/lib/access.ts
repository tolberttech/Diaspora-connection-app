/**
 * Who can see what. Every query that shows people's content uses these rules,
 * so privacy is decided here and nowhere else.
 * SQL fragments expect a named parameter @me (0 for visitors who aren't signed in).
 */
import { count, one, type Row } from '../db.ts'
import { Oops, type User } from './http.ts'

export const notBlocked = (col: string) =>
  `NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker=@me AND b.blocked=${col}) OR (b.blocker=${col} AND b.blocked=@me))`

export const activeUser = (col: string) => `EXISTS (SELECT 1 FROM users au WHERE au.id=${col} AND au.status='active')`

const inGroup = (col: string) =>
  `EXISTS (SELECT 1 FROM group_members gm WHERE gm.group_id=${col} AND gm.user_id=@me AND gm.status='active')`
const readableGroup = (col: string) =>
  `(EXISTS (SELECT 1 FROM groups vg WHERE vg.id=${col} AND vg.hidden=0 AND vg.privacy='open') OR (${inGroup(col)} AND EXISTS (SELECT 1 FROM groups vg WHERE vg.id=${col} AND vg.hidden=0)))`

/** Posts aliased as p. */
export const postVisible = `(p.hidden=0 AND ${activeUser('p.author_id')} AND ${notBlocked('p.author_id')} AND (
  p.audience='members'
  OR (p.audience='group' AND ${readableGroup('p.group_id')})
  OR (p.audience<>'group' AND p.author_id=@me)
  OR (p.audience='connections' AND EXISTS (SELECT 1 FROM links l WHERE l.me=@me AND l.other=p.author_id))
  OR (p.audience='family' AND EXISTS (SELECT 1 FROM links l WHERE l.me=@me AND l.other=p.author_id AND l.kind='family'))
))`
/** The home feed leaves out open groups the person hasn't joined. */
export const inMyFeed = `(p.group_id IS NULL OR ${inGroup('p.group_id')})`

/** Events aliased as e. Events in private groups are for that group only. */
export const eventVisible = `(e.hidden=0 AND ${activeUser('e.owner_id')} AND (e.group_id IS NULL OR ${readableGroup('e.group_id')}))`
/** Memorials aliased as m. */
export const memorialVisible = `(m.hidden=0 AND ${activeUser('m.owner_id')} AND ${notBlocked('m.owner_id')} AND (m.audience='everyone' OR @me<>0))`
export const listingVisible = (t: string) => `(${t}.hidden=0 AND ${activeUser(t + '.owner_id')})`
/** Fundraisers aliased as f. */
export const fundraiserVisible = `(f.hidden=0 AND f.status IN ('active','closed') AND (f.owner_id IS NULL OR ${activeUser('f.owner_id')}))`

/** People aliased as u, for lists and search. */
export const personListed = `(u.status='active' AND u.discoverable=1 AND ${notBlocked('u.id')})`

export type Link = 'none' | 'friend' | 'family'
export function linkBetween(a: number, b: number): Link {
  return one<{ kind: Link }>('SELECT kind FROM links WHERE me=? AND other=?', a, b)?.kind ?? 'none'
}
export const blockedEitherWay = (a: number, b: number) =>
  count('SELECT count(*) FROM blocks WHERE (blocker=? AND blocked=?) OR (blocker=? AND blocked=?)', a, b, b, a) > 0

export function allows(setting: string, link: Link, self: boolean) {
  return self || setting === 'members' || (setting === 'connections' && link !== 'none') || (setting === 'family' && link === 'family')
}

/** "Paynesville, Liberia", or '' when this viewer may not see it. */
export function locationFor(u: Row, viewerId: number, link = linkBetween(viewerId, u.id)) {
  return allows(u.location_vis, link, u.id === viewerId) ? [u.city, u.country].filter(Boolean).join(', ') : ''
}

export function membership(groupId: number, userId: number) {
  return one<{ role: string; status: string }>('SELECT role, status FROM group_members WHERE group_id=? AND user_id=?', groupId, userId)
}
export const isGroupMember = (groupId: number, userId: number) => membership(groupId, userId)?.status === 'active'

/** Why `from` can't message `to`, or '' when they can. */
export function messageBarrier(from: User, to: Row | undefined): string {
  if (!to || to.status !== 'active' || blockedEitherWay(from.id, to.id)) return "You can't message this person."
  if (to.dm_policy === 'members' || linkBetween(from.id, to.id) !== 'none') return ''
  const mentoring = count("SELECT count(*) FROM mentorships WHERE status='accepted' AND ((mentor_id=? AND mentee_id=?) OR (mentor_id=? AND mentee_id=?))", from.id, to.id, to.id, from.id)
  if (mentoring) return ''
  const theyWrote = count(
    `SELECT count(*) FROM messages m JOIN conversations c ON c.id=m.conversation_id WHERE c.direct_key=? AND m.sender_id=?`,
    directKey(from.id, to.id), to.id)
  return theyWrote ? '' : `${to.name} only takes messages from connections. Send a connection request first.`
}
export const directKey = (a: number, b: number) => `${Math.min(a, b)}:${Math.max(a, b)}`

export function mustOwn(row: Row | undefined, user: User, what: string): asserts row is Row {
  if (!row || row.hidden) throw new Oops(404, `We couldn't find that ${what}.`)
  if (row.owner_id !== user.id) throw new Oops(403, `Only the person who added this ${what} can change it.`)
}
