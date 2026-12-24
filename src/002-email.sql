ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0;

-- `email` is the address being proved. A new address moves to users.email only once its code is entered.
CREATE TABLE email_codes (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('verify','reset')),
  email TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  tries INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (user_id, purpose)
) WITHOUT ROWID;
