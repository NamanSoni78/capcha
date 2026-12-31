import { ApiError } from "./errors";
import { getSettings, readiness } from "./settings";
import { finishTask, getTaskRow, type TaskRow } from "./tasks";
import type { Solver, SolveContext } from "@/solvers";

export type SolveOutcome = Extract<TaskRow, { status: "ready" | "failed" }>;

/** Runs a solver for a task and records the outcome in the DB. Never throws. */
export async function solveNow(row: TaskRow, solver: Solver<any>, startedAt: number): Promise<TaskRow> {
  const settings = await getSettings();
  const timeoutMs = settings.solve.timeoutMs;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(timeoutMs - (Date.now() - startedAt), 1_000));
  const ctx: SolveContext = { settings, deadlineMs: startedAt + timeoutMs, startedAt, signal: controller.signal };

  try {
    if (solver.needs !== "none") {
      const ready = await readiness();
      if (!ready[solver.needs]) {
        throw new ApiError(
          "ERROR_NOT_CONFIGURED",
          `The "${solver.needs}" integration is not configured yet. Sign in to /admin and complete Settings.`
        );
      }
    }
    const solution = await solver.solve(JSON.parse(row.request), ctx);
    await finishTask(row.id, { solution }, startedAt);
  } catch (e) {
    const name = (e as { name?: string } | null)?.name;
    const code =
      e instanceof ApiError ? e.code : name === "TimeoutError" || name === "AbortError" ? "ERROR_TIMEOUT" : "ERROR_INTERNAL";
    const message = e instanceof Error ? e.message : String(e);
    await finishTask(row.id, { errorCode: code, error: message }, startedAt);
  } finally {
    clearTimeout(timer);
  }
  return (await getTaskRow(row.id)) ?? row;
}

export function describeZodError(error: { issues: { path: PropertyKey[]; message: string }[] }): string {
  return error.issues.map((i) => `${i.path.map(String).join(".") || "(root)"}: ${i.message}`).join("; ");
}
