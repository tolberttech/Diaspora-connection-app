-- Phone alerts. A subscription belongs to one login, so logging out, being suspended
-- or resetting a password stops alerts on that phone by itself.
CREATE TABLE push_subscriptions (
  endpoint TEXT PRIMARY KEY,
  session_hash TEXT NOT NULL REFERENCES sessions(token_hash) ON DELETE CASCADE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  created_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX push_session ON push_subscriptions(session_hash);
ALTER TABLE users ADD COLUMN push_messages INTEGER NOT NULL DEFAULT 1;
ALTER TABLE users ADD COLUMN push_other INTEGER NOT NULL DEFAULT 1;

ALTER TABLE users ADD COLUMN invite_code TEXT;
CREATE UNIQUE INDEX users_invite ON users(invite_code) WHERE invite_code IS NOT NULL;

ALTER TABLE messages ADD COLUMN photo_id TEXT;
CREATE INDEX messages_photo ON messages(photo_id) WHERE photo_id IS NOT NULL;

ALTER TABLE posts ADD COLUMN edited_at INTEGER;

-- What was reported, as it read at the time, and who wrote it. Editing or deleting it doesn't hide it from moderators.
ALTER TABLE reports ADD COLUMN snapshot TEXT NOT NULL DEFAULT '';
ALTER TABLE reports ADD COLUMN by_id INTEGER;
