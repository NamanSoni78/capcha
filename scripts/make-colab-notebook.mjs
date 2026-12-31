/**
 * Builds setup/colab-deploy.ipynb — a single self-contained Google Colab notebook that:
 *   Phase 1  creates a private GitHub repo and uploads the whole project (GitHub API)
 *   Phase 2  [browser] imports the repo on Vercel and sets env vars (instructions in the notebook)
 *   Phase 3  verifies Turso + creates tables (libsql HTTP pipeline), builds the E2B browser template (E2B API)
 *   Phase 4  runs an end-to-end test against the deployed site
 *
 * The notebook embeds the project zip as base64, so the user only needs this one file.
 * Run: node scripts/make-colab-notebook.mjs  (after building download/captcha-service.zip)
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const ZIP_PATH = path.resolve(ROOT, "..", "download", "captcha-service.zip");
const OUT = path.resolve(ROOT, "setup", "colab-deploy.ipynb");

const zip = fs.readFileSync(ZIP_PATH);
const zipB64 = zip.toString("base64");
// Split into chunks so the giant literal is wrapped over many lines in the notebook source.
const chunks = zipB64.match(/.{1,100}/g) ?? [];

const md = (text) => ({ cell_type: "markdown", metadata: {}, source: text.split("\n").map((l, i, a) => l + (i < a.length - 1 ? "\n" : "")) });
const code = (text) => ({ cell_type: "code", metadata: {}, execution_count: null, outputs: [], source: text.split("\n").map((l, i, a) => l + (i < a.length - 1 ? "\n" : "")) });

// ── Cell sources ─────────────────────────────────────────────────────────────
const FORM = `#@title Step 1 — paste your credentials  { display-mode: "form" }
# How to get each value: the setup/*.md files (they also ship inside the repo) explain it, one service per file.

GITHUB_TOKEN  = "" #@param {type:"string"}   # github PAT with 'repo' scope — setup/01-github-setup.md
GITHUB_REPO   = "captcha-service" #@param {type:"string"}
GITHUB_API    = "https://api.github.com"    # (tests override this; leave as is)

TURSO_URL     = "" #@param {type:"string"}   # libsql://... — setup/02-turso-setup.md
TURSO_TOKEN   = "" #@param {type:"string"}

ADMIN_USERNAME = "" #@param {type:"string"}  # your login for capcha.namansoni.in/admin
ADMIN_PASSWORD = "" #@param {type:"string"}

E2B_API_KEY   = "" #@param {type:"string"}   # e2b.dev — setup/04-e2b-setup.md (can be empty for now)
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
    print("Generated APP_SECRET (copy it — you will paste it into Vercel):")
print("APP_SECRET =", APP_SECRET)

missing = [k for k, v in {
    "GITHUB_TOKEN": GITHUB_TOKEN, "TURSO_URL": TURSO_URL, "TURSO_TOKEN": TURSO_TOKEN,
    "ADMIN_USERNAME": ADMIN_USERNAME, "ADMIN_PASSWORD": ADMIN_PASSWORD,
}.items() if not str(v).strip()]
if missing:
    print()
    print("Still missing:", ", ".join(missing), "— fill the form above and re-run this cell.")
else:
    print()
    print("Required credentials look good. Run the next cells in order.")`;

const UNPACK = `#@title Step 2 — unpack the project
import base64, io, json, os, shutil, zipfile

PROJECT_DIR = "/content/captcha-service"
if os.path.exists(PROJECT_DIR):
    shutil.rmtree(PROJECT_DIR)

raw = base64.b64decode(PROJECT_ZIP_B64)
with zipfile.ZipFile(io.BytesIO(raw)) as z:
    assert z.testzip() is None, "zip integrity check failed"
    z.extractall("/content")

files = []
for root, dirs, names in os.walk(PROJECT_DIR):
    dirs[:] = [d for d in dirs if d not in ("node_modules", ".next", "cache")]
    for n in names:
        files.append(os.path.relpath(os.path.join(root, n), "/content"))
print(f"Extracted {len(files)} files ({len(raw)/1024:.0f} KB) to {PROJECT_DIR}")
assert os.path.exists(PROJECT_DIR + "/package.json"), "package.json missing — extraction failed"
print("Ready. Continue with Step 3 (GitHub upload).")`;

const GITHUB = `#@title Step 3 — create the private GitHub repo and upload  (Phase 1)
import base64, hashlib, json, os, requests

assert GITHUB_TOKEN.strip(), "GITHUB_TOKEN is empty — fill Step 1 and re-run it"
API = GITHUB_API.rstrip("/")

sess = requests.Session()
sess.headers.update({"Authorization": "Bearer " + GITHUB_TOKEN, "Accept": "application/vnd.github+json"})

def gh(method, path, body=None, ok=(200, 201, 204)):
    r = sess.request(method, API + path, json=body, timeout=180)
    if r.status_code not in ok:
        raise RuntimeError("GitHub API %s %s -> %s: %s" % (method, path, r.status_code, r.text[:400]))
    return r.json() if r.text.strip() else {}

me = gh("GET", "/user")
owner = me["login"]
print("Signed in to GitHub as:", owner)

repo = gh("GET", "/repos/%s/%s" % (owner, GITHUB_REPO), ok=(200, 404))
if isinstance(repo, dict) and repo.get("message") == "Not Found":
    gh("POST", "/user/repos", {"name": GITHUB_REPO, "private": True, "auto_init": False})
    print("Created private repo:", owner + "/" + GITHUB_REPO)
else:
    print("Repo exists already — uploading a new commit on top of it.")

# Best effort: save a copy of this very notebook into the repo so it is versioned with the code.
try:
    from google.colab import _message
    nb = _message.blocking_request("get_ipynb")
    p = os.path.join(PROJECT_DIR, "setup", "colab-deploy.ipynb")
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w") as f:
        json.dump(nb["ipynb"], f)
    print("Saved a copy of this notebook into setup/colab-deploy.ipynb")
except Exception as e:
    print("Notebook self-copy skipped (fine — keep your own copy of this file):", str(e)[:120])

# Collect every project file.
upload = []
for root, dirs, names in os.walk("/content/captcha-service"):
    dirs[:] = [d for d in dirs if d not in ("node_modules", ".next", "cache")]
    for n in names:
        p = os.path.join(root, n)
        upload.append((p, os.path.relpath(p, "/content")))
print("Files to upload:", len(upload))

# Existing branch? Then commit on top of its head; otherwise bootstrap an empty repo.
ref = gh("GET", "/repos/%s/%s/git/ref/heads/main" % (owner, GITHUB_REPO), ok=(200, 404))
if isinstance(ref, dict) and "object" in ref:
    parents = [ref["object"]["sha"]]
    base_tree = gh("GET", "/repos/%s/%s/git/commits/%s" % (owner, GITHUB_REPO, parents[0]))["tree"]["sha"]
    print("Updating existing branch main at", parents[0][:8])
else:
    parents, base_tree = [], None
    print("Empty repo — creating branch main")

tree_entries = []
for i, (p, rel) in enumerate(sorted(upload)):
    data = open(p, "rb").read()
    gh("POST", "/repos/%s/%s/git/blobs" % (owner, GITHUB_REPO),
       {"content": base64.b64encode(data).decode(), "encoding": "base64"})
    sha = hashlib.sha1(("blob %d\\0" % len(data)).encode() + data).hexdigest()
    tree_entries.append({"path": rel, "mode": "100644", "type": "blob", "sha": sha})
    if (i + 1) % 15 == 0:
        print("  uploaded %d/%d blobs" % (i + 1, len(upload)))

payload = {"tree": tree_entries}
if base_tree:
    payload["base_tree"] = base_tree
tree = gh("POST", "/repos/%s/%s/git/trees" % (owner, GITHUB_REPO), payload)["sha"]
commit = gh("POST", "/repos/%s/%s/git/commits" % (owner, GITHUB_REPO),
            {"message": "captcha service — full project", "tree": tree, "parents": parents})["sha"]
if parents:
    gh("PATCH", "/repos/%s/%s/git/refs/heads/main" % (owner, GITHUB_REPO), {"sha": commit, "force": True})
else:
    gh("POST", "/repos/%s/%s/git/refs" % (owner, GITHUB_REPO), {"ref": "refs/heads/main", "sha": commit})

print()
print("UPLOAD COMPLETE ->", "https://github.com/%s/%s" % (owner, GITHUB_REPO))
print("Next: open vercel.com and import this repo (instructions in the next cell / setup/03-vercel-setup.md).")`;

const TURSO = `#@title Step 4 — verify Turso and create the tables  (Phase 3a)
import json, requests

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

# The schema is read straight from the project source, so it can never drift from the code.
src = open("/content/captcha-service/src/lib/db.ts").read()
schema_sql = src.split("export const SCHEMA = \`")[1].split("\`")[0]
stmts = [s.strip() for s in schema_sql.split(";") if s.strip() and not s.strip().startswith("--")]

r = pipeline(["SELECT 1 AS ok"])
if r.status_code != 200:
    print("TURSO CONNECT FAILED ->", r.status_code, r.text[:300])
    print("Check TURSO_URL / TURSO_TOKEN. The app also creates tables automatically,")
    print("so you can continue — but connectivity must work for the deployment to run.")
else:
    print("Turso connection OK (%s)" % HTTP)
    r2 = pipeline(stmts)
    if r2.status_code == 200:
        results = r2.json().get("results", [])
        errors = [x for x in results if isinstance(x, dict) and x.get("type") == "error"]
        if errors:
            print("Some statements failed:", json.dumps(errors)[:400])
        else:
            print("Executed %d schema statements — tables are ready." % len(stmts))
    else:
        print("Schema creation failed ->", r2.status_code, r2.text[:300])`;

const E2B = `#@title Step 5 — build the E2B browser template  (Phase 3b, ~5–10 min, run once)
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
    print("Building the sandbox template (Chromium + Playwright). This pulls a ~2 GB image once —")
    print("watch the build log below; it can take 5-10 minutes.")
    env = dict(os.environ, E2B_API_KEY=E2B_API_KEY)
    proc = subprocess.run(["node", "build.mjs"], cwd=build_dir, env=env)
    if proc.returncode == 0:
        print()
        print("TEMPLATE READY:", template_name)
        print("Browser task types are enabled. You can verify in the admin dashboard:")
        print("  Settings -> E2B -> 'Test sandbox'")
    else:
        print()
        print("Build failed — re-run this cell once or twice (image pulls resume).")
        print("If it keeps failing, see setup/04-e2b-setup.md -> Troubleshooting.")`;

const E2E = `#@title Step 6 — end-to-end test against your deployment  (Phase 4)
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
def gray_png(rows, w=None, h=None):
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
    print("Some checks failed — see the lines above and setup/03-vercel-setup.md troubleshooting.")
print("=" * 50)`;

// ── Assemble the notebook ────────────────────────────────────────────────────
const cells = [
  md(`# 🚀 captcha service — one-notebook deploy

You never need a terminal. This notebook does everything except two clicks on vercel.com.

| Phase | What happens | Where |
|---|---|---|
| **1** | Creates a **private GitHub repo** and uploads the whole project | Step 3 (automatic) |
| **2** | Imports the repo on **Vercel** and sets the environment variables | your browser (~3 min, instructions below) |
| **3** | Creates the **Turso** tables and builds the **E2B browser template** | Steps 4–5 (automatic) |
| **4** | Runs a real end-to-end test against your deployed site | Step 6 (automatic) |

**Before you start**, collect (each takes ~2 minutes, all in the browser):
- GitHub token with \`repo\` scope — [setup/01-github-setup.md](https://github.com) *(also shipped inside the repo under \`setup/\`)*
- Turso database URL + token — \`setup/02-turso-setup.md\`
- E2B API key (optional for now) — \`setup/04-e2b-setup.md\`

▶ **How to use:** fill the form in **Step 1**, then run the cells top to bottom.
The form cell and Phase 2 markdown tell you exactly when to switch to your browser.`),
  code(FORM),
  md(`## The project files

The next cell unpacks the full project (embedded in this notebook — no downloads needed).`),
  code(`#@title Step 2a — the project zip (base64, generated automatically)\nPROJECT_ZIP_B64 = (\n${chunks.map((c) => '    "' + c + '"').join("\n")}\n)\nprint("zip payload:", len(PROJECT_ZIP_B64), "chars")`),
  code(UNPACK),
  md(`## Phase 1 — GitHub upload

This creates a private repo under your account and pushes everything in a single commit.
If the repo already exists it just adds a new commit (safe to re-run).

Requires the GITHUB_TOKEN from **Step 1** (the setup/01-github-setup.md file explains how to create it).`),
  code(GITHUB),
  md(`## Phase 2 — deploy on Vercel (do this in your browser, ~3 minutes)

**Keep this notebook open — you'll come back.**

1. Go to **[vercel.com](https://vercel.com)** → **Login → Continue with GitHub** (same account).
2. **Add New → Project** → find \`${"captcha-service"}\` (the repo Step 3 just created) → **Import**.
3. Framework is auto-detected (Next.js). Leave all build settings on default.
4. Scroll to **Environment Variables** and add exactly these five:

| Name | Value |
|---|---|
| \`TURSO_DATABASE_URL\` | your \`libsql://…\` from Turso |
| \`TURSO_AUTH_TOKEN\` | your Turso token |
| \`APP_SECRET\` | the value printed by **Step 1** |
| \`ADMIN_USERNAME\` | your admin username |
| \`ADMIN_PASSWORD\` | a long, random admin password |

5. Optional right now (everything except the first two can also be set later in the admin dashboard): \`LLM_BASE_URL\`, \`LLM_API_KEY\`, \`LLM_MODEL\`, \`STT_BASE_URL\`, \`STT_API_KEY\`, \`STT_MODEL\`, \`E2B_API_KEY\`, \`E2B_TEMPLATE\`.
6. **Deploy** → wait ~1 minute.
7. **Settings → Domains → Add** → \`capcha.namansoni.in\`, then in Cloudflare DNS add a
   \`CNAME\` record: name \`capcha\` → target \`cname.vercel-dns.com\`, **DNS only (grey cloud)**.

Full details with screenshots-level steps: \`setup/03-vercel-setup.md\` (also inside the repo).

When the deployment is green, continue with Step 4 below. You can run Steps 4–5 while the build finishes.`),
  code(TURSO),
  md(`## Phase 3b — E2B browser template

Builds the sandbox image (Chromium + Playwright) that the **Turnstile / Cloudflare / reCAPTCHA**
task types run in. One time only, ~5–10 minutes, mostly image download. Requires \`E2B_API_KEY\`
from **Step 1** — skip this cell entirely if you're starting with image/grid/audio/slider tasks.`),
  code(E2B),
  md(`## Phase 4 — end to end test

Set \`BASE_URL\` (defaults to \`https://capcha.namansoni.in\`) and run.
This performs the same checks the project was built with: blank landing page, admin login,
key creation, error paths, a **real slider solve at exact coordinates**, result polling,
balance, and (if you filled the vision model in Step 1) a real image → text solve.`),
  code(E2E),
  md(`## Troubleshooting

- **Step 3 fails with 401** → the GitHub token is wrong or expired; create a new one (\`setup/01-github-setup.md\`).
- **Step 4 fails** → wrong Turso URL/token, or the URL isn't \`libsql://…\` (\`setup/02-turso-setup.md\`).
- **Phase 4: 503 ERROR_NOT_CONFIGURED** → you skipped the vision model — that's fine; configure it
  later in the admin dashboard (Settings), or re-run Step 1 with the LLM fields filled.
- **Phase 4: connection refused / 404** → the Vercel deployment isn't done yet, or the domain
  isn't attached yet. Use the \`*.vercel.app\` URL Vercel shows in the meantime.
- **Turnstile tasks fail with NO_TOKEN** → the widget served an interactive challenge or scored
  the sandbox IP too low. Pass your own proxy (task \`proxy\` field, or admin Settings → Browser defaults).
- Browser tasks and template building need **E2B** (\`setup/04-e2b-setup.md\`).

The \`setup/\` folder in your GitHub repo contains all four guides. The admin dashboard
(\`/admin\`) has full API docs with a copy button — that's what you hand to ChatGPT along with an
API key (never the admin password).`),
];

const nb = {
  nbformat: 4,
  nbformat_minor: 0,
  metadata: {
    colab: { name: "captcha-service-deploy.ipynb", provenance: [], toc_visible: true },
    language_info: { name: "python" },
    kernelspec: { name: "python3", display_name: "Python 3" },
  },
  cells,
};

fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, JSON.stringify(nb, null, 1) + "\n");
console.log(`Notebook written: ${OUT}`);
console.log(`  zip embedded: ${zip.length} bytes → ${zipB64.length} base64 chars`);
console.log(`  cells: ${cells.length}`);
