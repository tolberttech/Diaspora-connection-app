import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const env = process.env

export const config = {
  appName: env.APP_NAME || 'Liberia Connect',
  port: Number(env.PORT || 3000),
  /** The address people type. An https:// value turns on Secure cookies and HSTS. */
  publicUrl: (env.PUBLIC_URL || `http://localhost:${env.PORT || 3000}`).replace(/\/+$/, ''),
  dataDir: resolve(env.DATA_DIR || 'data'),
  dbPath: env.DB_PATH || '',
  /** Set to 1 only behind a reverse proxy that overwrites X-Forwarded-For. */
  trustProxy: env.TRUST_PROXY === '1',
  /** smtps://user:password@host:465, from any email provider. */
  smtpUrl: env.SMTP_URL || '',
  mailFrom: env.MAIL_FROM || '',
}

export const isHttps = config.publicUrl.startsWith('https://')

mkdirSync(join(config.dataDir, 'media'), { recursive: true })
if (!config.dbPath) config.dbPath = join(config.dataDir, 'app.db')

/** Signs form tokens. Kept in the data folder when not supplied, so restarts don't break open pages. */
export const secret: string = (() => {
  if (env.APP_SECRET) return env.APP_SECRET
  const file = join(config.dataDir, 'secret')
  if (!existsSync(file)) writeFileSync(file, randomBytes(32).toString('hex'), { mode: 0o600 })
  return readFileSync(file, 'utf8')
})()
