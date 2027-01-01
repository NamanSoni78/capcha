import { Sandbox } from "e2b";
import { ApiError } from "./errors";
import { getSettings } from "./settings";

export type ProxyConfig = { server: string; username?: string; password?: string };

export type BrowserJob = {
  /** Node script executed inside the sandbox. Must `require('playwright')` and print one line: __RESULT__{json} */
  script: string;
  /** JSON config the script reads from /tmp/job/config.json */
  args: Record<string, unknown>;
  /** Total wall-clock budget for the sandbox (ms). */
  timeoutMs: number;
};

export type BrowserResult<T = Record<string, unknown>> =
  | ({ ok: true } & T)
  | { ok: false; error: string; message: string; debugScreenshot?: string | null };

const RESULT_PREFIX = "__RESULT__";

/**
 * Spins up a fresh E2B sandbox, runs a Playwright script inside it, returns the
 * script's result object. The sandbox is always killed afterwards.
 *
 * The template (scripts/build-e2b-template.ts) is the official Playwright image
 * with the `playwright` npm package installed in /app/browser.
 */
export async function runBrowserJob<T extends Record<string, unknown>>(job: BrowserJob): Promise<BrowserResult<T>> {
  const { e2b } = await getSettings();
  if (!e2b.apiKey) {
    throw new ApiError("ERROR_NOT_CONFIGURED", "E2B is not configured. Set your E2B API key in the admin dashboard (Settings → E2B).");
  }

  let sandbox: Sandbox | null = null;
  try {
    sandbox = await Sandbox.create(e2b.template || "base", {
      apiKey: e2b.apiKey,
      timeoutMs: job.timeoutMs + 30_000,
    });

    await sandbox.files.write("/tmp/job/config.json", JSON.stringify(job.args));
    await sandbox.files.write("/app/browser/job-script.js", job.script);

    // Run under a virtual display when the template has one (xvfb), so Chromium runs fully
    // headed — a real browser with a real fingerprint, nothing spoofed. Without xvfb the
    // script falls back to headless mode by itself.
    const run = await sandbox.commands.run(
      "cd /app/browser && if command -v xvfb-run >/dev/null 2>&1; then xvfb-run -a --server-args='-screen 0 1280x800x24' node job-script.js; else node job-script.js; fi",
      { timeoutMs: job.timeoutMs }
    );

    const line = run.stdout.split("\n").find((l) => l.startsWith(RESULT_PREFIX));
    if (line) {
      try {
        return JSON.parse(line.slice(RESULT_PREFIX.length)) as BrowserResult<T>;
      } catch {
        /* fall through to error */
      }
    }
    return {
      ok: false,
      error: "SCRIPT_ERROR",
      message: `Sandbox script exited with code ${run.exitCode}. ${String(run.stderr || run.error || "").slice(-600)}`,
    };
  } catch (e) {
    const msg = (e as Error).message || String(e);
    if (/timeout|timed out/i.test(msg)) {
      return { ok: false, error: "TIMEOUT", message: `Sandbox timed out: ${msg}` };
    }
    return { ok: false, error: "SANDBOX_ERROR", message: msg.slice(0, 400) };
  } finally {
    if (sandbox) await sandbox.kill().catch(() => undefined);
  }
}

/** Quick connectivity + Chromium smoke test for the admin dashboard. */
export async function smokeTestSandbox(): Promise<{ ok: boolean; detail: string; tookMs: number }> {
  const started = Date.now();
  const script = [
    "const { chromium } = require('playwright');",
    "(async () => {",
    "  try {",
    "    const b = await chromium.launch();",
    "    const v = b.version();",
    "    await b.close();",
    "    process.stdout.write('__RESULT__' + JSON.stringify({ ok: true, node: process.version, chromium: v }) + '\\n');",
    "  } catch (e) {",
    "    process.stdout.write('__RESULT__' + JSON.stringify({ ok: false, error: 'LAUNCH_FAILED', message: String(e && e.message || e) }) + '\\n');",
    "  }",
    "})();",
  ].join("\n");
  const r = await runBrowserJob<{ node: string; chromium: string }>({ timeoutMs: 90_000, args: {}, script });
  const tookMs = Date.now() - started;
  return r.ok
    ? { ok: true, detail: `Sandbox OK — Node ${r.node}, Chromium ${r.chromium}`, tookMs }
    : { ok: false, detail: `${r.error}: ${r.message}`, tookMs };
}
