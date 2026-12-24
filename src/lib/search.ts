import { one, run, type Row } from '../db.ts'

const KINDS = ['post', 'person', 'group', 'opportunity', 'business', 'event', 'fundraiser', 'memorial'] as const
export type SearchKind = (typeof KINDS)[number]

/** One index for everything. The rowid carries both the kind and the record id. */
const rowid = (kind: SearchKind, id: number) => id * 8 + KINDS.indexOf(kind)
/** Joins the index to a table alias: `FROM posts p JOIN search ON ${searchJoin('post','p')}` */
export const searchJoin = (kind: SearchKind, alias: string) => `search.rowid = ${alias}.id * 8 + ${KINDS.indexOf(kind)}`

export function unindex(kind: SearchKind, id: number) { run('DELETE FROM search WHERE rowid=?', rowid(kind, id)) }
export function index(kind: SearchKind, id: number, title: string, body: string) {
  unindex(kind, id)
  run('INSERT INTO search (rowid, title, body) VALUES (?,?,?)', rowid(kind, id), title, body)
}
/** Location is left out on purpose: it has its own privacy setting. */
export function indexPerson(id: number) {
  const u = one('SELECT * FROM users WHERE id=?', id) as Row
  index('person', id, u.name, [u.occupation, u.skills, u.interests, u.ties, u.county, u.hometown, u.is_mentor ? 'mentor ' + u.mentor_topics : ''].join(' '))
}

/** Turns what someone typed into a safe prefix query, or null when there's nothing to search for. */
export function matchQuery(q: string): string | null {
  const words = q.normalize('NFKC').match(/[\p{L}\p{N}]+/gu)?.slice(0, 8)
  return words?.length ? words.map((w) => `"${w}"*`).join(' ') : null
}
