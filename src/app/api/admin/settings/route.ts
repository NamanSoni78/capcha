import { z } from "zod";
import { requireAdmin } from "@/lib/auth";
import { failFrom, ok, readJson } from "@/lib/http";
import { getMaskedSettings, GROUP_KEYS, updateSettingsGroup, type GroupKey } from "@/lib/settings";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    requireAdmin(req);
    return ok({ settings: await getMaskedSettings() });
  } catch (e) {
    return failFrom(e);
  }
}

const patchSchema = z.object({
  group: z.enum(GROUP_KEYS as [GroupKey, ...GroupKey[]]),
  values: z.record(z.string(), z.unknown()),
});

/**
 * Body: { group: "llm" | "stt" | "e2b" | "solve", values: { ...fields to change } }
 * A missing field is left unchanged; "" explicitly clears a string field.
 */
export async function PUT(req: Request) {
  try {
    requireAdmin(req);
    const parsed = patchSchema.safeParse(await readJson(req));
    if (!parsed.success) return ok({ error: "Expected { group, values }" }, 400);
    await updateSettingsGroup(parsed.data.group, parsed.data.values);
    return ok({ settings: await getMaskedSettings() });
  } catch (e) {
    return failFrom(e);
  }
}
