-- All times are UTC milliseconds. Money is in cents of the stated currency.
CREATE TABLE users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT UNIQUE,
  phone TEXT UNIQUE,
  password_hash TEXT NOT NULL,
  recovery_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member','moderator','admin')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','suspended')),
  occupation TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '',
  country TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  county TEXT NOT NULL DEFAULT '',
  hometown TEXT NOT NULL DEFAULT '',
  skills TEXT NOT NULL DEFAULT '',
  interests TEXT NOT NULL DEFAULT '',
  ties TEXT NOT NULL DEFAULT '',
  photo_id TEXT,
  timezone TEXT NOT NULL DEFAULT 'Africa/Monrovia',
  data_saver INTEGER NOT NULL DEFAULT 0,
  discoverable INTEGER NOT NULL DEFAULT 1,
  contact_vis TEXT NOT NULL DEFAULT 'family' CHECK (contact_vis IN ('nobody','family','connections')),
  location_vis TEXT NOT NULL DEFAULT 'members' CHECK (location_vis IN ('nobody','family','connections','members')),
  dm_policy TEXT NOT NULL DEFAULT 'members' CHECK (dm_policy IN ('members','connections')),
  is_mentor INTEGER NOT NULL DEFAULT 0,
  mentor_topics TEXT NOT NULL DEFAULT '',
  mentor_note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  agent TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  seen_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions(user_id);

-- One row per pair (lo < hi). `kind` is what both people agreed to; `ask_*` is a proposal awaiting an answer.
CREATE TABLE connections (
  lo INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  hi INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'none' CHECK (kind IN ('none','friend','family')),
  ask_kind TEXT CHECK (ask_kind IN ('friend','family')),
  ask_by INTEGER,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (lo, hi), CHECK (lo < hi)
) WITHOUT ROWID;
CREATE INDEX connections_hi ON connections(hi, lo);
-- Both directions, so a lookup is always (me, other).
CREATE VIEW links AS
  SELECT lo AS me, hi AS other, kind FROM connections WHERE kind <> 'none'
  UNION ALL SELECT hi, lo, kind FROM connections WHERE kind <> 'none';

CREATE TABLE blocks (
  blocker INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  blocked INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (blocker, blocked)
) WITHOUT ROWID;
CREATE INDEX blocks_rev ON blocks(blocked, blocker);

CREATE TABLE vouches (
  voucher INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, voucher)
) WITHOUT ROWID;

CREATE TABLE media (
  id TEXT PRIMARY KEY,
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  scope TEXT NOT NULL CHECK (scope IN ('post','member','public')),
  width INTEGER NOT NULL, height INTEGER NOT NULL,
  bytes INTEGER NOT NULL, thumb_bytes INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE groups (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  about TEXT NOT NULL,
  county TEXT NOT NULL DEFAULT '',
  place TEXT NOT NULL DEFAULT '',
  privacy TEXT NOT NULL DEFAULT 'open' CHECK (privacy IN ('open','private')),
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE group_members (
  group_id INTEGER NOT NULL REFERENCES groups(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('member','admin')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','pending')),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (group_id, user_id)
) WITHOUT ROWID;
CREATE INDEX group_members_user ON group_members(user_id, status);

CREATE TABLE posts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_id INTEGER REFERENCES groups(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'update' CHECK (kind IN ('update','news','announcement')),
  audience TEXT NOT NULL CHECK (audience IN ('members','connections','family','group')),
  body TEXT NOT NULL,
  photo_id TEXT,
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  CHECK ((audience = 'group') = (group_id IS NOT NULL))
);
CREATE INDEX posts_author ON posts(author_id, id);
CREATE INDEX posts_group ON posts(group_id, id);
CREATE INDEX posts_photo ON posts(photo_id);
CREATE TABLE comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  author_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX comments_post ON comments(post_id, id);
CREATE INDEX comments_author ON comments(author_id);
CREATE TABLE likes (
  post_id INTEGER NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (post_id, user_id)
) WITHOUT ROWID;
CREATE INDEX likes_user ON likes(user_id);

CREATE TABLE conversations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL CHECK (kind IN ('direct','chat','group')),
  group_id INTEGER UNIQUE REFERENCES groups(id) ON DELETE CASCADE,
  direct_key TEXT UNIQUE,
  title TEXT NOT NULL DEFAULT '',
  last_at INTEGER NOT NULL
);
CREATE TABLE conversation_members (
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  last_read INTEGER NOT NULL DEFAULT 0,
  -- Messages up to this id were sent before the person joined and stay out of their view.
  joined_after INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (conversation_id, user_id)
) WITHOUT ROWID;
CREATE INDEX conversation_members_user ON conversation_members(user_id);
CREATE TABLE messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  sender_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  client_id TEXT NOT NULL,
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  UNIQUE (sender_id, client_id)
);
CREATE INDEX messages_conversation ON messages(conversation_id, id);

CREATE TABLE opportunities (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind TEXT NOT NULL CHECK (kind IN ('job','scholarship','training','volunteer')),
  title TEXT NOT NULL,
  org TEXT NOT NULL,
  place TEXT NOT NULL DEFAULT '',
  county TEXT NOT NULL DEFAULT '',
  remote INTEGER NOT NULL DEFAULT 0,
  pay TEXT NOT NULL DEFAULT '',
  body TEXT NOT NULL,
  apply_url TEXT NOT NULL DEFAULT '',
  deadline TEXT NOT NULL DEFAULT '',
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE businesses (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  category TEXT NOT NULL,
  body TEXT NOT NULL,
  country TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL DEFAULT '',
  county TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  website TEXT NOT NULL DEFAULT '',
  seeking TEXT NOT NULL DEFAULT '',
  photo_id TEXT,
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE mentorships (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mentor_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  mentee_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','accepted','declined','ended')),
  created_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX mentorships_open ON mentorships(mentor_id, mentee_id) WHERE status IN ('pending','accepted');

CREATE TABLE events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  group_id INTEGER REFERENCES groups(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  place TEXT NOT NULL DEFAULT '',
  online_url TEXT NOT NULL DEFAULT '',
  starts_at INTEGER NOT NULL,
  ends_at INTEGER NOT NULL,
  timezone TEXT NOT NULL,
  photo_id TEXT,
  cancelled INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX events_start ON events(starts_at);
CREATE TABLE rsvps (
  event_id INTEGER NOT NULL REFERENCES events(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status TEXT NOT NULL CHECK (status IN ('going','maybe')),
  PRIMARY KEY (event_id, user_id)
) WITHOUT ROWID;

CREATE TABLE fundraisers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  county TEXT NOT NULL DEFAULT '',
  place TEXT NOT NULL DEFAULT '',
  goal_cents INTEGER NOT NULL CHECK (goal_cents > 0),
  currency TEXT NOT NULL CHECK (currency IN ('USD','LRD')),
  account_name TEXT NOT NULL,
  orange TEXT NOT NULL DEFAULT '',
  mtn TEXT NOT NULL DEFAULT '',
  bank TEXT NOT NULL DEFAULT '',
  pay_url TEXT NOT NULL DEFAULT '',
  photo_id TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','active','rejected','closed')),
  review_note TEXT NOT NULL DEFAULT '',
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE donations (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fundraiser_id INTEGER NOT NULL REFERENCES fundraisers(id) ON DELETE CASCADE,
  donor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  anonymous INTEGER NOT NULL DEFAULT 0,
  note TEXT NOT NULL DEFAULT '',
  code TEXT NOT NULL UNIQUE,
  -- Only 'received' (confirmed by the organiser) counts toward the total.
  status TEXT NOT NULL DEFAULT 'pledged' CHECK (status IN ('pledged','sent','received','cancelled')),
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX donations_fundraiser ON donations(fundraiser_id, status);
CREATE INDEX donations_donor ON donations(donor_id);
CREATE TABLE fundraiser_updates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  fundraiser_id INTEGER NOT NULL REFERENCES fundraisers(id) ON DELETE CASCADE,
  body TEXT NOT NULL,
  photo_id TEXT,
  created_at INTEGER NOT NULL
);

CREATE TABLE notifications (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  actor_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
  icon TEXT NOT NULL,
  text TEXT NOT NULL,
  url TEXT NOT NULL,
  read INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX notifications_user ON notifications(user_id, id);

CREATE TABLE reports (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  reporter_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  kind TEXT NOT NULL,
  ref INTEGER NOT NULL,
  reason TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','actioned','dismissed')),
  created_at INTEGER NOT NULL,
  UNIQUE (reporter_id, kind, ref)
);
CREATE INDEX reports_open ON reports(status, kind, ref);
CREATE TABLE audit_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  actor_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  target TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL
);

-- Remembers finished form submissions so a retry on a bad connection doesn't post twice.
CREATE TABLE submissions (
  key TEXT PRIMARY KEY,
  location TEXT,
  created_at INTEGER NOT NULL
) WITHOUT ROWID;

CREATE VIRTUAL TABLE search USING fts5(title, body, tokenize = 'porter unicode61 remove_diacritics 2', prefix = '2 3');
