/**
 * Builds setup/colab-deploy.ipynb — a browser-only configure + verify notebook.
 *
 * The project itself is deployed however you like (e.g. upload the extracted zip to a
 * GitHub repo in the browser, then import it on vercel.com). The notebook then:
 *   Step 1  collects credentials and generates an APP_SECRET
 *   Step 2  verifies Turso and creates the tables (schema embedded below, generated
 *           from src/lib/db.ts at build time so it cannot drift)
 *   Step 3  builds the E2B browser template (Chromium + Playwright + a virtual display
 *           so solvers run the real browser headed)
 *   Step 4  runs a real end-to-end test against the deployment
 *
 * Run: node scripts/make-colab-notebook.mjs
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const OUT = path.resolve(ROOT, "setup", "colab-deploy.ipynb");

// Schema is read from the source of truth so the notebook can never drift from the app.
const dbTs = fs.readFileSync(path.join(ROOT, "src", "lib", "db.ts"), "utf8");
const schemaSql = dbTs.split("export const SCHEMA = `")[1].split("`")[0];
const statements = schemaSql
  .split(";")
  .map((s) => s.trim())
  .filter((s) => s && !s.startsWith("--"));
if (statements.length < 5) throw new Error("could not extract SCHEMA from src/lib/db.ts");
const schemaPy = "SCHEMA_STATEMENTS = [\n" + statements.map((s) => "    " + JSON.stringify(s) + ",").join("\n") + "\n]";

const md = (text) => ({ cell_type: "markdown", metadata: {}, source: text.split("\n").map((l, i, a) => l + (i < a.length - 1 ? "\n" : "")) });
const code = (text) => ({ cell_type: "code", metadata: {}, execution_count: null, outputs: [], source: text.split("\n").map((l, i, a) => l + (i < a.length - 1 ? "\n" : "")) });

// ── Cell sources ─────────────────────────────────────────────────────────────
const FORM = `#@title Step 1 — paste your service credentials  { display-mode: "form" }
# The setup/*.md files (also inside the repo) explain where to get each value.

TURSO_URL     = "" #@param {type:"string"}   # libsql://... — setup/02-turso-setup.md
TURSO_TOKEN   = "" #@param {type:"string"}

ADMIN_USERNAME = "" #@param {type:"string"}  # your login for capcha.namansoni.in/admin
ADMIN_PASSWORD = "" #@param {type:"string"}

E2B_API_KEY   = "" #@param {type:"string"}   # e2b.dev — setup/04-e2b-setup.md
E2B_TEMPLATE  = "playwright" #@param {type:"string"}

# Optional — any OpenAI-compatible vision endpoint (can also be set later in the admin dashboard):
LLM_BASE_URL = "" #@param {type:"string"}
LLM_API_KEY  = "" #@param {type:"string"}
LLM_MODEL    = "gpt-4o-mini" #@param {type:"string"}

# Optional — speech-to-text endpoint for audio captchas (blank = reuse the vision endpoint):
STT_BASE_URL = "" #@param {type:"string"}
STT_API_KEY  = "" #@param {type:"string"}
STT_MODEL    = "whisper-1" #@param {type:"string"}

APP_SECRET = "" #@param {type:"string"}      # blank = a strong one is generated below

import secrets
if not APP_SECRET or len(APP_SECRET) < 30:
    APP_SECRET = secrets.token_hex(32)
    print("Generated APP_SECRET (copy it into your Vercel environment variables if not set yet):")
print("APP_SECRET =", APP_SECRET)

missing = [k for k, v in {
    "TURSO_URL": TURSO_URL, "TURSO_TOKEN": TURSO_TOKEN,
    "ADMIN_USERNAME": ADMIN_USERNAME, "ADMIN_PASSWORD": ADMIN_PASSWORD,
}.items() if not str(v).strip()]
if missing:
    print()
    print("Still missing:", ", ".join(missing), "— fill the form above and re-run this cell.")
else:
    print()
    print("Required credentials look good. Run the next cells in order.");`;

const TURSO = `#@title Step 2 — verify Turso and create the tables
import json, requests

${schemaPy}
# The statements above are generated from src/lib/db.ts — regenerate this notebook
# (node scripts/make-colab-notebook.mjs) after any schema change.

raw = str(TURSO_URL).strip()
if raw.startswith("libsql://"):
    HTTP = "https://" + raw[len("libsql://"):].rstrip("/")
else:
    assert raw.startswith(("http://", "https://")), "TURSO_URL must look like libsql://… (setup/02-turso-setup.md)"
    HTTP = raw.rstrip("/")

def pipeline(statements):
    body = {"requests": [{"type": "execute", "stmt": {"sql": s}} for s in statements] + [{"type": "close"}]}
    return requests.post(HTTP + "/v2/pipeline", json=body,
                         headers={"Authorization": "Bearer " + TURSO_TOKEN}, timeout=60)

r = pipeline(["SELECT 1 AS ok"])
if r.status_code != 200:
    print("TURSO CONNECT FAILED ->", r.status_code, r.text[:300])
    print("Check TURSO_URL / TURSO_TOKEN. The app also creates tables automatically on")
    print("first use, so connectivity is the only thing that must work.")
else:
    print("Turso connection OK (%s)" % HTTP)
    r2 = pipeline(SCHEMA_STATEMENTS)
    if r2.status_code == 200:
        results = r2.json().get("results", [])
        errors = [x for x in results if isinstance(x, dict) and x.get("type") == "error"]
        if errors:
            print("Some statements failed:", json.dumps(errors)[:400])
        else:
            print("Executed %d schema statements — tables are ready." % len(SCHEMA_STATEMENTS))
    else:
        print("Schema creation failed ->", r2.status_code, r2.text[:300])`;

const E2B = `#@title Step 3 — build the E2B browser template  (~5–10 min, run once per template change)
import os, subprocess, sys

if not str(E2B_API_KEY).strip():
    print("E2B_API_KEY is empty.")
    print("Get one at e2b.dev (see setup/04-e2b-setup.md), fill it in Step 1, and re-run.")
    print("You can skip this for now if you only use image / grid / audio / slider tasks.")
else:
    out = subprocess.run(["node", "-v"], capture_output=True, text=True)
    print("Node:", out.stdout.strip() or out.stderr.strip()[:120])
    build_dir = "/content/e2b-build"
    os.makedirs(build_dir, exist_ok=True)
    subprocess.run(["npm", "init", "-y"], cwd=build_dir, capture_output=True)
    print("Installing the E2B SDK (one time)...")
    inst = subprocess.run(["npm", "install", "e2b", "--no-audit", "--no-fund", "--loglevel=error"], cwd=build_dir)
    if inst.returncode != 0:
        sys.exit("npm install failed — re-run this cell.")

    template_name = E2B_TEMPLATE or "playwright"
    build_mjs = """
import { Template, defaultBuildLogger } from 'e2b';
const template = Template()
  .fromImage('mcr.microsoft.com/playwright:v1.66.1-noble')
  .runCmd(
    [
      // xvfb = virtual display, so solvers run the real Chromium fully headed
      // (a genuine browser instead of the easily-detected headless shell).
      'apt-get update >/dev/null && apt-get install -y --no-install-recommends xvfb >/dev/null && rm -rf /var/lib/apt/lists/*',
      'mkdir -p /app/browser',
      'cd /app/browser && npm init -y >/dev/null 2>&1 && npm install playwright@1.66.1 --no-audit --no-fund --loglevel=error',
      'chmod -R a+rwX /app/browser',
    ],
    { user: 'root' }
  )
  .setWorkdir('/app/browser');
const info = await Template.build(template, '""" + template_name + """', {
  cpuCount: 1,
  memoryMB: 2048,
  onBuildLogs: defaultBuildLogger(),
});
console.log('Template build finished:', JSON.stringify(info, null, 2));
"""
    with open(os.path.join(build_dir, "build.mjs"), "w") as f:
        f.write(build_mjs)
    print("Building the sandbox template (Chromium + Playwright + virtual display).")
    print("This pulls a ~2 GB image once — watch the build log below; it can take 5-10 minutes.")
    env = dict(os.environ, E2B_API_KEY=E2B_API_KEY)
    proc = subprocess.run(["node", "build.mjs"], cwd=build_dir, env=env)
    if proc.returncode == 0:
        print()
        print("TEMPLATE READY:", template_name)
        print("Verify in the admin dashboard: Settings -> E2B -> 'Test sandbox'.")
    else:
        print()
        print("Build failed — re-run this cell once or twice (image pulls resume).")
        print("If it keeps failing, see setup/04-e2b-setup.md -> Troubleshooting.")`;

const E2E = `#@title Step 4 — end-to-end test against your deployment
BASE_URL = "https://capcha.namansoni.in" #@param {type:"string"}

import base64, io, random, re, requests
from PIL import Image

BASE = BASE_URL.rstrip("/")
passed, failed = 0, 0

def check(name, cond, detail=None):
    global passed, failed
    if cond:
        passed += 1; print("  PASS ", name)
    else:
        failed += 1; print("  FAIL ", name, "->", str(detail)[:300])

s = requests.Session()

print("[1] public surface")
r = s.get(BASE + "/", timeout=60)
visible = re.sub(r"<head>[\\s\\S]*?</head>", "", r.text)
visible = re.sub(r"<script[\\s\\S]*?</script>", "", visible)
visible = re.sub(r"<[^>]+>", "", visible).strip()
check("landing page: 200 and renders nothing", r.status_code == 200 and visible == "", r.status_code)

print("[2] admin auth")
r = s.post(BASE + "/api/admin/login", json={"username": ADMIN_USERNAME, "password": "definitely-wrong"}, timeout=60)
check("wrong password rejected (401)", r.status_code == 401, r.status_code)
r = s.post(BASE + "/api/admin/login", json={"username": ADMIN_USERNAME, "password": ADMIN_PASSWORD}, timeout=60)
check("correct login (200 + cookie)", r.status_code == 200, r.text[:200])
# The session cookie is marked Secure in production, and requests (unlike a browser) will not
# send Secure cookies over plain http. Pin it explicitly so testing a local http build also works.
sc = r.headers.get("set-cookie", "")
if "cs_admin=" in sc:
    s.headers.update({"cookie": sc.split(";")[0]})
r = s.get(BASE + "/api/admin/overview", timeout=60)
check("admin overview works (fresh-database bootstrap)", r.status_code == 200 and "usage" in r.json(), r.text[:200])

print("[3] API key")
r = s.post(BASE + "/api/admin/keys", json={"name": "colab-e2e"}, timeout=60)
key = (r.json().get("key") or {}).get("key")
check("API key created (csk_...)", bool(key and key.startswith("csk_")), r.text[:200])

if LLM_BASE_URL and LLM_API_KEY:
    r = s.put(BASE + "/api/admin/settings", timeout=60,
              json={"group": "llm", "values": {"baseUrl": LLM_BASE_URL, "apiKey": LLM_API_KEY, "model": LLM_MODEL}})
    check("vision model configured from this notebook", r.status_code == 200, r.text[:200])

print("[4] error paths")
r = s.post(BASE + "/api/createTask", json={"clientKey": "csk_nope", "task": {"type": "ImageToTextTask", "body": "AAAA"}}, timeout=60)
check("unknown key -> 403 ERROR_KEY_DOES_NOT_EXIST", r.status_code == 403 and r.json().get("errorCode") == "ERROR_KEY_DOES_NOT_EXIST", r.text[:200])
r = s.post(BASE + "/api/createTask", json={"clientKey": key, "task": {"type": "NopeTask"}}, timeout=60)
check("unsupported type -> ERROR_TASK_NOT_SUPPORTED", r.json().get("errorCode") == "ERROR_TASK_NOT_SUPPORTED", r.text[:200])

print("[5] slider solver (pure computer vision — works with nothing else configured)")
W, H, GAP_X, GAP_W, GAP_Y = 300, 150, 180, 50, 40
rng = random.Random(42)
noise = [[60 + rng.randrange(160) for _ in range(W)] for _ in range(H)]
def gray_png(rows):
    hh, ww = len(rows), len(rows[0])
    img = Image.new("L", (ww, hh))
    img.putdata([v for row in rows for v in row])
    buf = io.BytesIO(); img.save(buf, "PNG"); return buf.getvalue()
bg = [[20 if (GAP_X <= x < GAP_X + GAP_W and GAP_Y <= y < GAP_Y + GAP_W) else noise[y][x] for x in range(W)] for y in range(H)]
piece = [[noise[y][x] for x in range(GAP_X, GAP_X + GAP_W)] for y in range(GAP_Y, GAP_Y + GAP_W)]
r = s.post(BASE + "/api/createTask", timeout=300, json={
    "clientKey": key,
    "task": {"type": "SliderTask",
             "body": base64.b64encode(gray_png(bg)).decode(),
             "piece": base64.b64encode(gray_png(piece)).decode()}})
d = r.json()
sol = d.get("solution") or {}
check("slider gap found at x=180, y=40", d.get("status") == "ready" and abs(sol.get("x", -99) - GAP_X) <= 2 and abs(sol.get("y", -99) - GAP_Y) <= 2, d)
task_id = d.get("taskId")

print("[6] poll the result + balance")
r = s.post(BASE + "/api/getTaskResult", json={"clientKey": key, "taskId": task_id}, timeout=60)
d = r.json()
check("getTaskResult returns the stored solution", d.get("status") == "ready" and abs((d.get("solution") or {}).get("x", -99) - GAP_X) <= 2, d)
r = s.post(BASE + "/api/getBalance", json={"clientKey": key}, timeout=60)
check("getBalance shows usage", r.status_code == 200 and r.json().get("tasksTotal", 0) >= 1, r.text[:200])

print("[7] vision model path")
tiny = gray_png([[200] * 24 for _ in range(24)])
r = s.post(BASE + "/api/createTask", timeout=300, json={
    "clientKey": key, "task": {"type": "ImageToTextTask", "body": base64.b64encode(tiny).decode()}})
d = r.json()
if LLM_BASE_URL and LLM_API_KEY:
    check("ImageToTextTask solved by your vision model", d.get("status") == "ready" and bool(d.get("solution", {}).get("text")), d)
else:
    check("ImageToTextTask responds correctly (503 = model not configured yet)",
          d.get("status") == "ready" or d.get("errorCode") == "ERROR_NOT_CONFIGURED", d)

print()
print("=" * 50)
print("RESULT: %d passed, %d failed" % (passed, failed))
if failed == 0:
    print("Everything works end to end. Your service is live at:", BASE)
    print("Admin dashboard:", BASE + "/admin  (log in, finish Settings, create your real API key)")
    print("Copy the full API docs from the Docs tab and hand them to ChatGPT together with the key.")
else:
    print("Some checks failed — see the lines above and the setup/ guides.")
print("=" * 50)`;

// ── Assemble the notebook ────────────────────────────────────────────────────
const cells = [
  md(`# captcha service — configure + verify

You deploy the **code** however you like (no terminal needed): extract \`captcha-service.zip\`,
drag the folder into a GitHub repo's **Upload files** page in your browser, then import the repo
on vercel.com and set the 5 environment variables — \`setup/01\`…\`setup/04\` guides cover every
click. This notebook then finishes and verifies the deployment:

| Step | What it does |
|---|---|
| **1** | Collects credentials and generates your \`APP_SECRET\` |
| **2** | Verifies Turso and creates the tables |
| **3** | Builds the E2B browser template (Chromium + Playwright + virtual display) — once, ~5–10 min |
| **4** | Runs a real end-to-end test against your deployment |

▶ Fill the form in **Step 1**, then run the cells top to bottom. You can re-run any cell any time;
re-run **Step 3** only when the browser template definition changes.`),
  code(FORM),
  md(`## Turso

Verifies your database URL + token and creates all tables (the schema is embedded from the
project source, so it always matches the deployed code). The app also creates tables
automatically on first use — this step just fails fast and early if anything is wrong.`),
  code(TURSO),
  md(`## E2B browser template

Builds the sandbox image that **TurnstileTask / AntiCloudflareTask / RecaptchaV2Task** run in:
the official Playwright image (Chromium + all system libraries) plus a **virtual display**,
so the solvers run the real browser *headed* — a genuine Chromium instead of the easily
detected headless shell. Requires \`E2B_API_KEY\` from **Step 1**. Skip if you only use
image / grid / audio / slider tasks.`),
  code(E2B),
  md(`## End-to-end test

Set \`BASE_URL\` (defaults to \`https://capcha.namansoni.in\`) and run. Checks the blank landing
page, admin login, key creation, error paths, a **real slider solve at exact coordinates**,
result polling, balance, and — if you filled the vision model in Step 1 — a real image → text solve.`),
  code(E2E),
  md(`## Troubleshooting

- **Step 2 fails** → wrong Turso URL/token, or the URL isn't \`libsql://…\` (\`setup/02-turso-setup.md\`).
- **Step 4: 503 ERROR_NOT_CONFIGURED** → you skipped the vision model — that's fine; configure it
  later in the admin dashboard (Settings), or re-run Step 1 with the LLM fields filled.
- **Step 4: connection refused / 404** → the Vercel deployment isn't done yet, or the domain
  isn't attached. Use the \`*.vercel.app\` URL Vercel shows in the meantime.
- **Turnstile tasks fail with NO_TOKEN** → the widget served an interactive challenge or scored
  the sandbox too low. Retry, or pass your own proxy (task \`proxy\` field, or admin Settings →
  Browser defaults). Make sure the E2B template from Step 3 has finished building.
- Browser tasks and template building need **E2B** (\`setup/04-e2b-setup.md\`).

The \`setup/\` folder in your GitHub repo contains all four guides. The admin dashboard
(\`/admin\`) has full API docs with a copy button — that's what you hand to ChatGPT along with an
API key (never the admin password).`),
];

const nb = {
  nbformat: 4,
  nbformat_minor: 0,
  metadata: {
    colab: { name: "captcha-service-configure-verify.ipynb", provenance: [], toc_visible: true },
    language_info: { name: "python" },
    kernelspec: { name: "python3", display_name: "Python 3" },
  },
  cells,
};

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(nb, null, 1) + "\n");
console.log(`Notebook written: ${OUT}`);
console.log(`  schema statements embedded: ${statements.length}`);
console.log(`  cells: ${cells.length} (no embedded zip, no GitHub-upload phase)`);
