import { z } from "zod";
import {
  adminConfigured,
  checkAdminCredentials,
  clientIp,
  createSessionToken,
  loginAllowed,
  recordLoginFailure,
  sessionSetCookie,
} from "@/lib/auth";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

const bodySchema = z.object({ username: z.string().max(200), password: z.string().max(500) });

export async function POST(req: Request) {
  if (!adminConfigured()) {
    return NextResponse.json(
      { ok: false, error: "ADMIN_USERNAME / ADMIN_PASSWORD are not set on this deployment." },
      { status: 503 }
    );
  }
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ ok: false, error: "Username and password are required." }, { status: 400 });

  const ip = clientIp(req);
  if (!loginAllowed(ip)) {
    return NextResponse.json({ ok: false, error: "Too many attempts. Wait a few minutes." }, { status: 429 });
  }
  if (!checkAdminCredentials(parsed.data.username, parsed.data.password)) {
    recordLoginFailure(ip);
    return NextResponse.json({ ok: false, error: "Wrong username or password." }, { status: 401 });
  }
  return NextResponse.json({ ok: true }, { status: 200, headers: { "set-cookie": sessionSetCookie(createSessionToken()) } });
}
