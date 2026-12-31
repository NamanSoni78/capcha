# 3 — Vercel deploy + domain (browser only, ~5 minutes)

Vercel builds and hosts the API. No terminal needed — everything is on vercel.com.

## Import the repo

1. Go to **[vercel.com](https://vercel.com)** → **Sign Up / Login → Continue with GitHub**
   (same GitHub account).
2. **Add New → Project**.
3. Find the `captcha-service` repo in the list → **Import**.
   (If it's not there: **Adjust GitHub App Permissions** → grant access to it, then refresh.)
4. Framework Preset is auto-detected as **Next.js**. Leave every build setting on default.

## Environment variables

On the same **Import** page, scroll to **Environment Variables** and add **exactly these five**
(all required):

| Name | Value |
|---|---|
| `TURSO_DATABASE_URL` | `libsql://captcha-….turso.io` from Turso |
| `TURSO_AUTH_TOKEN` | the Turso token |
| `APP_SECRET` | any long random string — e.g. mash your keyboard for 40+ chars, or use the one the notebook printed |
| `ADMIN_USERNAME` | your admin username for `/admin` |
| `ADMIN_PASSWORD` | a **long, random** admin password |

Optional (you can skip these and configure everything in the admin dashboard instead):

| Name | Value |
|---|---|
| `LLM_BASE_URL` / `LLM_API_KEY` / `LLM_MODEL` | any OpenAI-compatible vision endpoint |
| `STT_BASE_URL` / `STT_API_KEY` / `STT_MODEL` | speech-to-text endpoint (defaults to the LLM one) |
| `E2B_API_KEY` / `E2B_TEMPLATE` | for the browser-based tasks |
| `TASKS_PER_HOUR` / `SOLVE_TIMEOUT_MS` | defaults are 120 / 120000 |

Click **Deploy** and wait ~1 minute.

## Add your domain

1. In the project: **Settings → Domains → Add** → `capcha.namansoni.in`.
2. Vercel will ask you to point DNS at it. Since the domain is on Cloudflare, go to
   **Cloudflare dashboard → DNS → Records → Add record**:
   - Type `CNAME`, Name `capcha`, Target `cname.vercel-dns.com`, **Proxy status: DNS only
     (grey cloud)** ← important, at least for now.
3. Back on Vercel, the domain shows a green check once DNS has propagated (minutes, sometimes
   up to an hour).
4. (Optional, later) you can re-enable the orange cloud in Cloudflare — if you see redirect
   loops or SSL warnings with it on, keep it off.

## Deploy button

After the first deploy, Vercel rebuilds automatically whenever the GitHub repo changes
(including edits made on github.com in your browser).

## Verify

Open `https://capcha.namansoni.in/` — it should show a blank page (that's correct), and
`https://capcha.namansoni.in/admin` should show the login form. Then run **Phase 4** of the
notebook for the automated end-to-end test.
