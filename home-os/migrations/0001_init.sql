-- Home OS schema. One deployment serves one household.

CREATE TABLE household (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  name TEXT NOT NULL,
  temp_unit TEXT NOT NULL DEFAULT 'F' CHECK (temp_unit IN ('F', 'C')),
  timezone TEXT NOT NULL DEFAULT 'America/New_York',
  require_passkey_for_access INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'member', 'guest')),
  webauthn_user_id TEXT NOT NULL UNIQUE,
  created_at INTEGER NOT NULL
);

CREATE TABLE passkeys (
  id TEXT PRIMARY KEY,              -- credential id, base64url
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  public_key TEXT NOT NULL,         -- base64url
  counter INTEGER NOT NULL DEFAULT 0,
  transports TEXT,                  -- JSON array
  label TEXT,
  created_at INTEGER NOT NULL,
  last_used_at INTEGER
);
CREATE INDEX passkeys_user ON passkeys(user_id);

CREATE TABLE sessions (
  id_hash TEXT PRIMARY KEY,         -- sha256 of the cookie value; the value itself is never stored
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  user_agent TEXT
);
CREATE INDEX sessions_user ON sessions(user_id);

CREATE TABLE challenges (
  id TEXT PRIMARY KEY,
  purpose TEXT NOT NULL,
  challenge TEXT NOT NULL,
  user_id TEXT,
  data TEXT,
  expires_at INTEGER NOT NULL
);

CREATE TABLE invites (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('owner', 'member', 'guest')),
  created_by TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL,
  used_at INTEGER
);

CREATE TABLE integrations (
  id TEXT PRIMARY KEY,
  status TEXT NOT NULL CHECK (status IN ('connected', 'error', 'disconnected')),
  credentials TEXT,                 -- AES-GCM encrypted JSON
  state TEXT,                       -- non-secret JSON (e.g. location id, demo device state)
  last_sync_at INTEGER,
  last_error TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE devices (
  id TEXT PRIMARY KEY,              -- "<integration>:<external id>"
  integration TEXT NOT NULL,
  name TEXT NOT NULL,
  room TEXT,
  kind TEXT NOT NULL,
  online INTEGER,                   -- 1, 0, or NULL when the service doesn't say
  state TEXT NOT NULL,              -- JSON: normalized values
  reported TEXT NOT NULL,           -- JSON: field -> ms timestamp the service reported it
  commands TEXT NOT NULL,           -- JSON: commands this device's API supports
  meta TEXT,                        -- JSON: limits, available modes
  checked_at INTEGER NOT NULL,      -- when Home OS last read this device from the service
  hidden INTEGER NOT NULL DEFAULT 0,
  removed INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE pending_commands (
  id TEXT PRIMARY KEY,
  device_id TEXT NOT NULL,
  user_id TEXT,
  source TEXT,                      -- person or routine that sent it
  command TEXT NOT NULL,
  value TEXT,
  expect TEXT NOT NULL,             -- JSON {field, value}
  status TEXT NOT NULL CHECK (status IN ('pending', 'confirmed', 'unconfirmed', 'failed')),
  created_at INTEGER NOT NULL,
  deadline_at INTEGER NOT NULL,
  resolved_at INTEGER,
  error TEXT
);
CREATE INDEX pending_status ON pending_commands(status);

CREATE TABLE events (
  id TEXT PRIMARY KEY,
  ts INTEGER NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('access', 'alert', 'camera', 'climate', 'device', 'command', 'routine', 'system')),
  device_id TEXT,
  field TEXT,
  value TEXT,
  title TEXT NOT NULL,
  detail TEXT,
  user_id TEXT,
  source TEXT NOT NULL              -- which service or person the fact came from
);
CREATE INDEX events_ts ON events(ts DESC);
CREATE INDEX events_device ON events(device_id, ts DESC);

CREATE TABLE routines (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  pinned INTEGER NOT NULL DEFAULT 0,
  trigger TEXT NOT NULL,            -- JSON
  actions TEXT NOT NULL,            -- JSON
  created_by TEXT,
  created_at INTEGER NOT NULL,
  last_run_at INTEGER,
  last_result TEXT
);

CREATE TABLE snoozes (
  key TEXT PRIMARY KEY,
  until_at INTEGER NOT NULL
);

CREATE TABLE api_usage (
  integration TEXT NOT NULL,
  month TEXT NOT NULL,              -- YYYY-MM
  calls INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (integration, month)
);
