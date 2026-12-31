import { ensureSchema, query } from "./db";
import type { ApiKeyRow } from "./apikeys";

/** NULL limit on the key → fall back to the global setting. */
export function effectiveHourlyLimit(key: { hourly_limit: number | null }, globalLimit: number): number {
  return key.hourly_limit ?? globalLimit;
}

export async function hourlyUsage(keyId: number): Promise<number> {
  await ensureSchema();
  const rows = await query<{ n: number }>(
    "SELECT COUNT(*) AS n FROM tasks WHERE api_key_id = ? AND created_at > ?",
    [keyId, Date.now() - 60 * 60 * 1000]
  );
  return Number(rows[0]?.n ?? 0);
}

export async function checkRateLimit(key: ApiKeyRow, globalLimit: number) {
  const limit = effectiveHourlyLimit(key, globalLimit);
  const used = await hourlyUsage(key.id);
  return { ok: used < limit, used, limit, remaining: Math.max(0, limit - used) };
}
