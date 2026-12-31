import { z } from "zod";
import { verifyApiKey } from "@/lib/apikeys";
import { ERR } from "@/lib/errors";
import { fail, failFrom, ok, readJson } from "@/lib/http";
import { ensureSchema, query } from "@/lib/db";
import { effectiveHourlyLimit } from "@/lib/ratelimit";
import { getSettings } from "@/lib/settings";

export const runtime = "nodejs";

const bodySchema = z.object({ clientKey: z.string().min(1) });

/** Capsolver-compatible shape, but with real usage numbers instead of credits. */
export async function POST(req: Request) {
  try {
    const parsed = bodySchema.safeParse(await readJson(req));
    if (!parsed.success) return fail(ERR.BAD_PARAMETERS, "Expected JSON body { clientKey }");
    const key = await verifyApiKey(parsed.data.clientKey);
    if (!key) return fail(ERR.KEY_DOES_NOT_EXIST, "Unknown clientKey", 403);
    if (!key.is_active) return fail(ERR.KEY_INACTIVE, "This API key has been revoked", 403);

    const settings = await getSettings();
    await ensureSchema();
    const since = Date.now() - 60 * 60 * 1000;
    const byType = await query<{ task_type: string; status: string; n: number }>(
      "SELECT task_type, status, COUNT(*) AS n FROM tasks WHERE api_key_id = ? GROUP BY task_type, status",
      [key.id]
    );
    const hourly = await query<{ n: number }>("SELECT COUNT(*) AS n FROM tasks WHERE api_key_id = ? AND created_at > ?", [
      key.id,
      since,
    ]);

    const summary: Record<string, { total: number; ready: number; failed: number }> = {};
    for (const r of byType) {
      const s = (summary[r.task_type] ??= { total: 0, ready: 0, failed: 0 });
      s.total += Number(r.n);
      if (r.status === "ready") s.ready += Number(r.n);
      if (r.status === "failed") s.failed += Number(r.n);
    }
    const hourlyUsed = Number(hourly[0]?.n ?? 0);
    return ok({
      keyName: key.name,
      tasksTotal: key.task_count,
      hourlyLimit: effectiveHourlyLimit(key, settings.solve.tasksPerHour),
      hourlyUsed,
      byType: summary,
    });
  } catch (e) {
    return failFrom(e);
  }
}
