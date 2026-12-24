-- Voice notes in chat. The recording is a file next to the photos; who may hear it follows the message.
CREATE TABLE voices (
  id TEXT PRIMARY KEY,
  owner_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  type TEXT NOT NULL CHECK (type IN ('webm','mp4')),
  seconds INTEGER NOT NULL,
  bytes INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
ALTER TABLE messages ADD COLUMN voice_id TEXT;
CREATE INDEX messages_voice ON messages(voice_id) WHERE voice_id IS NOT NULL;
