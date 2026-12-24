import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import * as webpush from 'web-push'
import { config } from '../config.ts'
import { all, run } from '../db.ts'
import { SESSION_LIFE } from './auth.ts'
import { now } from './format.ts'

const file = join(config.dataDir, 'push-keys.json')
if (!existsSync(file)) writeFileSync(file, JSON.stringify(webpush.generateVAPIDKeys()), { mode: 0o600 })
const keys = JSON.parse(readFileSync(file, 'utf8')) as { publicKey: string; privateKey: string }
export const publicKey = keys.publicKey

type Subscription = { endpoint: string; keys: { p256dh: string; auth: string } }
type Alert = { title: string; url: string }
type Send = (s: Subscription, body: string, topic: string) => Promise<unknown>

const subject = config.publicUrl.startsWith('https://') ? config.publicUrl : 'https://example.com'
let send: Send = (s, body, topic) => webpush.sendNotification(s, body, { vapidDetails: { subject, ...keys }, TTL: 86_400, topic, timeout: 15_000 })
/** For tests. */
export const usePush = (s: Send) => { send = s }

/** The browser gives us this address and our server then calls it, so only the real push services are allowed. */
const SERVICES = /^(fcm\.googleapis\.com|android\.googleapis\.com|([a-z0-9-]+\.)*push\.services\.mozilla\.com|([a-z0-9-]+\.)*notify\.windows\.com|([a-z0-9-]+\.)*push\.apple\.com)$/
export function validSubscription(endpoint: string, p256dh: string, auth: string) {
  try {
    const u = new URL(endpoint)
    return u.protocol === 'https:' && !u.port && !u.username && SERVICES.test(u.hostname) && endpoint.length < 1000
      && Buffer.from(p256dh, 'base64url').length === 65 && Buffer.from(auth, 'base64url').length === 16
  } catch { return false }
}

const queue: (() => Promise<void>)[] = []
let active = 0
function pump() {
  while (active < 20 && queue.length) {
    active++
    queue.shift()!().finally(() => { active--; pump() })
  }
}

/** Sends in the background. Alerts say who and where, never the words of a message, because they show on locked screens. */
export function push(userIds: number[], kind: 'messages' | 'other', alert: Alert) {
  const body = JSON.stringify(alert), topic = Buffer.from(alert.url).toString('base64url').slice(0, 32)
  for (const id of userIds) {
    const subs = all(`SELECT p.* FROM push_subscriptions p JOIN sessions s ON s.token_hash=p.session_hash JOIN users u ON u.id=s.user_id
      WHERE u.id=? AND u.status='active' AND u.push_${kind}=1 AND s.seen_at>?`, id, now() - SESSION_LIFE)
    for (const s of subs) queue.push(() => send({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, topic).then(() => {}, (e) => {
      // The person removed the app or turned alerts off in their browser.
      if (e?.statusCode === 404 || e?.statusCode === 410) run('DELETE FROM push_subscriptions WHERE endpoint=?', s.endpoint)
      else console.error('Phone alert not sent:', e?.statusCode ?? '', e?.code ?? e?.message ?? '')
    }))
  }
  if (queue.length) setImmediate(pump)
}
