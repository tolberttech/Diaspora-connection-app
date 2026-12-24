-- Day and month only. The year is never asked for.
ALTER TABLE users ADD COLUMN birthday TEXT NOT NULL DEFAULT '';
ALTER TABLE users ADD COLUMN birthday_vis TEXT NOT NULL DEFAULT 'family' CHECK (birthday_vis IN ('family','connections'));
CREATE INDEX users_birthday ON users(birthday) WHERE birthday<>'';
CREATE TABLE birthday_reminders (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  told_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  year INTEGER NOT NULL,
  PRIMARY KEY (user_id, told_id, year)
) WITHOUT ROWID;

CREATE TABLE memorials (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  relation TEXT NOT NULL,
  -- Free text, because many families know the year but not the day.
  born TEXT NOT NULL DEFAULT '',
  died TEXT NOT NULL DEFAULT '',
  county TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  service_at INTEGER,
  timezone TEXT NOT NULL DEFAULT 'Africa/Monrovia',
  place TEXT NOT NULL DEFAULT '',
  online_url TEXT NOT NULL DEFAULT '',
  arrangements TEXT NOT NULL DEFAULT '',
  audience TEXT NOT NULL CHECK (audience IN ('everyone','members')),
  photo_id TEXT,
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX memorials_owner ON memorials(owner_id);
CREATE TABLE condolences (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  memorial_id INTEGER NOT NULL REFERENCES memorials(id) ON DELETE CASCADE,
  author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX condolences_memorial ON condolences(memorial_id, id);
CREATE INDEX condolences_author ON condolences(author_id);

-- The photo or recording that was reported. While the report is open, deleting the original doesn't erase it.
ALTER TABLE reports ADD COLUMN photo_id TEXT;
ALTER TABLE reports ADD COLUMN voice_id TEXT;
UPDATE reports SET photo_id=(SELECT photo_id FROM messages WHERE id=ref), voice_id=(SELECT voice_id FROM messages WHERE id=ref) WHERE kind='message';
UPDATE reports SET photo_id=(SELECT photo_id FROM posts WHERE id=ref) WHERE kind='post';
CREATE INDEX reports_photo ON reports(photo_id) WHERE photo_id IS NOT NULL;
CREATE INDEX reports_voice ON reports(voice_id) WHERE voice_id IS NOT NULL;
