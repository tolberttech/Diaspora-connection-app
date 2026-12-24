import { randomInt } from 'node:crypto'
import { one, run } from '../db.ts'
import { sha } from './auth.ts'
import { HOUR, MIN, now } from './format.ts'
import { limit } from './http.ts'

type Purpose = 'verify' | 'reset'
const LIFE = 20 * MIN, TRIES = 5

const hash = (userId: number, purpose: Purpose, code: string) => sha(`code:${purpose}:${userId}:${code}`)

/** Makes a six-digit code for one address. A new one replaces the last. Only its hash is stored. */
export function issueCode(userId: number, purpose: Purpose, email: string) {
  const code = String(randomInt(1_000_000)).padStart(6, '0')
  run(`INSERT INTO email_codes (user_id, purpose, email, code_hash, tries, expires_at) VALUES (?,?,?,?,0,?)
    ON CONFLICT (user_id, purpose) DO UPDATE SET email=excluded.email, code_hash=excluded.code_hash, tries=0, expires_at=excluded.expires_at`,
    userId, purpose, email, hash(userId, purpose, code), now() + LIFE)
  return code
}
export const limitCodes = (key: string) => limit(`code:${key}`, 5, HOUR, 'We’ve sent several codes already. Check your spam folder, or try again in an hour.')

export const pendingCode = (userId: number, purpose: Purpose) =>
  one<{ email: string }>('SELECT email FROM email_codes WHERE user_id=? AND purpose=? AND expires_at>? AND tries<?', userId, purpose, now(), TRIES)

/** The address the code proves, or null. Every try counts, and a code works once. */
export function redeemCode(userId: number, purpose: Purpose, input: string): string | null {
  const tried = run('UPDATE email_codes SET tries=tries+1 WHERE user_id=? AND purpose=? AND expires_at>? AND tries<?', userId, purpose, now(), TRIES).changes
  if (!tried) return null
  const row = one('SELECT email, code_hash FROM email_codes WHERE user_id=? AND purpose=?', userId, purpose)!
  if (row.code_hash !== hash(userId, purpose, input.replace(/\D/g, ''))) return null
  run('DELETE FROM email_codes WHERE user_id=? AND purpose=?', userId, purpose)
  return row.email
}
