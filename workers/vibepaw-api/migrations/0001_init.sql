-- VibePaw api.vibepaw.app — zero-cost D1 schema (free tier only).
-- Design notes:
--   * The Worker persists only daily-salted fingerprints, not raw client IPs.
--   * Index write costs are included in the Worker's daily write budget.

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
-- Dedupe across all statuses, including hidden works and concurrent publishes.
CREATE UNIQUE INDEX IF NOT EXISTS idx_pets_content_hash ON pets(content_hash);

-- One like/adopt per (pet, kind, salted fingerprint). Composite PK prevents dup bumps.
CREATE TABLE IF NOT EXISTS pet_votes (
  pet_code TEXT NOT NULL,
  kind TEXT NOT NULL,                   -- 'like' | 'adopt'
  voter_hash TEXT NOT NULL,             -- daily-salted SHA-256, NEVER raw IP
  created_at INTEGER NOT NULL,
  PRIMARY KEY (pet_code, kind, voter_hash)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_pet_votes_created ON pet_votes(created_at);

-- Abuse reports: three distinct salted fingerprints in one UTC day hide the pet.
CREATE TABLE IF NOT EXISTS pet_reports (
  pet_code TEXT NOT NULL,
  window_day TEXT NOT NULL,             -- UTC YYYYMMDD
  voter_hash TEXT NOT NULL,             -- daily-salted SHA-256, NEVER raw IP
  created_at INTEGER NOT NULL,
  PRIMARY KEY (pet_code, window_day, voter_hash)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_pet_reports_created ON pet_reports(created_at);

-- Session and source hashes have separate daily-salted namespaces.
CREATE TABLE IF NOT EXISTS heartbeats (
  session_hash TEXT PRIMARY KEY,
  source_hash TEXT NOT NULL,
  pet_kind TEXT NOT NULL,               -- 7 builtin pet ids or 'custom' (whitelist enforced)
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_heartbeats_source_created ON heartbeats(source_hash, created_at);
CREATE INDEX IF NOT EXISTS idx_heartbeats_updated ON heartbeats(updated_at);

-- Rate counters keyed by salted hash buckets (NEVER raw IP).
CREATE TABLE IF NOT EXISTS rate_counters (
  bucket TEXT PRIMARY KEY,
  count INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_rate_counters_updated ON rate_counters(updated_at);

-- A reservation is issued only to the D1 batch that can fit under the daily cap.
CREATE TABLE IF NOT EXISTS write_budget (
  utc_day TEXT PRIMARY KEY,
  used INTEGER NOT NULL,
  reservation TEXT
) WITHOUT ROWID;
