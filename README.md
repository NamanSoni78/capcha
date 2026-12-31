# captcha service

A self-hosted captcha-solving API for learning and testing against your own sites.
You send a captcha; a vision model, a speech-to-text model, a computer-vision routine or a
real Chromium sandbox (E2B) solves it and returns the answer in a Capsolver/2Captcha-style
`createTask` → `getTaskResult` protocol.

Admin dashboard at `/admin` (login from `ADMIN_USERNAME` / `ADMIN_PASSWORD`): create API keys,
configure your OpenAI-compatible vision + speech models, E2B key and browser defaults, read and
copy the full API docs, and watch the task log. The landing page renders nothing.

## What it solves

| Task type | How | Needs |
|---|---|---|
| `ImageToTextTask` | distorted-text images → your vision model | vision LLM |
| `GridSelectTask` | "select every tile with …" → vision model returns tile indices | vision LLM |
| `AudioToTextTask` | spoken-character audio → Whisper-style transcription endpoint | speech model (or reuses the vision endpoint) |
| `SliderTask` | slider puzzle offset via computer vision (piece-outline matching / gap-edge detection) | nothing — pure Node |
| `TurnstileTask` | Cloudflare Turnstile widget → real Chromium in an E2B sandbox waits for the token | E2B |
| `AntiCloudflareTask` | full-page "Just a moment…" challenge → returns the cookies it earned (`cf_clearance`) | E2B |
| `RecaptchaV2Task` | reCAPTCHA v2 checkbox path → `g-recaptcha-response` | E2B |

### What it deliberately does not do

The browser solvers run a **stock, unmodified Chromium**. There is no fingerprint spoofing, no
hiding of automation flags, no reverse-engineering of Cloudflare's challenge script and no TLS
impersonation. Those are detection-evasion techniques against security controls on other people's
sites, and they are out of scope here. What you get instead is the honest version: a real browser
running the real widget flow, which is enough to learn how these systems work and to test
**your own** Cloudflare-protected site. Likewise there is no reCAPTCHA v3 "aged profile farming".
If Google serves an image puzzle after the reCAPTCHA checkbox, the task reports that honestly
instead of pretending to solve it.

Use this against sites you own or are authorised to test.

## Deploying without a terminal (recommended for you)

You need only a browser and one Colab notebook — no local tools, no commands.

1. Download **`setup/colab-deploy.ipynb`** (from the same place you got this project — it is
   *not* inside the zip; the whole project is already embedded in the notebook itself).
2. Open [colab.research.google.com](https://colab.research.google.com) → **File → Upload notebook**.
3. Fill the form in **Step 1** (GitHub token, Turso URL + token, admin credentials — each guide
   below explains exactly where to click in your browser).
4. Run the cells top to bottom. The notebook:
   - creates a **private GitHub repo** with the whole project (GitHub API, one commit),
   - creates the **Turso tables** (libsql HTTP pipeline — schema read from the source itself),
   - builds the **E2B browser template** (Chromium + Playwright image), and
   - runs a real **end-to-end test** against your deployment (login, key creation, error paths,
     an exact-coordinate slider solve, and an image → text solve if you configured a model).
5. The only manual step (~3 minutes, in your browser): import the repo on vercel.com and set the
   five environment variables. The notebook's Phase 2 cell shows the exact table.

The `setup/` guides (also shipped inside the repo):

| File | What it covers |
|---|---|
| `setup/01-github-setup.md` | creating the GitHub token (browser) |
| `setup/02-turso-setup.md` | creating the Turso database + token (browser) |
| `setup/03-vercel-setup.md` | importing the repo, env vars, attaching `capcha.namansoni.in` |
| `setup/04-e2b-setup.md` | getting the E2B key + how the template gets built |

To change the project later: edit files on github.com in your browser (✏️ pencil icon) — Vercel
redeploys on every commit. To re-upload everything from scratch, re-run the notebook's Step 3.

### Everything is configurable in the admin dashboard

After the first deploy, log in at `/admin` — no env vars needed for these:

- **Vision model** — any OpenAI-compatible endpoint (base URL, key, model)
- **Speech-to-text** — same, or blank to reuse the vision endpoint
- **E2B** — API key + template name, with a **Test sandbox** button
- **Browser defaults** — default proxy (server/username/password), User-Agent, navigation timeout
  and widget wait time, applied to all browser tasks; per-task fields still override them
- **Limits** — global tasks/hour and the per-task solve deadline
- **Per-key limits** — each API key can have its own hourly cap (API Keys tab)

Only five things must stay as environment variables (they secure the app itself):
`TURSO_DATABASE_URL`, `TURSO_AUTH_TOKEN`, `APP_SECRET`, `ADMIN_USERNAME`, `ADMIN_PASSWORD`.
Optional env fallbacks (`LLM_*`, `STT_*`, `E2B_*`, `TASKS_PER_HOUR`, `SOLVE_TIMEOUT_MS`) still
work — dashboard values win when both are set. See `.env.example`.

## Deploying with a terminal (alternative)

```bash
turso db create captcha && turso db tokens create captcha   # note URL + token
git clone <your-repo> && cd captcha-service
npm install
TURSO_DATABASE_URL=libsql://… TURSO_AUTH_TOKEN=… npm run dev  # http://localhost:3000
E2B_API_KEY=… npm run e2b:template                           # browser task template (once)
```

Push to GitHub and import in Vercel (or `vercel deploy`). Tables are created automatically on
first use; `npm run db:init` also does it explicitly. Set the five env vars above in
**Settings → Environment Variables**, then add `capcha.namansoni.in` under **Domains**.

## Architecture

```
Browser (you) ──► /admin ──► admin API ──► Turso (keys, encrypted settings, task log)
                                  │
Client script ──► POST /api/createTask
                                  │  auth (hashed key) → validate → rate limit → insert task
                                  ▼
                           solve inline (deadline ≤ 240 s)
                           ├─ vision LLM  ──► any OpenAI-compatible /chat/completions
                           ├─ speech model ─► any OpenAI-compatible /audio/transcriptions
                           ├─ pure CV      ─► slider puzzles (pngjs/jpeg-js, no model needed)
                           └─ E2B sandbox  ─► Chromium + Playwright (Turnstile, Cloudflare, reCAPTCHA)
                                  │
                                  ▼
                    task row updated → solution returned in the same response
                    (or poll POST /api/getTaskResult while status is pending/processing)
```

Solving happens **inside the API request** (Vercel Hobby allows 300 s per function), so there is no
queue worker and no cron. If a request dies mid-solve, the task stays `pending` and the next
`getTaskResult` call resumes it (browser tasks only — inline image/audio bytes are never stored).

**Cloudflare Workers:** not needed for this version. Everything runs on Vercel + Turso + E2B.
A Worker would only become useful later as a queue/worker tier if you move solving out of the
request path.

## Local development

```bash
cp .env.example .env          # fill in the values
npm install
npm run db:init               # optional; schema is also auto-created
npm run dev                   # http://localhost:3000

# End-to-end smoke test against a running instance (no external services needed —
# it runs a mock OpenAI-compatible server in-process):
BASE_URL=http://localhost:3000 ADMIN_USERNAME=… ADMIN_PASSWORD=… npm run smoke

# Rebuild setup/colab-deploy.ipynb after changing anything (embeds download/captcha-service.zip):
node scripts/make-colab-notebook.mjs
```

Tip: `TURSO_DATABASE_URL=file:/tmp/dev.db` works locally (libSQL file URL), no Turso account needed.

## Testing against your own Cloudflare site

1. Put a test page behind Cloudflare with a Turnstile widget. Cloudflare's **test sitekeys**
   let you exercise each path without real challenges: `1x00000000000000000000AA` (always
   passes), `3x00000000000000000000FF` (forces an interactive challenge),
   `2x00000000000000000000AA` (always blocks). The Docs tab in the admin dashboard has a
   minimal HTML page to copy.
2. Call `TurnstileTask` with that page's URL.
3. For the full-page challenge, set a test hostname to **Under Attack Mode** in the Cloudflare
   dashboard and call `AntiCloudflareTask`. Remember `cf_clearance` is bound to the IP +
   User-Agent that earned it — pass your own `proxy` in the task (or set a default proxy in
   Settings → Browser defaults) and reuse both on later requests.

## Project layout

```
src/app/page.tsx                 blank landing page
src/app/admin/                   login + dashboard (Overview / API Keys / Settings / Docs / Tasks)
src/app/api/createTask|getTaskResult|getBalance    public solving API
src/app/api/admin/*              admin API (session cookie required)
src/lib/                         db, crypto, settings, api keys, auth, rate limit, task store,
                                 OpenAI-compatible client, E2B runner, inline solve orchestration
src/solvers/                     one file per task type + the Playwright scripts run inside E2B
src/content/docs.ts              the API documentation rendered in the dashboard
setup/                           browser-only setup guides + the Colab deploy notebook (not in builds)
scripts/build-e2b-template.ts    builds the E2B sandbox template
scripts/make-colab-notebook.mjs  regenerates setup/colab-deploy.ipynb with the zip embedded
scripts/smoke-test.ts            end-to-end smoke test
```

## Security notes

- API keys are stored as SHA-256 hashes; the full key is returned exactly once. Keys can be
  revoked, deleted, and given their own hourly limits.
- Admin session: HMAC-signed 12-hour HttpOnly **Secure** cookie; login is throttled per IP
  (10 attempts / 5 min, per serverless instance).
- Integrations' secrets (model keys, E2B key, browser-proxy password) are AES-256-GCM encrypted
  at rest with a key derived from `APP_SECRET`, and never echoed back by the API.
- Image/audio payloads sent inline are not stored; the task log stores only a size marker.
- Downloaded `imageUrl` / `audioUrl` inputs must be public http(s) URLs; private ranges are refused.
- `robots: noindex` on every page. The landing page is empty.
