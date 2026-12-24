import { readFile, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { config } from '../config.ts'
import { all, insert, one, run } from '../db.ts'
import { randomId } from './auth.ts'
import { DAY, now } from './format.ts'
import { limit, type Form, type User } from './http.ts'

export const MAX_SECONDS = 120
const MAX_BYTES = 3 * 1024 * 1024
const path = (v: { id: string; type: string }) => join(config.dataDir, 'media', `${v.id}.${v.type}`)

/** Decides by the first bytes, never by what the browser calls it. */
function sniff(b: Buffer) {
  if (b.length > 100 && b.readUInt32BE(0) === 0x1a45dfa3) return 'webm'
  if (b.length > 100 && b.toString('latin1', 4, 8) === 'ftyp') return 'mp4'
  return null
}

export async function saveVoice(f: Form, user: User): Promise<string | null> {
  const file = f.file('voice')
  if (!file || !f.ok) return null
  limit(`voice:${user.id}`, 60, 3600_000, "You've sent a lot of voice notes this hour. Try again later.")
  const body = file.size <= MAX_BYTES ? Buffer.from(await file.arrayBuffer()) : null
  const type = body && sniff(body)
  if (!type) {
    f.fail('voice', body ? "We couldn't read that recording. Try again." : `That recording is too big. Keep it under ${MAX_SECONDS / 60} minutes.`)
    return null
  }
  const v = { id: randomId(), type }
  await writeFile(path(v), body)
  insert('voices', { ...v, owner_id: user.id, seconds: Math.min(MAX_SECONDS, Math.max(1, Math.round(Number(f.raw('seconds'))) || 1)), bytes: body.length, created_at: now() })
  return v.id
}

export const voiceInfo = (id: string) => one('SELECT * FROM voices WHERE id=?', id)
export const readVoice = (v: { id: string; type: string }) => readFile(path(v))

export function dropVoice(id: string | null | undefined) {
  const v = id && voiceInfo(id)
  // A reported recording is kept for moderators until they've decided.
  if (!v || one("SELECT 1 FROM reports WHERE status='open' AND voice_id=?", v.id)) return
  run('DELETE FROM voices WHERE id=?', v.id)
  unlink(path(v as any)).catch(() => {})
}

/** Recordings whose message is gone, for example because the whole group was deleted. */
export const sweepVoices = (olderThan = DAY) =>
  all('SELECT id FROM voices v WHERE created_at<=? AND NOT EXISTS (SELECT 1 FROM messages m WHERE m.voice_id=v.id)', now() - olderThan).forEach((v) => dropVoice(v.id))
