import { cookies } from "next/headers";
import { ApiError } from "./errors";
import { hmac, safeEqual } from "./crypto";

export const SESSION_COOKIE = "cs_admin";
const TTL_MS = 12 * 60 * 60 * 1000;

export function adminConfigured(): boolean {
  return Boolean(process.env.ADMIN_USERNAME && process.env.ADMIN_PASSWORD);
}

export function checkAdminCredentials(username: string, password: string): boolean {
  if (!adminConfigured()) return false;
  // Both comparisons run so timing does not reveal which half was wrong.
  const u = safeEqual(username, process.env.ADMIN_USERNAME!);
  const p = safeEqual(password, process.env.ADMIN_PASSWORD!);
  return u && p;
}

export function createSessionToken(): string {
  const exp = Date.now() + TTL_MS;
  return `${exp}.${hmac(String(exp))}`;
}

export function verifySessionToken(token: string | null | undefined): boolean {
  if (!token) return false;
  const [exp, sig] = token.split(".");
  if (!exp || !sig || !/^\d+$/.test(exp)) return false;
  if (Number(exp) < Date.now()) return false;
  return safeEqual(hmac(exp), sig);
}

export function sessionSetCookie(token: string): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${TTL_MS / 1000}${secure}`;
}

export function clearSetCookie(): string {
  const secure = process.env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0${secure}`;
}

export function cookieFromHeaders(headers: Headers): string | null {
  const raw = headers.get("cookie");
  if (!raw) return null;
  for (const part of raw.split(";")) {
    const [name, ...rest] = part.trim().split("=");
    if (name === SESSION_COOKIE) return decodeURIComponent(rest.join("="));
  }
  return null;
}

/** Throws 401 unless the request carries a valid admin session cookie. */
export function requireAdmin(req: Request): void {
  if (!verifySessionToken(cookieFromHeaders(req.headers))) {
    throw new ApiError("ERROR_UNAUTHORIZED", "Not authenticated", 401);
  }
}

/** For server components/pages. */
export async function hasServerSession(): Promise<boolean> {
  const store = await cookies();
  return verifySessionToken(store.get(SESSION_COOKIE)?.value);
}

// ── Login brute-force throttle (per serverless instance) ─────────────────────
type Bucket = { count: number; resetAt: number };
const buckets = new Map<string, Bucket>();
const LOGIN_MAX = 10;
const LOGIN_WINDOW_MS = 5 * 60 * 1000;

export function loginAllowed(ip: string): boolean {
  const now = Date.now();
  const b = buckets.get(ip);
  if (!b || b.resetAt < now) return true;
  return b.count < LOGIN_MAX;
}

export function recordLoginFailure(ip: string): void {
  const now = Date.now();
  const b = buckets.get(ip);
  if (!b || b.resetAt < now) buckets.set(ip, { count: 1, resetAt: now + LOGIN_WINDOW_MS });
  else b.count += 1;
}

export function clientIp(req: Request): string {
  const fwd = req.headers.get("x-forwarded-for");
  return (fwd ? fwd.split(",")[0].trim() : req.headers.get("x-real-ip") || "local") || "local";
}
