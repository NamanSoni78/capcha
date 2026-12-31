import { randomUUID } from "node:crypto";
import { ensureSchema, getClient, query } from "./db";

export type TaskStatus = "pending" | "processing" | "ready" | "failed";

export type TaskRow = {
  id: string;
  api_key_id: number | null;
  task_type: string;
  status: TaskStatus;
  website_url: string | null;
  request: string;
  solution: string | null;
  error_code: string | null;
  error: string | null;
  created_at: number;
  finished_at: number | null;
  duration_ms: number | null;
};

export type TaskOut = Omit<TaskRow, "request" | "solution"> & {
  request: Record<string, unknown>;
  solution: Record<string, unknown> | null;
};

const BLOB_KEYS = new Set(["body", "piece", "audioBody", "background", "image"]);

/** Replaces inline base64 payloads with size markers so logs stay readable and small. */
export function redactTask(task: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(task)) {
    if ((BLOB_KEYS.has(k) || /base64/i.test(k)) && typeof v === "string" && v.length > 200) {
      out[k] = `[base64 · ${v.length} chars]`;
    } else if (k === "proxy" && v && typeof v === "object") {
      const p = { ...(v as Record<string, unknown>) };
      if (p.password) p.password = "***";
      out[k] = p;
    } else {
      out[k] = v;
    }
  }
  return out;
}

export async function insertTask(input: {
  keyId: number | null;
  type: string;
  task: Record<string, unknown>;
  websiteUrl?: string;
}): Promise<TaskRow> {
  await ensureSchema();
  const id = randomUUID();
  const now = Date.now();
  await getClient().execute({
    sql: `INSERT INTO tasks (id, api_key_id, task_type, status, website_url, request, created_at)
          VALUES (?, ?, ?, 'pending', ?, ?, ?)`,
    args: [id, input.keyId, input.type, input.websiteUrl ?? null, JSON.stringify(redactTask(input.task)), now],
  });
  return {
    id,
    api_key_id: input.keyId,
    task_type: input.type,
    status: "pending",
    website_url: input.websiteUrl ?? null,
    request: JSON.stringify(input.task),
    solution: null,
    error_code: null,
    error: null,
    created_at: now,
    finished_at: null,
    duration_ms: null,
  };
}

export async function getTaskRow(id: string): Promise<TaskRow | null> {
  const rows = await query<TaskRow>("SELECT * FROM tasks WHERE id = ?", [id]);
  return rows[0] ?? null;
}

/** Atomic pending→processing. Returns false when someone else already claimed it. */
export async function claimTask(id: string): Promise<boolean> {
  const rs = await getClient().execute({
    sql: "UPDATE tasks SET status = 'processing' WHERE id = ? AND status = 'pending'",
    args: [id],
  });
  return Number(rs.rowsAffected) === 1;
}

export async function finishTask(
  id: string,
  result: { solution: Record<string, unknown> } | { errorCode: string; error: string },
  startedAt: number
): Promise<void> {
  const now = Date.now();
  await getClient().execute({
    sql: `UPDATE tasks SET status = ?, solution = ?, error_code = ?, error = ?, finished_at = ?, duration_ms = ? WHERE id = ?`,
    args: [
      "solution" in result ? "ready" : "failed",
      "solution" in result ? JSON.stringify(result.solution) : null,
      "solution" in result ? null : result.errorCode,
      "solution" in result ? null : result.error,
      now,
      now - startedAt,
      id,
    ],
  });
}

/** Mark a task failed without a solve (used when validation happens after insert). */
export async function failTask(id: string, errorCode: string, error: string): Promise<void> {
  await finishTask(id, { errorCode, error }, Date.now());
}

export function toTaskOut(row: TaskRow): TaskOut {
  return {
    ...row,
    request: safeParse(row.request),
    solution: row.solution ? safeParse(row.solution) : null,
  };
}

function safeParse(s: string | null): Record<string, unknown> {
  if (!s) return {};
  try {
    const v = JSON.parse(s);
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export async function recentTasks(limit = 50): Promise<TaskOut[]> {
  await ensureSchema();
  const rows = await query<TaskRow>("SELECT * FROM tasks ORDER BY created_at DESC LIMIT ?", [Math.min(Math.max(limit, 1), 200)]);
  return rows.map(toTaskOut);
}

export async function usageSummary(): Promise<{
  total: number;
  last24h: number;
  last7d: number;
  ready: number;
  failed: number;
  avgDurationMs: number | null;
  byType: Record<string, { total: number; ready: number; failed: number }>;
}> {
  // Can be the first database access on a fresh deployment, so make sure the tables exist.
  await ensureSchema();
  const rows = await query<{ status: string; task_type: string; duration_ms: number | null; created_at: number }>(
    "SELECT status, task_type, duration_ms, created_at FROM tasks"
  );
  const now = Date.now();
  const byType: Record<string, { total: number; ready: number; failed: number }> = {};
  let ready = 0;
  let failed = 0;
  let durSum = 0;
  let durN = 0;
  let last24h = 0;
  let last7d = 0;
  for (const r of rows) {
    const b = (byType[r.task_type] ??= { total: 0, ready: 0, failed: 0 });
    b.total += 1;
    if (r.status === "ready") {
      ready += 1;
      b.ready += 1;
    } else if (r.status === "failed") {
      failed += 1;
      b.failed += 1;
    }
    if (r.duration_ms != null) {
      durSum += r.duration_ms;
      durN += 1;
    }
    if (r.created_at > now - 86_400_000) last24h += 1;
    if (r.created_at > now - 7 * 86_400_000) last7d += 1;
  }
  return { total: rows.length, last24h, last7d, ready, failed, avgDurationMs: durN ? Math.round(durSum / durN) : null, byType };
}
