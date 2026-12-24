import { all, count, insert, one } from '../db.ts'
import { HOUR, now } from './format.ts'
import { blockedEitherWay } from './access.ts'
import { push } from './push.ts'

type Notice = { icon: string; text: string; url: string; actor?: number | null }

export function notify(userId: number | null, { icon, text, url, actor = null }: Notice) {
  if (!userId || userId === actor) return
  if (actor && blockedEitherWay(userId, actor)) return
  // The same unread notice within an hour (repeat likes, for example) isn't worth a second line.
  if (one('SELECT 1 FROM notifications WHERE user_id=? AND url=? AND text=? AND read=0 AND created_at>?', userId, url, text, now() - HOUR)) return
  insert('notifications', { user_id: userId, actor_id: actor, icon, text, url, created_at: now() })
  if (icon !== 'heart') push([userId], 'other', { title: text, url })
}

/** Notifies everyone returned by a query that selects one user id column. */
export function notifyMany(idsSql: string, params: unknown[], { icon, text, url, actor = null }: Notice) {
  const told = all(`INSERT INTO notifications (user_id, actor_id, icon, text, url, created_at)
       SELECT q.id, ?, ?, ?, ?, ? FROM (${idsSql}) q WHERE q.id IS NOT ?
       AND NOT EXISTS (SELECT 1 FROM blocks b WHERE (b.blocker=q.id AND b.blocked=?) OR (b.blocker=? AND b.blocked=q.id))
       RETURNING user_id`,
    actor, icon, text, url, now(), ...params, actor, actor, actor)
  push(told.map((r) => r.user_id), 'other', { title: text, url })
}

export function badges(userId: number) {
  return {
    alerts: count('SELECT count(*) FROM notifications WHERE user_id=? AND read=0', userId),
    chat: count(
      `SELECT count(*) FROM conversation_members cm WHERE cm.user_id=? AND EXISTS (
         SELECT 1 FROM messages m WHERE m.conversation_id=cm.conversation_id AND m.id>max(cm.last_read, cm.joined_after) AND m.sender_id<>cm.user_id AND m.hidden=0)`, userId),
  }
}
