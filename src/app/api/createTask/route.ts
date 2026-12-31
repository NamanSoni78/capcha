import { z } from "zod";
import { bumpTaskCount, verifyApiKey } from "@/lib/apikeys";
import { ERR } from "@/lib/errors";
import { fail, failFrom, ok, readJson } from "@/lib/http";
import { checkRateLimit } from "@/lib/ratelimit";
import { describeZodError, solveNow } from "@/lib/run";
import { getSettings, readiness } from "@/lib/settings";
import { insertTask } from "@/lib/tasks";
import { getSolver, SOLVERS } from "@/solvers";

export const runtime = "nodejs";
export const maxDuration = 300;

const bodySchema = z.object({
  clientKey: z.string().min(1),
  task: z.object({ type: z.string().min(1) }).passthrough(),
});

export async function POST(req: Request) {
  try {
    const parsed = bodySchema.safeParse(await readJson(req));
    if (!parsed.success) return fail(ERR.BAD_PARAMETERS, describeZodError(parsed.error));
    const { clientKey, task } = parsed.data;

    const key = await verifyApiKey(clientKey);
    if (!key) return fail(ERR.KEY_DOES_NOT_EXIST, "Unknown clientKey", 403);
    if (!key.is_active) return fail(ERR.KEY_INACTIVE, "This API key has been revoked", 403);

    const solver = getSolver(task.type);
    if (!solver) {
      return fail(ERR.TASK_NOT_SUPPORTED, `Unsupported task type "${task.type}". Supported: ${SOLVERS.map((s) => s.type).join(", ")}`);
    }
    const payload = solver.schema.safeParse(task);
    if (!payload.success) return fail(ERR.BAD_PARAMETERS, describeZodError(payload.error));

    const settings = await getSettings();
    const rl = await checkRateLimit(key, settings.solve.tasksPerHour);
    if (!rl.ok) return fail(ERR.RATE_LIMITED, `Hourly limit reached (${rl.limit} tasks/hour for this key). Retry later.`, 429);

    if (solver.needs !== "none") {
      const ready = await readiness();
      if (!ready[solver.needs]) {
        return fail(
          ERR.NOT_CONFIGURED,
          `The "${solver.needs}" integration is not configured yet. Ask the service owner to finish Settings in /admin.`,
          503
        );
      }
    }

    const startedAt = Date.now();
    const row = await insertTask({
      keyId: key.id,
      type: solver.type,
      task: payload.data as Record<string, unknown>,
      websiteUrl: (payload.data as { websiteURL?: string }).websiteURL,
    });
    await bumpTaskCount(key.id);

    const solved = await solveNow(row, solver, startedAt);
    return ok({
      taskId: solved.id,
      status: solved.status,
      solveTimeMs: solved.duration_ms,
      ...(solved.status === "ready"
        ? { solution: JSON.parse(solved.solution ?? "{}") }
        : { errorCode: solved.error_code ?? ERR.SOLVER_FAILED, errorDescription: solved.error ?? "Solve failed" }),
    });
  } catch (e) {
    return failFrom(e);
  }
}

export async function GET() {
  return ok({
    endpoint: "/api/createTask",
    method: "POST",
    body: { clientKey: "csk_...", task: { type: "…", "...": "…" } },
    supportedTypes: SOLVERS.map((s) => s.type),
  });
}
