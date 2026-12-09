-- VibePaw api.vibepaw.app — zero-cost D1 schema (free tier only).
-- Design notes:
--   * NO raw IP addresses are ever stored. All voter/rate keys are
--     server-side daily-salted SHA-256 fingerprints computed in worker.js.
--   * heartbeats & rate_counters are WITHOUT ROWID lightweight tables.
--   * Only indexes strictly required by the hot read paths are kept.

CREATE TABLE IF NOT EXISTS pets (
  code TEXT PRIMARY KEY,                -- VP-XXXXXX, alphabet excludes 0/O/1/I
  name TEXT NOT NULL,
  author TEXT NOT NULL,
  ai_agent TEXT NOT NULL DEFAULT '',
  blueprint_json TEXT NOT NULL,         -- <= 16 KiB sanitized v2 whitelist JSON
  content_hash TEXT NOT NULL,           -- SHA-256 dedupe + frontend cache key
  likes_count INTEGER NOT NULL DEFAULT 0,
  adopts_count INTEGER NOT NULL DEFAULT 0,
  report_count INTEGER NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'active', -- 'active' | 'hidden'
  created_at INTEGER NOT NULL
);
-- Hot list path: status filter + popular/latest ordering.
CREATE INDEX IF NOT EXISTS idx_pets_status_created ON pets(status, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_pets_status_likes ON pets(status, likes_count DESC);
-- Dedupe lookup on publish.
CREATE INDEX IF NOT EXISTS idx_pets_content_hash ON pets(content_hash);

-- One like/adopt per (pet, kind, salted fingerprint). Composite PK prevents dup bumps.
CREATE TABLE IF NOT EXISTS pet_votes (
  pet_code TEXT NOT NULL,
  kind TEXT NOT NULL,                   -- 'like' | 'adopt'
  voter_hash TEXT NOT NULL,             -- daily-salted SHA-256, NEVER raw IP
  created_at INTEGER NOT NULL,
  PRIMARY KEY (pet_code, kind, voter_hash)
) WITHOUT ROWID;

-- Abuse reports: >= 3 distinct salted fingerprints auto-hides the pet.
CREATE TABLE IF NOT EXISTS pet_reports (
  pet_code TEXT NOT NULL,
  voter_hash TEXT NOT NULL,             -- daily-salted SHA-256, NEVER raw IP
  created_at INTEGER NOT NULL,
  PRIMARY KEY (pet_code, voter_hash)
) WITHOUT ROWID;

-- Anonymous presence heartbeats: secondary-index-free lightweight table.
-- session_hash = SHA-256 of a client short-lived random ticket (no device id / IP).
CREATE TABLE IF NOT EXISTS heartbeats (
  session_hash TEXT PRIMARY KEY,
  pet_kind TEXT NOT NULL,               -- 7 builtin pet ids or 'custom' (whitelist enforced)
  updated_at INTEGER NOT NULL
) WITHOUT ROWID;

-- Lightweight rate/budget counters keyed by salted hash buckets (NEVER raw IP).
CREATE TABLE IF NOT EXISTS rate_counters (
  bucket TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) WITHOUT ROWID;
