-- NOT an automatic migration. Run only after exact new Worker/cron verification
-- and owner approval. The old Worker references this table; a pre-cutover
-- binary/config rollback that writes source hashes is not privacy-safe.
DROP TABLE IF EXISTS heartbeats;
