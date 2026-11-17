-- Hosted sessions on the platform's own model are metered by time (T21d). The
-- studio reserves the call's longest duration at the per-minute rate when the
-- session is created and settles by the real duration when the page ends it.
-- engine_max_seconds and engine_rate_micros (micro-dollars per minute) are the
-- reservation's terms, kept so settling never depends on the config of the day;
-- ended_at is when the page said the call was over (null: still open).
ALTER TABLE live_sessions ADD COLUMN engine_max_seconds INTEGER;
ALTER TABLE live_sessions ADD COLUMN engine_rate_micros INTEGER;
ALTER TABLE live_sessions ADD COLUMN ended_at INTEGER;

-- The ledger gets a fourth kind of call, 'agent'. SQLite cannot change a CHECK
-- constraint in place, so the table is rebuilt with the same columns and rows.
CREATE TABLE budget_ledger_next (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  session_id TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('model', 'speech', 'transcribe', 'agent')),
  detail TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('reserved', 'settled')),
  reserved_micros INTEGER NOT NULL CHECK (reserved_micros >= 0),
  actual_micros INTEGER,
  charge_micros INTEGER NOT NULL CHECK (charge_micros >= 0),
  overrun INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  settled_at INTEGER
);
INSERT INTO budget_ledger_next
  (id, user_id, session_id, kind, detail, status, reserved_micros, actual_micros, charge_micros, overrun, created_at, settled_at)
SELECT id, user_id, session_id, kind, detail, status, reserved_micros, actual_micros, charge_micros, overrun, created_at, settled_at
FROM budget_ledger;
DROP TABLE budget_ledger;
ALTER TABLE budget_ledger_next RENAME TO budget_ledger;
CREATE INDEX budget_user ON budget_ledger (user_id);
CREATE INDEX budget_session ON budget_ledger (session_id);
CREATE INDEX budget_status ON budget_ledger (status, created_at);
