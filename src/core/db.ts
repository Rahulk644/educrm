// The database interface, kept tiny so the same code runs on node:sqlite in the office
// and on an in-memory SQLite for tests and the browser preview.

export type Value = string | number | null;

export interface Db {
  all<T>(sql: string, ...params: Value[]): T[];
  get<T>(sql: string, ...params: Value[]): T | undefined;
  /** Runs a statement and returns how many rows it changed. */
  run(sql: string, ...params: Value[]): number;
  exec(sql: string): void;
  /** Runs `work` in one transaction. Nested calls join the outer one. */
  tx<T>(work: () => T): T;
}

export const SCHEMA = /* sql */ `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS teams (id TEXT PRIMARY KEY, name TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE,
  role TEXT NOT NULL CHECK (role IN ('counsellor', 'lead', 'manager')),
  team_id TEXT REFERENCES teams(id),
  password TEXT,
  programmes TEXT NOT NULL DEFAULT '[]',
  languages TEXT NOT NULL DEFAULT '[]',
  capacity INTEGER NOT NULL DEFAULT 60,
  desk_phone TEXT,
  available INTEGER NOT NULL DEFAULT 1,
  locked TEXT,
  left_at INTEGER,
  last_assigned_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS devices (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  public_key TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'revoked')),
  pair_code TEXT,
  requested_at INTEGER NOT NULL,
  approved_by TEXT,
  approved_at INTEGER,
  last_seen_at INTEGER,
  last_ip TEXT,
  last_user TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  device_id TEXT NOT NULL REFERENCES devices(id),
  created_at INTEGER NOT NULL,
  seen_at INTEGER NOT NULL
);

-- No phone or email here. Contacts live in their own table, encrypted.
CREATE TABLE IF NOT EXISTS students (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  programme TEXT,
  city TEXT,
  language TEXT,
  source TEXT NOT NULL,
  stage TEXT NOT NULL,
  stage_at INTEGER NOT NULL,
  furthest INTEGER NOT NULL DEFAULT 0,
  owner_id TEXT REFERENCES users(id),
  team_id TEXT REFERENCES teams(id),
  created_at INTEGER NOT NULL,
  first_due_at INTEGER,
  first_contacted_at INTEGER,
  waiting_since INTEGER,
  last_activity_at INTEGER NOT NULL,
  last_channel TEXT,
  last_event_id TEXT,
  follow_up_at INTEGER,
  follow_up_note TEXT,
  minor INTEGER NOT NULL DEFAULT 0,
  guardian_consent INTEGER NOT NULL DEFAULT 0,
  consent TEXT NOT NULL CHECK (consent IN ('given', 'notice', 'withdrawn')),
  consent_at INTEGER,
  consent_via TEXT,
  lost_reason TEXT,
  erase_after INTEGER,
  erased_at INTEGER
);
CREATE INDEX IF NOT EXISTS students_owner ON students(owner_id, last_activity_at DESC);
CREATE INDEX IF NOT EXISTS students_team ON students(team_id, last_activity_at DESC);
CREATE INDEX IF NOT EXISTS students_recent ON students(last_activity_at DESC);

-- The vault: value is AES-256-GCM, lookup is a keyed hash for matching, masked is what staff see.
CREATE TABLE IF NOT EXISTS contacts (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id),
  kind TEXT NOT NULL CHECK (kind IN ('phone', 'email', 'whatsapp')),
  label TEXT NOT NULL,
  value TEXT NOT NULL,
  lookup TEXT NOT NULL,
  masked TEXT NOT NULL,
  is_primary INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS contacts_lookup ON contacts(lookup);
CREATE INDEX IF NOT EXISTS contacts_student ON contacts(student_id, is_primary DESC);

-- One timeline for every channel.
CREATE TABLE IF NOT EXISTS events (
  id TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id),
  at INTEGER NOT NULL,
  channel TEXT,
  direction TEXT NOT NULL CHECK (direction IN ('in', 'out', 'internal')),
  kind TEXT NOT NULL,
  body TEXT,
  meta TEXT NOT NULL DEFAULT '{}',
  user_id TEXT,
  provider_id TEXT,
  status TEXT
);
CREATE INDEX IF NOT EXISTS events_student ON events(student_id, at);
CREATE INDEX IF NOT EXISTS events_at ON events(at);
CREATE UNIQUE INDEX IF NOT EXISTS events_provider ON events(channel, provider_id) WHERE provider_id IS NOT NULL;

-- What passed through the gateway, and what failed and needs another try.
CREATE TABLE IF NOT EXISTS gateway_log (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  channel TEXT NOT NULL,
  direction TEXT NOT NULL,
  ok INTEGER NOT NULL,
  ms REAL NOT NULL,
  reason TEXT,
  event_id TEXT,
  payload TEXT,
  attempts INTEGER NOT NULL DEFAULT 1,
  next_try_at INTEGER
);
CREATE INDEX IF NOT EXISTS gateway_log_at ON gateway_log(at);
CREATE INDEX IF NOT EXISTS gateway_log_failed ON gateway_log(ok, next_try_at);

CREATE TABLE IF NOT EXISTS chats (
  token_hash TEXT PRIMARY KEY,
  student_id TEXT NOT NULL REFERENCES students(id),
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  student_id TEXT NOT NULL REFERENCES students(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  event_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  started_at INTEGER,
  ended_at INTEGER
);

CREATE TABLE IF NOT EXISTS alerts (
  id TEXT PRIMARY KEY,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  title TEXT NOT NULL,
  detail TEXT NOT NULL,
  user_id TEXT,
  seen INTEGER NOT NULL DEFAULT 0
);

-- Append-only. The triggers stop edits through SQL; the hash chain exposes edits made any other way.
CREATE TABLE IF NOT EXISTS access_log (
  seq INTEGER PRIMARY KEY,
  at INTEGER NOT NULL,
  user_id TEXT,
  who TEXT,
  device_id TEXT,
  device TEXT,
  ip TEXT,
  action TEXT NOT NULL,
  student_id TEXT,
  ok INTEGER NOT NULL,
  detail TEXT NOT NULL,
  prev TEXT NOT NULL,
  hash TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS access_log_student ON access_log(student_id, seq DESC);
CREATE INDEX IF NOT EXISTS access_log_action ON access_log(action, at);
-- How long the log should be. Without it, someone could cut the newest entries off and the rest would still fit together.
CREATE TABLE IF NOT EXISTS access_log_end (id INTEGER PRIMARY KEY CHECK (id = 1), seal TEXT NOT NULL);
CREATE TRIGGER IF NOT EXISTS access_log_no_update BEFORE UPDATE ON access_log
  BEGIN SELECT RAISE(ABORT, 'The access log cannot be changed'); END;
CREATE TRIGGER IF NOT EXISTS access_log_no_delete BEFORE DELETE ON access_log
  BEGIN SELECT RAISE(ABORT, 'The access log cannot be deleted'); END;
`;
