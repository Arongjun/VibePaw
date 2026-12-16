-- Stage 1 of presence cutover. Old Worker stays compatible; no source hash
-- or unused creation timestamp is copied to the new live table.
CREATE TABLE IF NOT EXISTS presence_heartbeats (
  session_hash TEXT PRIMARY KEY,
  pet_kind TEXT NOT NULL,
  updated_at INTEGER NOT NULL
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_presence_heartbeats_updated ON presence_heartbeats(updated_at);

-- Global time bucket and count only. No network or device identifiers.
CREATE TABLE IF NOT EXISTS presence_admissions (
  bucket INTEGER PRIMARY KEY,
  count INTEGER NOT NULL CHECK (count >= 0)
);

INSERT OR IGNORE INTO presence_heartbeats (session_hash, pet_kind, updated_at)
SELECT session_hash, pet_kind, updated_at FROM heartbeats
WHERE updated_at >= (unixepoch() - 90 * 60) * 1000;
