import type { ZodTypeDef, ZodType } from "zod";
import type { Settings } from "@/lib/settings";

export type SolveContext = {
  settings: Settings;
  /** Epoch ms after which the solver should give up. */
  deadlineMs: number;
  startedAt: number;
  signal: AbortSignal;
};

export type SolverNeed = "llm" | "stt" | "e2b" | "none";

export interface Solver<T = Record<string, unknown>> {
  type: string;
  title: string;
  description: string;
  needs: SolverNeed;
  schema: ZodType<T, ZodTypeDef, any>;
  solve(task: T, ctx: SolveContext): Promise<Record<string, unknown>>;
}

/** Remaining time in the current task's budget, clamped to [min, max]. */
export function remaining(ctx: SolveContext, min = 0, max = Number.POSITIVE_INFINITY): number {
  return Math.min(Math.max(ctx.deadlineMs - Date.now(), min), max);
}

export function throwIfAborted(ctx: SolveContext): void {
  if (ctx.signal.aborted || Date.now() > ctx.deadlineMs) {
    const err = new Error("The task exceeded its time budget");
    err.name = "TimeoutError";
    throw err;
  }
}
