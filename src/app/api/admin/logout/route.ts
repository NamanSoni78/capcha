import { clearSetCookie } from "@/lib/auth";
import { NextResponse } from "next/server";

export const runtime = "nodejs";

export async function POST() {
  return NextResponse.json({ ok: true }, { status: 200, headers: { "set-cookie": clearSetCookie() } });
}
