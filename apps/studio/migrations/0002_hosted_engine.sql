-- The hosted agent engine (T21b). A live session runs either Omni's own
-- engine or the hosted one. For a hosted session the studio mints a random
-- per-session key that the platform sends to the chat route; only its SHA-256
-- is stored. engine_session is the platform's own id for the session.
ALTER TABLE live_sessions ADD COLUMN engine TEXT NOT NULL DEFAULT 'omni' CHECK (engine IN ('omni', 'hosted'));
ALTER TABLE live_sessions ADD COLUMN engine_key_hash TEXT;
ALTER TABLE live_sessions ADD COLUMN engine_session TEXT;
