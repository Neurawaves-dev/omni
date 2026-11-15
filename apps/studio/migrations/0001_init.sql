-- Omni studio schema. Times are milliseconds since the epoch; money is integer
-- micro-dollars (1 USD = 1000000). Apply with:
--   wrangler d1 migrations apply omni-studio --local   (or --remote, by the owner)

-- Judge and owner accounts, seeded by scripts/seed-judges.ts. password_hash is
-- pbkdf2-sha256$<iterations>$<salt>$<hash> (base64url). cap_micros overrides
-- STUDIO_USER_CAP_USD for one user when set.
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  role TEXT NOT NULL DEFAULT 'judge' CHECK (role IN ('judge', 'owner')),
  cap_micros INTEGER CHECK (cap_micros IS NULL OR cap_micros >= 0),
  disabled INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

-- Login sessions. The cookie holds a random token; only its SHA-256 is stored.
CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  csrf TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX sessions_user ON sessions (user_id);
CREATE INDEX sessions_expiry ON sessions (expires_at);

-- Every login attempt. A row is written as a failure before the password is
-- checked (so parallel guesses cannot overrun the limit) and flipped to ok = 1
-- on success.
CREATE TABLE login_attempts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT NOT NULL,
  ip TEXT NOT NULL,
  ok INTEGER NOT NULL DEFAULT 0,
  at INTEGER NOT NULL
);
CREATE INDEX login_attempts_user ON login_attempts (username, at);
CREATE INDEX login_attempts_ip ON login_attempts (ip, at);

-- Fixed-window rate limits (for example "transcribe:<user>").
CREATE TABLE rate_hits (
  bucket TEXT NOT NULL,
  at INTEGER NOT NULL
);
CREATE INDEX rate_hits_bucket ON rate_hits (bucket, at);

-- The budget ledger. A paid call inserts a reserved row priced from its
-- estimate, only if the studio total, the user's total and the live session's
-- total stay under their caps (one atomic INSERT ... SELECT ... WHERE), then
-- settles it with the actual cost. charge_micros is what counts against the
-- caps now: the reservation while reserved, the actual cost once settled.
CREATE TABLE budget_ledger (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  session_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('model', 'speech', 'transcribe')),
  detail TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('reserved', 'settled')),
  reserved_micros INTEGER NOT NULL CHECK (reserved_micros >= 0),
  actual_micros INTEGER,
  charge_micros INTEGER NOT NULL CHECK (charge_micros >= 0),
  overrun INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  settled_at INTEGER
);
CREATE INDEX budget_user ON budget_ledger (user_id);
CREATE INDEX budget_session ON budget_ledger (session_id);
CREATE INDEX budget_status ON budget_ledger (status, created_at);

-- Live lessons. Each has a Durable Object (named by id) holding its state, the
-- scene summary, cue events and the session's budget meter.
CREATE TABLE live_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX live_sessions_user ON live_sessions (user_id);

-- Render metadata. The file is in R2 under r2_key.
CREATE TABLE renders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  content_type TEXT NOT NULL,
  bytes INTEGER NOT NULL CHECK (bytes > 0),
  width INTEGER,
  height INTEGER,
  fps REAL,
  duration REAL,
  r2_key TEXT NOT NULL,
  etag TEXT,
  status TEXT NOT NULL CHECK (status IN ('pending', 'ready')),
  created_at INTEGER NOT NULL,
  uploaded_at INTEGER
);
CREATE INDEX renders_user ON renders (user_id, created_at);
