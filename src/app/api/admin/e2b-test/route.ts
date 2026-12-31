import { requireAdmin } from "@/lib/auth";
import { smokeTestSandbox } from "@/lib/e2b";
import { failFrom, ok } from "@/lib/http";

export const runtime = "nodejs";
export const maxDuration = 180;

/** Spins up a sandbox, launches Chromium, reports versions. Verifies key + template. */
export async function POST(req: Request) {
  try {
    requireAdmin(req);
    const result = await smokeTestSandbox();
    return ok({ result }, result.ok ? 200 : 502);
  } catch (e) {
    return failFrom(e);
  }
}
