import { z } from "zod";
import { ApiError } from "@/lib/errors";
import { runBrowserJob, type BrowserResult, type ProxyConfig } from "@/lib/e2b";
import { remaining, throwIfAborted, type SolveContext } from "./types";
import { CLOUDFLARE_SCRIPT, RECAPTCHA_V2_SCRIPT, TURNSTILE_SCRIPT } from "./browser-scripts";

const proxySchema = z.object({
  server: z.string().min(1),
  username: z.string().optional(),
  password: z.string().optional(),
});

const browserFields = {
  websiteURL: z.string().url(),
  proxy: proxySchema.optional(),
  userAgent: z.string().min(10).optional(),
  /** Max time to wait for the widget/challenge after navigation (ms). */
  waitMs: z.number().int().min(5_000).max(180_000).optional(),
};

/**
 * Shared: merges the admin-configured browser defaults (Settings → Browser defaults) with the
 * task-level overrides, computes timeouts, runs the script and converts failures into ApiErrors.
 */
async function runWidget(
  ctx: SolveContext,
  script: string,
  args: Record<string, unknown>,
  notOk: (r: Extract<BrowserResult, { ok: false }>) => ApiError
): Promise<Extract<BrowserResult, { ok: true }>> {
  throwIfAborted(ctx);
  const budget = remaining(ctx, 10_000, 180_000);
  const b = ctx.settings.browser;
  const defaults: Record<string, unknown> = {
    proxy: (b.proxy && b.proxy.server) || undefined ? b.proxy : undefined,
    userAgent: b.userAgent || undefined,
    navTimeoutMs: b.navTimeoutMs,
    waitMs: b.waitMs,
  };
  const merged = { ...defaults, ...stripUndefined(args) };
  const navTimeoutMs = Math.min(Math.max(Number(merged.navTimeoutMs) || budget * 0.4, 10_000), 90_000);
  const waitMs = Math.min(Math.max(Number(merged.waitMs) || budget - navTimeoutMs, 5_000), Math.max(budget - navTimeoutMs, 5_000));
  const result = await runBrowserJob({
    script,
    args: { ...merged, navTimeoutMs, waitMs },
    timeoutMs: budget + 5_000,
  });
  if (!result.ok) throw notOk(result);
  return result;
}

function stripUndefined<T extends Record<string, unknown>>(o: T): Partial<T> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(o)) if (v !== undefined) out[k] = v;
  return out as Partial<T>;
}

export const turnstileSchema = z.object({
  type: z.literal("TurnstileTask"),
  ...browserFields,
  sitekey: z.string().optional(),
  /** Debug: attach a screenshot of the page when the solve fails. */
  debug: z.boolean().optional(),
});

export const turnstileSolver = {
  type: "TurnstileTask",
  title: "Cloudflare Turnstile (widget token)",
  description: "Loads the page in a real Chromium sandbox and waits for the widget to issue its token.",
  needs: "e2b",
  schema: turnstileSchema,
  async solve(task: z.infer<typeof turnstileSchema>, ctx: SolveContext) {
    const r = await runWidget(ctx, TURNSTILE_SCRIPT, {
      url: task.websiteURL,
      sitekey: task.sitekey,
      proxy: task.proxy,
      userAgent: task.userAgent,
      waitMs: task.waitMs,
      debug: task.debug ?? false,
    }, (f) => new ApiError(
      f.error === "TIMEOUT" ? "ERROR_TIMEOUT" : "ERROR_SOLVER_FAILED",
      `Turnstile: ${f.message}${f.debugScreenshot ? " [debug screenshot] " + f.debugScreenshot : ""}`
    ));
    return { token: r.token, userAgent: r.userAgent, clicks: r.clicks, sitekeyFound: r.sitekeyFound, pageUrl: r.pageUrl, browserMode: r.browserMode };
  },
} as const;

export const antiCloudflareSchema = z.object({
  type: z.literal("AntiCloudflareTask"),
  ...browserFields,
});

export const antiCloudflareSolver = {
  type: "AntiCloudflareTask",
  title: "Cloudflare full-page challenge (cf_clearance)",
  description: "Passes the \"Just a moment…\" interstitial in a real Chromium sandbox and returns the cookies it earned.",
  needs: "e2b",
  schema: antiCloudflareSchema,
  async solve(task: z.infer<typeof antiCloudflareSchema>, ctx: SolveContext) {
    const r = await runWidget(ctx, CLOUDFLARE_SCRIPT, {
      url: task.websiteURL,
      proxy: task.proxy,
      userAgent: task.userAgent,
      waitMs: task.waitMs,
    }, (f) => new ApiError(f.error === "TIMEOUT" ? "ERROR_TIMEOUT" : "ERROR_SOLVER_FAILED", `Cloudflare challenge: ${f.message}`));
    return {
      cfClearance: r.cfClearance,
      cookies: r.cookies,
      userAgent: r.userAgent,
      pageUrl: r.url,
      clicks: r.clicks,
      sawChallenge: r.sawChallenge,
      note: "cf_clearance is bound to the IP + User-Agent that earned it. Reuse both (pass your own proxy if you will call the site from your own infrastructure).",
    };
  },
} as const;

export const recaptchaV2Schema = z.object({
  type: z.literal("RecaptchaV2Task"),
  ...browserFields,
  sitekey: z.string().min(1),
});

export const recaptchaV2Solver = {
  type: "RecaptchaV2Task",
  title: "Google reCAPTCHA v2 (checkbox path)",
  description: "Clicks \"I'm not a robot\" in a real Chromium sandbox and returns the token when Google accepts it without an image puzzle.",
  needs: "e2b",
  schema: recaptchaV2Schema,
  async solve(task: z.infer<typeof recaptchaV2Schema>, ctx: SolveContext) {
    const r = await runWidget(ctx, RECAPTCHA_V2_SCRIPT, {
      url: task.websiteURL,
      sitekey: task.sitekey,
      proxy: task.proxy,
      userAgent: task.userAgent,
      waitMs: task.waitMs,
    }, (f) => new ApiError(f.error === "TIMEOUT" ? "ERROR_TIMEOUT" : "ERROR_SOLVER_FAILED", `reCAPTCHA v2: ${f.message}`));
    return { gRecaptchaResponse: r.gRecaptchaResponse, userAgent: r.userAgent, clicks: r.clicks, pageUrl: r.pageUrl };
  },
} as const;

export type { ProxyConfig };
