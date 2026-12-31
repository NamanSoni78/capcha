import { ensureSchema, getClient, query } from "./db";
import { randomToken, sha256 } from "./crypto";

export const KEY_PREFIX = "csk_";

export type ApiKeyRow = {
  id: number;
  name: string;
  key_hash: string;
  key_prefix: string;
  is_active: number;
  /** NULL → use the global solve.tasksPerHour limit; otherwise this key's own hourly cap. */
  hourly_limit: number | null;
  created_at: number;
  last_used_at: number | null;
  task_count: number;
};

export type ApiKeyPublic = Omit<ApiKeyRow, "key_hash">;

export async function createApiKey(
  name: string,
  hourlyLimit: number | null = null
): Promise<{ id: number; name: string; key: string; key_prefix: string; hourly_limit: number | null }> {
  await ensureSchema();
  const key = KEY_PREFIX + randomToken(24);
  const rs = await getClient().execute({
    sql: "INSERT INTO api_keys (name, key_hash, key_prefix, is_active, hourly_limit, created_at) VALUES (?, ?, ?, 1, ?, ?)",
    args: [name, sha256(key), key.slice(0, 11), hourlyLimit, Date.now()],
  });
  return { id: Number(rs.lastInsertRowid), name, key, key_prefix: key.slice(0, 11), hourly_limit: hourlyLimit };
}

/** Looks a key up by its hash. Returns null for unknown or revoked keys. */
export async function verifyApiKey(key: string): Promise<ApiKeyRow | null> {
  await ensureSchema();
  const rows = await query<ApiKeyRow>("SELECT * FROM api_keys WHERE key_hash = ?", [sha256(key)]);
  const row = rows[0];
  if (!row) return null;
  if (!row.is_active) return row;
  await getClient().execute("UPDATE api_keys SET last_used_at = ? WHERE id = ?", [Date.now(), row.id]);
  return row;
}

export async function bumpTaskCount(id: number): Promise<void> {
  await getClient().execute("UPDATE api_keys SET task_count = task_count + 1 WHERE id = ?", [id]);
}

export async function listApiKeys(): Promise<ApiKeyPublic[]> {
  await ensureSchema();
  const rows = await query<ApiKeyRow>("SELECT * FROM api_keys ORDER BY id DESC");
  return rows.map(({ key_hash: _omit, ...rest }) => rest);
}

export async function setApiKeyActive(id: number, active: boolean): Promise<void> {
  await getClient().execute("UPDATE api_keys SET is_active = ? WHERE id = ?", [active ? 1 : 0, id]);
}

export async function setApiKeyLimit(id: number, hourlyLimit: number | null): Promise<void> {
  await ensureSchema();
  await getClient().execute("UPDATE api_keys SET hourly_limit = ? WHERE id = ?", [hourlyLimit, id]);
}

export async function deleteApiKey(id: number): Promise<void> {
  await getClient().execute("DELETE FROM api_keys WHERE id = ?", [id]);
}
