# 4 — E2B browser sandboxes (browser only + notebook cell)

E2B runs the real Chromium instances used by `TurnstileTask`, `AntiCloudflareTask` and
`RecaptchaV2Task`.

## Get the API key (browser)

1. Go to **[e2b.dev](https://e2b.dev)** → **Sign In** (GitHub login works).
2. Dashboard → **API Keys** → **Create** → copy the key (`e2b_…`).
3. Paste it into the notebook's **Step 1** form.

## Build the browser template (notebook does it)

Browser tasks need a sandbox image with Chromium + Playwright preinstalled. The deploy
notebook's **Phase 3** cell builds it for you over E2B's API:

- it takes ~3–10 minutes the first time (the Playwright image is ~2 GB),
- the template is named `playwright` (change `E2B_TEMPLATE` in the form if you want another name),
- you only ever build it once.

If you'd rather run it manually, it is exactly this Node script:

```js
import { Template, defaultBuildLogger } from "e2b";
const template = Template()
  .fromImage("mcr.microsoft.com/playwright:v1.66.1-noble") // Chromium + all system libs
  .runCmd(
    [
      // xvfb = virtual display, so solvers run the real Chromium fully headed
      "apt-get update >/dev/null && apt-get install -y --no-install-recommends xvfb >/dev/null && rm -rf /var/lib/apt/lists/*",
      "mkdir -p /app/browser",
      "cd /app/browser && npm init -y >/dev/null 2>&1 && npm install playwright@1.66.1 --no-audit --no-fund --loglevel=error",
      "chmod -R a+rwX /app/browser",
    ],
    { user: "root" }
  )
  .setWorkdir("/app/browser");
await Template.build(template, "playwright", { cpuCount: 1, memoryMB: 2048, onBuildLogs: defaultBuildLogger() });
```

## Verify

In the admin dashboard: **Settings → E2B → Test sandbox**. It should print
`sandbox OK — Node v20…, Chromium 1xx…` within ~30–60 seconds.

## Cost note

E2B's free tier covers light testing. Browser tasks use ~1 CPU / 2 GB per sandbox for the
seconds they run. Check their pricing page for current limits.

## Troubleshooting

- **"AuthenticationError"** → wrong API key.
- **Build hangs at "pulling image"** → retry the cell; the pull is resumable.
- **Template builds but tasks say `LAUNCH_FAILED`** → rerun the build cell with a newer
  `PLAYWRIGHT_VERSION` (the tag must match the npm version — the cell keeps them in sync for you).
- If E2B changed their SDK, the current reference is
  [docs.e2b.dev/template/quickstart.md](https://docs.e2b.dev/template/quickstart.md).
