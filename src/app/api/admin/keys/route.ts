import { z } from "zod";
import { createApiKey, deleteApiKey, listApiKeys, setApiKeyActive, setApiKeyLimit } from "@/lib/apikeys";
import { requireAdmin } from "@/lib/auth";
import { failFrom, ok, readJson } from "@/lib/http";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    requireAdmin(req);
    return ok({ keys: await listApiKeys() });
  } catch (e) {
    return failFrom(e);
  }
}

const createSchema = z.object({
  name: z.string().trim().min(1).max(60),
  hourlyLimit: z.number().int().min(1).max(100_000).nullable().optional(),
});

export async function POST(req: Request) {
  try {
    requireAdmin(req);
    const parsed = createSchema.safeParse(await readJson(req));
    if (!parsed.success) return ok({ error: "Provide a name (1–60 characters)." }, 400);
    const created = await createApiKey(parsed.data.name, parsed.data.hourlyLimit ?? null);
    return ok({ key: created }, 201);
  } catch (e) {
    return failFrom(e);
  }
}

const updateSchema = z.object({
  id: z.number().int(),
  active: z.boolean().optional(),
  /** null clears the per-key override (back to the global limit). */
  hourlyLimit: z.number().int().min(1).max(100_000).nullable().optional(),
});

/** Revoke / restore, and set a per-key hourly limit. Deleting is permanent; revoking is reversible. */
export async function PATCH(req: Request) {
  try {
    requireAdmin(req);
    const parsed = updateSchema.safeParse(await readJson(req));
    if (!parsed.success) return ok({ error: "Expected { id, active?, hourlyLimit? }" }, 400);
    if (parsed.data.active !== undefined) await setApiKeyActive(parsed.data.id, parsed.data.active);
    if (parsed.data.hourlyLimit !== undefined) await setApiKeyLimit(parsed.data.id, parsed.data.hourlyLimit);
    return ok({ keys: await listApiKeys() });
  } catch (e) {
    return failFrom(e);
  }
}

const deleteSchema = z.object({ id: z.number().int() });

export async function DELETE(req: Request) {
  try {
    requireAdmin(req);
    const parsed = deleteSchema.safeParse(await readJson(req));
    if (!parsed.success) return ok({ error: "Expected { id }" }, 400);
    await deleteApiKey(parsed.data.id);
    return ok({ keys: await listApiKeys() });
  } catch (e) {
    return failFrom(e);
  }
}
