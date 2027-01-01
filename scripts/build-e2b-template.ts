/**
 * Builds the E2B sandbox template used by the browser-based solvers:
 * the official Playwright Docker image (Chromium + every system dependency) plus the
 * matching `playwright` npm package installed in /app/browser.
 *
 *   E2B_API_KEY=e2b_... npm run e2b:template
 *
 * SDK API reference used here: Template().fromImage() / runCmd() / Template.build()
 * (requires e2b >= 2.3). If E2B changes this API, check https://docs.e2b.dev/template/quickstart.md
 */
import "dotenv/config";
import { Template, defaultBuildLogger } from "e2b";

const PW_VERSION = process.env.PLAYWRIGHT_VERSION ?? "1.66.1";
const NAME = process.env.E2B_TEMPLATE ?? "playwright";

if (!process.env.E2B_API_KEY) {
  console.error("E2B_API_KEY is missing. Put it in .env (see .env.example) and retry.");
  process.exit(1);
}

async function main() {
  console.log(`Building template "${NAME}" from mcr.microsoft.com/playwright:v${PW_VERSION}-noble …`);
  const template = Template()
    .fromImage(`mcr.microsoft.com/playwright:v${PW_VERSION}-noble`)
    .runCmd(
      [
        // xvfb = virtual display, so the solvers can run the real Chromium fully headed
        // (a genuine browser instead of the easily-detected headless shell).
        "apt-get update >/dev/null && apt-get install -y --no-install-recommends xvfb >/dev/null && rm -rf /var/lib/apt/lists/*",
        "mkdir -p /app/browser",
        `cd /app/browser && npm init -y >/dev/null 2>&1 && npm install playwright@${PW_VERSION} --no-audit --no-fund --loglevel=error`,
        "chmod -R a+rwX /app/browser",
      ],
      { user: "root" }
    )
    .setWorkdir("/app/browser");

  const info = await Template.build(template, NAME, {
    cpuCount: 1,
    memoryMB: 2048,
    onBuildLogs: defaultBuildLogger(),
  });
  console.log("\nDone. Template build info:", JSON.stringify(info, null, 2));
  console.log(`Sandboxes are created with: Sandbox.create("${NAME}", { apiKey })`);
}

main().catch((e) => {
  console.error("Template build failed:", e);
  process.exit(1);
});
