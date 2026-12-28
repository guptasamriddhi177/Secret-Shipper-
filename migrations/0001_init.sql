CREATE TABLE IF NOT EXISTS rsvps (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  codename TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  consent_version TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rsvps_created ON rsvps(created_at);
CREATE TABLE IF NOT EXISTS rate_limits (
  client_key TEXT NOT NULL,
  bucket INTEGER NOT NULL,
  count INTEGER NOT NULL CHECK (count >= 1),
  PRIMARY KEY (client_key, bucket)
);
CREATE INDEX IF NOT EXISTS idx_rate_bucket ON rate_limits(bucket);
