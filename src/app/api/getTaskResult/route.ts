import { z } from "zod";
import { verifyApiKey } from "@/lib/apikeys";
import { ERR } from "@/lib/errors";
import { fail, failFrom, ok, readJson } from "@/lib/http";
import { solveNow } from "@/lib/run";
import { claimTask, failTask, getTaskRow, toTaskOut } from "@/lib/tasks";
import { getSolver } from "@/solvers";

export const runtime = "nodejs";
export const maxDuration = 300;

const bodySchema = z.object({ clientKey: z.string().min(1), taskId: z.string().min(1) });

export async function POST(req: Request) {
  try {
    const parsed = bodySchema.safeParse(await readJson(req));
    if (!parsed.success) return fail(ERR.BAD_PARAMETERS, "Expected JSON body { clientKey, taskId }");
    const { clientKey, taskId } = parsed.data;

    const key = await verifyApiKey(clientKey);
    if (!key) return fail(ERR.KEY_DOES_NOT_EXIST, "Unknown clientKey", 403);
    if (!key.is_active) return fail(ERR.KEY_INACTIVE, "This API key has been revoked", 403);

    let row = await getTaskRow(taskId);
    if (!row || row.api_key_id !== key.id) return fail(ERR.TASKID_INVALID, "No task with this id for this key", 404);

    // Recovery path: a task left pending (e.g. the creating request died) is solved now,
    // unless its payload contained inline blobs that are not retained.
    if (row.status === "pending") {
      if (/\[base64 ·/.test(row.request)) {
        await failTask(row.id, "ERROR_TASK_EXPIRED", "This task carried inline image/audio data that is not stored; create a new task.");
      } else {
        const solver = getSolver(row.task_type);
        if (solver && (await claimTask(row.id))) {
          row = await solveNow(row, solver, Date.now());
        }
      }
    }

    const out = toTaskOut(row);
    return ok({
      taskId: out.id,
      status: out.status,
      createTime: Math.floor(out.created_at / 1000),
      endTime: out.finished_at ? Math.floor(out.finished_at / 1000) : null,
      solveTimeMs: out.duration_ms,
      ...(out.status === "ready"
        ? { solution: out.solution }
        : out.status === "failed"
          ? { errorCode: out.error_code ?? ERR.SOLVER_FAILED, errorDescription: out.error ?? "Solve failed" }
          : {}),
    });
  } catch (e) {
    return failFrom(e);
  }
}
