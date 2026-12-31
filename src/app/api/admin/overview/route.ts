import { requireAdmin } from "@/lib/auth";
import { failFrom, ok } from "@/lib/http";
import { getMaskedSettings, readiness } from "@/lib/settings";
import { usageSummary } from "@/lib/tasks";
import { SOLVER_META } from "@/solvers";

export const runtime = "nodejs";

/** Everything the dashboard's Overview tab needs, in one call. */
export async function GET(req: Request) {
  try {
    requireAdmin(req);
    const [usage, ready, settings] = await Promise.all([usageSummary(), readiness(), getMaskedSettings()]);
    return ok({ usage, ready, settings, solvers: SOLVER_META });
  } catch (e) {
    return failFrom(e);
  }
}
