# Liberia Connect

A community app for Liberians at home and abroad: family updates, community news, jobs and scholarships, businesses, mentors, events, groups, chat, and fundraising for local projects.

It is built for cheap phones and slow internet. Pages are made on the server, so there is no large JavaScript app to download, and every form works with JavaScript turned off.

## Try it

You need Node 22.18 or newer.

```sh
npm install
npm run seed     # optional: invented people and posts, only on an empty database
npm run dev      # http://localhost:3000
```

Seeded logins: `martha@example.com`, `james@example.com` and `admin@example.com`, password `palm-river-market`. Never seed a live site.

```sh
npm test
npm run typecheck
```

## Put it online

You need a small Linux server with Docker (1 GB of memory is enough to run it, 2 GB is comfortable) and a domain.

1. At your domain company, add an **A record** for your domain, or a subdomain such as `connect`, pointing at the server's IP address. HTTPS won't work until this has taken effect.
2. In the server's firewall, allow ports 22, 80 and 443.
3. On the server:

```sh
curl -fsSL https://get.docker.com | sh
git clone https://github.com/tolberttech/Diaspora-connection-app.git
cd Diaspora-connection-app
cp .env.example .env
nano .env                      # your domain and email settings
docker compose up -d --build
```

4. Open your site and join. Then make yourself the first admin:

```sh
docker compose exec app node scripts/set-role.ts "<your phone or email>" admin
```

To update later: `git pull && docker compose up -d --build`. To see problems: `docker compose logs app`.

**Never run `docker compose down -v`.** The `-v` erases every member, post and photo.

Not using Compose? Build the `Dockerfile`, keep `/data` on a volume, put HTTPS in front, and set these yourself:

| Setting | Meaning |
| --- | --- |
| `PUBLIC_URL` | The address people type. An `https://` address turns on secure cookies. |
| `DATA_DIR` | Where the database, photos and voice notes live. Default `data`. |
| `TRUST_PROXY` | Set to `1` only behind a proxy that adds the visitor's address to `X-Forwarded-For`. |
| `APP_SECRET` | Signs form tokens. Made and saved in `DATA_DIR` if you leave it out. |
| `SMTP_URL` | Your email provider, for example `smtps://user:password@smtp.provider.example:465`. Write special characters in the password URL-encoded. |
| `MAIL_FROM` | The sender, for example `Liberia Connect <hello@your-domain.example>`. Needed with `SMTP_URL`. |
| `APP_NAME` | The name shown everywhere. |
| `PORT` | Default `3000`. |

**Email.** Any provider with SMTP works. Add the SPF and DKIM records it gives you to your domain, or codes will land in spam. Without `SMTP_URL`, a live site hides the email screens, and members reset passwords with their recovery code. On your own computer, emails are printed in the terminal.

**Backups.** Turn on your server company's automatic daily backups, and try restoring one before you launch. To keep a copy elsewhere as well:

```sh
docker compose stop app
docker compose cp app:/data ./backup-$(date +%F)
docker compose start app
```

That takes the site down for a few seconds. The copy holds private messages, so store it somewhere safe.

Run one copy of the app per database. Rate limits are kept in memory, and SQLite expects one server.

## How it works

| Folder | What's there |
| --- | --- |
| `src/lib/access.ts` | **Who can see what.** Every list, page and search uses these rules. Change privacy here only. |
| `src/routes/` | One file per part of the app |
| `src/views/` | Page frame and shared pieces of the interface |
| `src/schema.sql` | The database. Add later changes as new entries in `migrations` in `src/db.ts`. |
| `public/` | One stylesheet, one small script, icons, and the offline worker |

### Slow internet

- Pages already opened still open with no connection, or after six seconds on a stalled one.
- Chat messages written offline wait on the phone and send themselves, once each, in order.
- Drafts stay until the server confirms that exact post was saved. Pressing Post twice posts once.
- Photos are shrunk on the phone, then again on the server. "Use less data" hides them until tapped.
- A test fails if the home page with its styles, script and icons goes over 20 KB compressed.

### Safety

- Passwords are hashed with scrypt. Sessions are random tokens, stored only as hashes.
- Every form carries a signed token, and requests from other sites are refused. A strict content security policy blocks injected scripts.
- Reported photos and voice notes are kept for moderators until reviewed, even if the sender deletes them or their account. Then they are erased.
- Birthdays are day and month only, optional, and shown to family unless the member widens it.
- Uploaded photos are re-encoded, which removes GPS data. Photos follow the privacy of their post. Voice notes can only be heard by people in that chat, and by moderators if reported.
- Logging out clears the pages saved on that phone and stops its alerts. Alerts never include the words of a message.
- Members can report, block and vouch for people. Moderators can hide content and suspend accounts, and each action is logged.

### Donations

Donors pay the organiser directly, by Orange Money, MTN MoMo, bank or payment link. The app never takes the money. A pledge gets a reference code, the donor marks it sent, and it counts toward the goal only when the organiser confirms it arrived. A moderator approves each project, and any edit sends it back to review, so payment details can't be swapped after approval.

## Before a public launch

- **Phone numbers aren't verified yet.** That needs an SMS service. Members who join by phone can add and confirm an email, or use the recovery code shown when they join.
- **Set up email** (see above) and send yourself a test code.
- **Phone alerts need HTTPS**, so they work once the site has its domain. On an iPhone, members must first add the app to their Home Screen.
- **Get legal advice** on fundraising rules, and on data protection where your members live. The rules and privacy pages are a starting draft.
- **Line up moderators** in more than one time zone.
