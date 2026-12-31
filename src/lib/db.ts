import { createClient, type Client, type InArgs } from "@libsql/client";

let _client: Client | null = null;

export function getClient(): Client {
  if (_client) return _client;
  const url = process.env.TURSO_DATABASE_URL;
  if (!url) throw new Error("TURSO_DATABASE_URL is not set");
  _client = createClient({ url, authToken: process.env.TURSO_AUTH_TOKEN });
  return _client;
}

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS api_keys (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  name          TEXT    NOT NULL,
  key_hash      TEXT    NOT NULL UNIQUE,
  key_prefix    TEXT    NOT NULL,
  is_active     INTEGER NOT NULL DEFAULT 1,
  hourly_limit  INTEGER,
  created_at    INTEGER NOT NULL,
  last_used_at  INTEGER,
  task_count    INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS settings (
  key        TEXT PRIMARY KEY,
  value      TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tasks (
  id           TEXT PRIMARY KEY,
  api_key_id   INTEGER,
  task_type    TEXT    NOT NULL,
  status       TEXT    NOT NULL,
  website_url  TEXT,
  request      TEXT    NOT NULL,
  solution     TEXT,
  error_code   TEXT,
  error        TEXT,
  created_at   INTEGER   NOT NULL,
  finished_at  INTEGER,
  duration_ms  INTEGER
);

CREATE INDEX IF NOT EXISTS idx_tasks_created     ON tasks(created_at);
CREATE INDEX IF NOT EXISTS idx_tasks_key_created ON tasks(api_key_id, created_at);
`;

let _init: Promise<void> | null = null;

/** Idempotent migration for DBs created before the column existed. */
async function migrate(): Promise<void> {
  try {
    await getClient().execute("ALTER TABLE api_keys ADD COLUMN hourly_limit INTEGER");
  } catch (e) {
    const msg = String((e as Error).message);
    if (!/duplicate column/i.test(msg)) throw e;
  }
}

/** Creates tables if missing. Runs once per serverless instance (cheap). */
export function ensureSchema(): Promise<void> {
  if (!_init) {
    _init = getClient()
      .executeMultiple(SCHEMA)
      .then(migrate)
      .then(() => undefined)
      .catch((e) => {
        _init = null;
        throw e;
      });
  }
  return _init;
}

export async function query<T = Record<string, unknown>>(
  sql: string,
  args: InArgs = []
) {
  const rs = await getClient().execute({ sql, args });
  return rs.rows as unknown as T[];
}
