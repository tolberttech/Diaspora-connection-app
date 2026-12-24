import { readFile, unlink, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import sharp from 'sharp'
import { config } from '../config.ts'
import { insert, one, run } from '../db.ts'
import { randomId } from './auth.ts'
import { now } from './format.ts'
import { limit, type Form, type User } from './http.ts'

sharp.cache(false)
sharp.concurrency(1)

export const MAX_UPLOAD = 10 * 1024 * 1024
const path = (id: string, size: 'full' | 'thumb') => join(config.dataDir, 'media', `${id}-${size}.webp`)

/**
 * Re-encodes an uploaded photo. That shrinks it for slow connections and drops
 * the original file's hidden data, such as the GPS position phones add.
 */
export async function savePhoto(f: Form, name: string, user: User, scope: 'post' | 'member' | 'public', square = false): Promise<string | null> {
  const file = f.file(name)
  if (!file || !f.ok) return null
  limit(`photo:${user.id}`, 40, 3600_000, "You've added a lot of photos this hour. Try again later.")
  try {
    const input = sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 50_000_000, failOn: 'error' })
    const { format } = await input.metadata()
    if (!['jpeg', 'png', 'webp', 'gif', 'heif'].includes(format ?? '')) throw new Error('format')
    const base = input.rotate()
    const fit = square ? 'cover' as const : 'inside' as const
    const big = square ? 320 : 1200, small = square ? 96 : 480
    const full = await base.clone().resize({ width: big, height: big, fit, withoutEnlargement: !square }).webp({ quality: 62 }).toBuffer({ resolveWithObject: true })
    const thumb = await base.clone().resize({ width: small, height: small, fit, withoutEnlargement: !square }).webp({ quality: 50 }).toBuffer()
    const id = randomId()
    await Promise.all([writeFile(path(id, 'full'), full.data), writeFile(path(id, 'thumb'), thumb)])
    insert('media', { id, owner_id: user.id, scope, width: full.info.width, height: full.info.height, bytes: full.data.length, thumb_bytes: thumb.length, created_at: now() })
    return id
  } catch {
    f.fail(name, "We couldn't read that photo. Try a JPG or PNG.")
    return null
  }
}

export const readPhoto = (id: string, size: 'full' | 'thumb') => readFile(path(id, size))

export function dropPhoto(id: string | null | undefined) {
  if (!id) return
  // Someone reported it: only moderators can open it now, and it's erased once they've decided.
  if (one("SELECT 1 FROM reports WHERE status='open' AND photo_id=?", id)) return void run("UPDATE media SET scope='post' WHERE id=?", id)
  run('DELETE FROM media WHERE id=?', id)
  for (const size of ['full', 'thumb'] as const) unlink(path(id, size)).catch(() => {})
}
export const photoInfo = (id: string) => one('SELECT * FROM media WHERE id=?', id)
