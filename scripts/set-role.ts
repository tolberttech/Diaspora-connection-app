/** npm run set-role -- 0770123456 admin */
import { one, run } from '../src/db.ts'
import { findByContact } from '../src/lib/auth.ts'

const [contact, role] = process.argv.slice(2)
if (!contact || !role || !['member', 'moderator', 'admin'].includes(role)) {
  console.error('Usage: npm run set-role -- <phone or email> <member|moderator|admin>')
  process.exit(1)
}
const u = findByContact(contact)
if (!u) { console.error('No account with that phone number or email.'); process.exit(1) }
run('UPDATE users SET role=? WHERE id=?', role, u.id)
console.log(`${u.name} is now: ${one('SELECT role FROM users WHERE id=?', u.id)!.role}`)
