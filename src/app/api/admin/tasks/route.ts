import { requireAdmin } from "@/lib/auth";
import { failFrom, ok } from "@/lib/http";
import { recentTasks } from "@/lib/tasks";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    requireAdmin(req);
    const limit = Number(new URL(req.url).searchParams.get("limit") ?? 50);
    return ok({ tasks: await recentTasks(limit) });
  } catch (e) {
    return failFrom(e);
  }
}
