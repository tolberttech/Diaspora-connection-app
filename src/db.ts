import Database from 'better-sqlite3'
import { readFileSync } from 'node:fs'
import { config } from './config.ts'

export type Row = Record<string, any>
type Params = unknown[] | [Record<string, unknown>]

export const sqlite = new Database(config.dbPath)
sqlite.pragma('journal_mode = WAL')
sqlite.pragma('synchronous = NORMAL')
sqlite.pragma('foreign_keys = ON')
sqlite.pragma('busy_timeout = 5000')

/** Append to this list to change the schema. Never edit an entry that has shipped. */
const migrations = ['schema.sql', '002-email.sql', '003-alerts-invites.sql', '004-voice.sql', '005-birthdays-memorials.sql'].map((f) => readFileSync(new URL(f, import.meta.url), 'utf8'))

const version = sqlite.pragma('user_version', { simple: true }) as number
for (let v = version; v < migrations.length; v++) {
  sqlite.transaction(() => {
    sqlite.exec(migrations[v]!)
    sqlite.pragma(`user_version = ${v + 1}`)
  })()
}

const cache = new Map<string, Database.Statement>()
function prepare(sql: string) {
  let s = cache.get(sql)
  if (!s) cache.set(sql, (s = sqlite.prepare(sql)))
  return s
}

export const one = <T = Row>(sql: string, ...p: Params) => prepare(sql).get(...(p as any[])) as T | undefined
export const all = <T = Row>(sql: string, ...p: Params) => prepare(sql).all(...(p as any[])) as T[]
export const run = (sql: string, ...p: Params) => prepare(sql).run(...(p as any[]))
export const count = (sql: string, ...p: Params) => Number(Object.values(one(sql, ...p) ?? { n: 0 })[0])
export const tx = <T>(fn: () => T): T => sqlite.transaction(fn)()

export function insert(table: string, row: Row): number {
  const keys = Object.keys(row)
  return Number(
    run(`INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map((k) => '@' + k).join(',')})`, row).lastInsertRowid,
  )
}

export function update(table: string, id: number, row: Row) {
  run(`UPDATE ${table} SET ${Object.keys(row).map((k) => `${k}=@${k}`).join(',')} WHERE id=@id`, { ...row, id })
}
