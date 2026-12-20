-- Letters: two-person correspondence. Applied with `wrangler d1 migrations apply LETTERS`.
-- Titles and bodies are AES-256-GCM ciphertext (see src/letters/seal.ts); nothing here is plaintext prose.

CREATE TABLE accounts (
  id TEXT PRIMARY KEY,
  handle TEXT NOT NULL UNIQUE,
  display_name TEXT NOT NULL,
  github_login TEXT UNIQUE,
  created_at TEXT NOT NULL
);

CREATE TABLE passkeys (
  credential_id TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  public_key TEXT NOT NULL,
  counter INTEGER NOT NULL,
  transports TEXT NOT NULL,
  created_at TEXT NOT NULL,
  last_used_at TEXT
);
CREATE INDEX passkeys_account ON passkeys(account_id);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  account_id TEXT NOT NULL REFERENCES accounts(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL
);
CREATE INDEX sessions_account ON sessions(account_id);

CREATE TABLE challenges (
  id TEXT PRIMARY KEY,
  challenge TEXT NOT NULL,
  purpose TEXT NOT NULL,
  subject TEXT,
  expires_at TEXT NOT NULL
);

CREATE TABLE invites (
  token_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('new-account', 'add-device', 'correspond')),
  created_by TEXT NOT NULL REFERENCES accounts(id),
  display_name TEXT NOT NULL,
  handle TEXT NOT NULL,
  target_account TEXT REFERENCES accounts(id),
  created_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT
);

CREATE TABLE correspondences (
  id TEXT PRIMARY KEY,
  account_a TEXT NOT NULL REFERENCES accounts(id),
  account_b TEXT NOT NULL REFERENCES accounts(id),
  created_at TEXT NOT NULL,
  CHECK (account_a < account_b),
  UNIQUE (account_a, account_b)
);
CREATE INDEX correspondences_b ON correspondences(account_b);

CREATE TABLE letters (
  id TEXT PRIMARY KEY,
  correspondence_id TEXT NOT NULL REFERENCES correspondences(id),
  author_id TEXT NOT NULL REFERENCES accounts(id),
  number INTEGER,
  status TEXT NOT NULL CHECK (status IN ('draft', 'sent')),
  sealed TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  sent_at TEXT,
  read_at TEXT,
  UNIQUE (correspondence_id, number)
);
CREATE INDEX letters_thread ON letters(correspondence_id, status);
