/**
 * Fills an empty database with invented people and content, for trying the app out.
 * Never run it on a live site: every account uses the same published password.
 */
import { count, insert, run } from '../src/db.ts'
import { hashPassword, hashRecovery, newRecoveryCode, randomId } from '../src/lib/auth.ts'
import { DAY, HOUR, MIN, isoDay, now } from '../src/lib/format.ts'
import { index, indexPerson } from '../src/lib/search.ts'

if (count('SELECT count(*) FROM users')) { console.error('The database already has members. Seed only works on an empty one.'); process.exit(1) }

const password = 'palm-river-market'
const password_hash = await hashPassword(password)
const t = now()
const user = (name: string, email: string, x: Record<string, unknown>) => {
  const id = insert('users', { name, email, email_verified: 1, password_hash, recovery_hash: hashRecovery(newRecoveryCode()), created_at: t - 90 * DAY, ...x })
  indexPerson(id)
  return id
}
const US = 'America/Chicago'
const admin = user('Demo Admin', 'admin@example.com', { role: 'admin', country: 'Liberia', city: 'Monrovia', county: 'Montserrado', skills: 'Community organising', ties: 'Palava Hut Committee' })
const martha = user('Martha Kollie', 'martha@example.com', { country: 'United States', city: 'Minneapolis', county: 'Lofa', hometown: 'Voinjama', occupation: 'Registered nurse', skills: 'Nursing, First aid, Exam coaching', interests: 'Choir, Cooking, Football', ties: 'Voinjama Multilateral High School, Lofa Association of Minnesota', timezone: US, bio: 'Nurse for twelve years. I help younger Liberians get into nursing school.', is_mentor: 1, mentor_topics: 'Nursing school, licensing exams', mentor_note: 'One call a month, voice notes in between.' })
const james = user('James Kollie', 'james@example.com', { country: 'Liberia', city: 'Voinjama', county: 'Lofa', hometown: 'Voinjama', occupation: 'Teacher', skills: 'Teaching, Mathematics', interests: 'Football, Radio', ties: 'Voinjama Multilateral High School' })
const comfort = user('Comfort Dahn', 'comfort@example.com', { country: 'Liberia', city: 'Ganta', county: 'Nimba', hometown: 'Sanniquellie', occupation: 'Runs a tailoring shop', skills: 'Tailoring, Bookkeeping', interests: 'Fashion, Church', ties: 'Ganta Market Women Association', is_mentor: 1, mentor_topics: 'Starting a small shop, keeping books', mentor_note: 'Come see me in Ganta, or call on Sundays.' })
const emmanuel = user('Emmanuel Toe', 'emmanuel@example.com', { country: 'Ghana', city: 'Accra', county: 'Grand Kru', hometown: 'Barclayville', occupation: 'Software developer', skills: 'Web development, Networking', interests: 'Technology, Chess', ties: 'University of Liberia' })
const fatu = user('Fatu Sirleaf-Kamara', 'fatu@example.com', { country: 'United Kingdom', city: 'London', county: 'Grand Cape Mount', hometown: 'Robertsport', occupation: 'Accountant', skills: 'Accounting, Grant writing', interests: 'Surfing, Reading', ties: 'Robertsport Community Fund', timezone: 'Europe/London', is_mentor: 1, mentor_topics: 'Scholarship applications, accounting careers' })
const samuel = user('Samuel Weah-Doe', 'samuel@example.com', { country: 'Liberia', city: 'Buchanan', county: 'Grand Bassa', occupation: 'Student', skills: 'Welding', interests: 'Football, Music', ties: 'Bassa High School' })
const people = [admin, martha, james, comfort, emmanuel, fatu, samuel]

const link = (a: number, b: number, kind: string) => insert('connections', { lo: Math.min(a, b), hi: Math.max(a, b), kind, created_at: t - 60 * DAY })
link(martha, james, 'family'); link(martha, comfort, 'friend'); link(martha, fatu, 'friend'); link(james, comfort, 'friend'); link(emmanuel, fatu, 'friend'); link(comfort, fatu, 'friend')
insert('connections', { lo: martha, hi: emmanuel, kind: 'none', ask_kind: 'friend', ask_by: emmanuel, created_at: t - HOUR })
for (const [voucher, user_id] of [[martha, james], [comfort, james], [james, martha], [fatu, martha], [martha, comfort], [fatu, comfort], [emmanuel, fatu]]) insert('vouches', { voucher, user_id, created_at: t - 50 * DAY })

const group = (name: string, about: string, owner: number, members: number[], x: Record<string, unknown>) => {
  const id = insert('groups', { name, about, owner_id: owner, created_at: t - 40 * DAY, ...x })
  index('group', id, name, `${about} ${x.county ?? ''} ${x.place ?? ''}`)
  const chat = insert('conversations', { kind: 'group', group_id: id, last_at: t - HOUR })
  for (const m of [owner, ...members]) { insert('group_members', { group_id: id, user_id: m, role: m === owner ? 'admin' : 'member', created_at: t - 39 * DAY }); insert('conversation_members', { conversation_id: chat, user_id: m }) }
  return { id, chat }
}
const lofa = group('Lofa Association of Minnesota', 'Lofa people in Minnesota helping each other, and helping home.', martha, [james, fatu], { county: 'Lofa', place: 'Minneapolis' })
group('Ganta Market Women', 'Savings, supplies and prices for market women in Nimba.', comfort, [], { county: 'Nimba', place: 'Ganta', privacy: 'private' })
group('Liberian Developers', 'For people who build software, wherever they are.', emmanuel, [], { place: 'Everywhere' })

const post = (author_id: number, body: string, age: number, x: Record<string, unknown> = {}) => {
  const id = insert('posts', { author_id, body, audience: 'members', created_at: t - age, ...x })
  index('post', id, '', body)
  return id
}
post(admin, 'Welcome to everyone who joined this week. Read the community rules, and vouch for the people you know in person.', 5 * DAY, { kind: 'announcement' })
const road = post(comfort, 'The road between Ganta and Sanniquellie is open again after the rain. Trucks are passing, but go slowly near the second bridge.', 2 * DAY, { kind: 'news' })
post(fatu, 'I have three hours free on Saturday to look at scholarship essays. Send me yours by message.', 26 * HOUR)
post(martha, 'Lofa Association meets this month. Bring one school supply item for the Voinjama box.', 9 * HOUR, { audience: 'group', group_id: lofa.id })
const mama = post(james, 'Mama came home from the hospital today. She is eating well and asking for all of you. Call after 6 in the evening, the network is better then.', 3 * HOUR, { audience: 'family' })
insert('comments', { post_id: mama, author_id: martha, body: 'Thank God. I will call tonight. Tell her I am sending the medicine with Comfort.', created_at: t - 2 * HOUR })
insert('comments', { post_id: road, author_id: james, body: 'Thank you. The school bus was waiting for this.', created_at: t - 40 * HOUR })
for (const u of [james, fatu, martha]) insert('likes', { post_id: road, user_id: u })
insert('likes', { post_id: mama, user_id: martha })

const say = (conversation_id: number, sender_id: number, body: string, age: number) => { insert('messages', { conversation_id, sender_id, body, client_id: randomId(9), created_at: t - age }); run('UPDATE conversations SET last_at=? WHERE id=?', t - age, conversation_id) }
const dm = insert('conversations', { kind: 'direct', direct_key: `${Math.min(martha, james)}:${Math.max(martha, james)}`, last_at: t })
for (const u of [martha, james]) insert('conversation_members', { conversation_id: dm, user_id: u })
say(dm, martha, 'How is Mama today?', 28 * HOUR); say(dm, james, 'Better. The doctor says she can come home tomorrow.', 27 * HOUR); say(dm, martha, 'I sent something small for the taxi. Did it reach?', 26 * HOUR); say(dm, james, 'It reached. She says you should eat properly over there.', 20 * MIN)
say(lofa.chat, martha, 'Who can bring chairs for the meeting?', 5 * HOUR); say(lofa.chat, fatu, 'I am joining online from London. Please share the link early.', 4 * HOUR)

const day = (n: number) => isoDay(t + n * DAY, 'UTC')
const opp = (owner_id: number, kind: string, title: string, org: string, body: string, x: Record<string, unknown>) => { const id = insert('opportunities', { owner_id, kind, title, org, body, created_at: t - 2 * DAY, ...x }); index('opportunity', id, title, `${org} ${kind} ${body}`) }
opp(comfort, 'job', 'Tailor, full time', 'Dahn Fashion House', 'We need someone who can cut and sew school uniforms. Two years of experience. Training on the new machines is free.', { place: 'Ganta', county: 'Nimba', pay: 'US$180 a month', deadline: day(20) })
opp(fatu, 'scholarship', 'First-year accounting scholarship', 'Robertsport Community Fund', 'For students from Grand Cape Mount starting accounting or business. Write one page about yourself and send your WAEC results.', { place: 'Any university in Liberia', pay: 'Tuition and books', deadline: day(45) })
opp(emmanuel, 'training', 'Free online web development course', 'Liberian Developers', 'Twelve weeks, two evenings a week. Lessons are recorded in small files, so slow internet is fine.', { remote: 1, deadline: day(12) })

const biz = (owner_id: number, name: string, category: string, body: string, x: Record<string, unknown>) => { const id = insert('businesses', { owner_id, name, category, body, created_at: t - 20 * DAY, ...x }); index('business', id, name, `${category} ${body} ${x.city} ${x.county ?? ''} ${x.country} ${x.seeking ?? ''}`) }
biz(comfort, 'Dahn Fashion House', 'Fashion & beauty', 'Lappa suits, school uniforms and wedding clothes. We ship to the US and Ghana.', { country: 'Liberia', city: 'Ganta', county: 'Nimba', phone: '+231 00 000 0001', seeking: 'A partner in the US to receive and deliver orders' })
biz(emmanuel, 'Toe Web Works', 'Technology & media', 'Simple websites for shops, schools and churches.', { country: 'Ghana', city: 'Accra', seeking: 'Schools in Liberia that need a website' })

const event = (owner_id: number, title: string, body: string, starts_at: number, hours: number, x: Record<string, unknown>) => { const id = insert('events', { owner_id, title, body, starts_at, ends_at: starts_at + hours * HOUR, created_at: t, ...x }); index('event', id, title, `${body} ${x.place ?? ''}`); return id }
const at = (d: number, h: number) => Date.parse(`${day(d)}T${String(h).padStart(2, '0')}:00:00Z`)
const meet = event(martha, 'Lofa Association monthly meeting', 'We will vote on the school roof and plan the summer picnic. Join online if you are far.', at(6, 20), 2, { place: 'Brooklyn Park Community Center, Minnesota', timezone: US, online_url: 'https://example.com/lofa-meeting', group_id: lofa.id })
event(comfort, 'Ganta trade day', 'Tailors, farmers and shop owners show what they make. Free entry.', at(15, 10), 6, { place: 'Ganta City Hall', timezone: 'Africa/Monrovia' })
event(fatu, 'Scholarship essay evening', 'Bring a draft. We read it together and fix it.', at(9, 18), 2, { timezone: 'Europe/London', online_url: 'https://example.com/essays' })
for (const [u, status] of [[martha, 'going'], [fatu, 'going'], [james, 'maybe']] as const) insert('rsvps', { event_id: meet, user_id: u, status })

const fund = (owner_id: number, title: string, body: string, goal: number, x: Record<string, unknown>) => { const id = insert('fundraisers', { owner_id, title, body, goal_cents: goal * 100, currency: 'USD', account_name: 'DEMO, do not send money', orange: '0000 000 000', created_at: t - 15 * DAY, ...x }); index('fundraiser', id, title, `${x.place} ${x.county} ${body}`); return id }
const roof = fund(james, 'A new roof for our school in Voinjama', 'The storm in August took half the roof of our primary school, and 140 children now share three rooms. The money buys zinc, wood and nails, and pays two carpenters for ten days. The parents’ association will do the rest of the work and post a photo each week.', 2400, { place: 'Voinjama', county: 'Lofa', status: 'active' })
fund(comfort, 'Hand pump for Ganta market', 'Market women now walk twenty minutes for water. This pays for a hand pump, a concrete base, and training for two women to repair it. The market association will collect a small fee for spare parts.', 1500, { place: 'Ganta', county: 'Nimba', status: 'pending' })
const give = (donor_id: number, amount: number, code: string, x: Record<string, unknown> = {}) => insert('donations', { fundraiser_id: roof, donor_id, amount_cents: amount * 100, code, status: 'received', created_at: t - 5 * DAY, updated_at: t - 4 * DAY, ...x })
give(martha, 400, 'DEMOAA', { note: 'For the children of Voinjama.' }); give(fatu, 250, 'DEMOBB'); give(emmanuel, 60, 'DEMOCC', { anonymous: 1 }); give(comfort, 75, 'DEMODD', { status: 'sent', updated_at: t - 2 * HOUR })
insert('fundraiser_updates', { fundraiser_id: roof, body: 'We bought the first 60 sheets of zinc with your help. The carpenters start on Monday.', created_at: t - 2 * DAY })

insert('mentorships', { mentor_id: martha, mentee_id: samuel, message: 'I finish high school this year and want to study nursing. I need help choosing a school and preparing for the entrance exam.', created_at: t - 6 * HOUR })
const tell = (user_id: number, icon: string, text: string, url: string, actor_id: number) => insert('notifications', { user_id, icon, text, url, actor_id, created_at: t - HOUR })
tell(martha, 'people', 'Emmanuel Toe wants to connect', '/people/connections', emmanuel); tell(martha, 'mentor', 'Samuel Weah-Doe asked you to be their mentor', '/mentors/requests', samuel); tell(martha, 'family', 'James Kollie shared a family update', `/posts/${mama}`, james)
tell(james, 'give', 'Comfort Dahn says they sent US$75. Reference DEMODD', `/fundraisers/${roof}/donations`, comfort)

console.log(`Added ${people.length} demo members. Log in as martha@example.com, james@example.com or admin@example.com with the password "${password}".`)
