/**
 * Single source of truth for the API documentation shown in the admin dashboard
 * ("Docs" tab → Copy). Keep this in sync with src/solvers/* and the API routes.
 */
export const DOCS_MD = `# Captcha Service — API Documentation

A self-hosted captcha-solving API. You send a captcha; a vision model, a speech-to-text model,
a computer-vision routine, or a real Chromium sandbox solves it and returns the answer.

- **Base URL:** \`https://capcha.namansoni.in/api\`
- **Protocol:** JSON over HTTPS, \`POST\` only. Every request carries your \`clientKey\`.
- **Style:** Capsolver/2Captcha-compatible (\`createTask\` → \`getTaskResult\`), except that
  \`createTask\` already returns the solution when the solve finishes inside the request
  (it almost always does). Poll \`getTaskResult\` only when \`status\` is \`"pending"\` or \`"processing"\`.
- **Time budget:** each task has a server-side deadline (default 120 s, max 240 s).

---

## 1. Authentication

Every call includes \`clientKey\` in the JSON body. Keys look like \`csk_<48 hex chars>\` and are created
in the admin dashboard. Keys are stored hashed; if you lose one, revoke it and make a new one.

| HTTP | errorCode | Meaning |
|---|---|---|
| 403 | \`ERROR_KEY_DOES_NOT_EXIST\` | Unknown \`clientKey\` |
| 403 | \`ERROR_KEY_INACTIVE\` | Key was revoked |
| 429 | \`ERROR_RATE_LIMITED\` | Hourly task limit for this key reached (global, or the per-key limit) |
| 503 | \`ERROR_NOT_CONFIGURED\` | The service owner has not finished configuring a required integration |
| 400 | \`ERROR_BAD_PARAMETERS\` | Validation error — \`errorDescription\` names the field |
| 400 | \`ERROR_TASK_NOT_SUPPORTED\` | Unknown \`task.type\` |
| 404 | \`ERROR_TASKID_INVALID\` | Unknown \`taskId\` or it belongs to a different key |

Error responses always look like:

\`\`\`json
{ "errorId": 1, "errorCode": "ERROR_BAD_PARAMETERS", "errorDescription": "body: Required" }
\`\`\`

When a task was accepted but could not be solved, \`errorId\` is still \`0\` and the failure is inside the task:
\`"status": "failed"\` plus \`errorCode\` / \`errorDescription\`. Common task-level codes:
\`ERROR_SOLVER_FAILED\`, \`ERROR_UPSTREAM\` (model provider error), \`ERROR_TIMEOUT\`.

---

## 2. Endpoints

### POST /api/createTask

\`\`\`json
{
  "clientKey": "csk_…",
  "task": { "type": "ImageToTextTask", "body": "<base64 image>" }
}
\`\`\`

Response (solved inline):

\`\`\`json
{
  "errorId": 0,
  "taskId": "6f1c2f0e-…",
  "status": "ready",
  "solveTimeMs": 1840,
  "solution": { "text": "K7pQz" }
}
\`\`\`

Response (still working — poll):

\`\`\`json
{ "errorId": 0, "taskId": "6f1c2f0e-…", "status": "processing", "solveTimeMs": null }
\`\`\`

### POST /api/getTaskResult

\`\`\`json
{ "clientKey": "csk_…", "taskId": "6f1c2f0e-…" }
\`\`\`

\`\`\`json
{
  "errorId": 0,
  "taskId": "6f1c2f0e-…",
  "status": "ready",
  "createTime": 1798600000,
  "endTime": 1798600002,
  "solveTimeMs": 1840,
  "solution": { "text": "K7pQz" }
}
\`\`\`

### POST /api/getBalance

\`\`\`json
{ "clientKey": "csk_…", "keyName": "chatgpt-testing", "tasksTotal": 132, "hourlyLimit": 120, "hourlyUsed": 4,
  "byType": { "TurnstileTask": { "total": 80, "ready": 76, "failed": 4 } } }
\`\`\`

---

## 3. Task types

### 3.1 \`ImageToTextTask\` — distorted text CAPTCHAs

| Field | Type | Required | Notes |
|---|---|---|---|
| body | string | one of body/imageUrl | base64 of the image (raw base64 or a full data URL) |
| imageUrl | string | one of | public http(s) URL; the service downloads it |
| caseSensitive | boolean | no (default true) | set false to lowercase the answer |
| numeric | boolean | no (default false) | answer must be digits only |
| minLength / maxLength | integer | no | passed to the model as a hint |
| hint | string | no | free-text hint, e.g. "4 letters, no digits" |

**Solution:** \`{ "text": "K7pQz" }\`

### 3.2 \`GridSelectTask\` — "select all tiles with …"

| Field | Type | Required | Notes |
|---|---|---|---|
| body / imageUrl | string | one of | the **whole grid** as one image |
| prompt | string | yes | what to select, e.g. "traffic lights" |
| rows / cols | integer | no (3 / 3) | grid layout; indices are row-major from the top-left |

**Solution:** \`{ "tiles": [0, 4, 5], "rows": 3, "cols": 3 }\` — click those tiles in your client.

### 3.3 \`AudioToTextTask\` — spoken-character audio CAPTCHAs

| Field | Type | Required | Notes |
|---|---|---|---|
| body | string | one of body/audioUrl | base64 audio: WAV, MP3, OGG or M4A |
| audioUrl | string | one of | public http(s) URL |
| language | string | no ("en") | ISO-639-1 code passed to the speech model |
| numeric | boolean | no | keep digits only |
| prompt | string | no | context hint for the speech model |

**Solution:** \`{ "text": "482913" }\`

### 3.4 \`SliderTask\` — slider puzzle offset (pure computer vision, no model)

| Field | Type | Required | Notes |
|---|---|---|---|
| body / imageUrl | string | yes | the background image **with the gap** |
| piece | string | no | base64 of the slider piece (PNG with transparency is best). Improves accuracy a lot |
| pieceY | integer | no | vertical position of the piece, if you know it |

**Solution with piece:** \`{ "x": 183, "y": 97, "method": "piece", "score": 4.21, "backgroundWidth": 300 }\`
**Solution without piece:** \`{ "x": 181, "gapWidth": 52, "method": "gap", "confidence": "medium", "backgroundWidth": 300 }\`

\`x\` is the horizontal offset in **image pixels**. If the image is displayed scaled, multiply by
\`displayedWidth / backgroundWidth\` before moving the slider.

### 3.5 \`TurnstileTask\` — Cloudflare Turnstile widget token

> **Browser defaults:** if the admin has configured a default proxy / User-Agent / wait times, tasks that
> omit \`proxy\`, \`userAgent\` or \`waitMs\` use those defaults. Explicit fields in the task always win.

A real Chromium (in an E2B sandbox) opens \`websiteURL\`, lets the widget run, clicks the checkbox if
one is shown, and returns the token the page received.

| Field | Type | Required | Notes |
|---|---|---|---|
| websiteURL | string | yes | the page that embeds the widget |
| sitekey | string | no | informational: the result reports whether it was found on the page |
| proxy | object | no | \`{ "server": "http://host:port", "username": "…", "password": "…" }\` |
| userAgent | string | no | custom UA for the browser (returned in the solution) |
| waitMs | integer | no (≈ budget) | how long to wait for the token after navigation, 5000–180000 |

**Solution:** \`{ "token": "0.abcdef…", "userAgent": "Mozilla/5.0 …", "clicks": 1, "sitekeyFound": true, "pageUrl": "…" }\`

Submit \`token\` to the target site exactly as its own form would (usually the \`cf-turnstile-response\`
field). Tokens are single-use, expire after 300 seconds, and are bound to the User-Agent returned in the
solution — send that same UA with your request to the target site.

**What to expect.** The widget is deliberately lenient for real browsers, so the non-interactive path
usually succeeds from a sandbox. If the result is \`NO_TOKEN\`, the widget served an interactive challenge
or scored the sandbox's IP too low — pass your own \`proxy\` and retry.

### 3.6 \`AntiCloudflareTask\` — full-page challenge (\`cf_clearance\`)

For pages behind Cloudflare's managed challenge ("Just a moment…"). The sandbox browser navigates,
clicks the verify box if shown, waits for the challenge to clear, and returns **all cookies** it earned.

| Field | Type | Required | Notes |
|---|---|---|---|
| websiteURL | string | yes | the protected page |
| proxy | object | recommended | see the binding note below |
| userAgent | string | no | |
| waitMs | integer | no | |

**Solution:**

\`\`\`json
{
  "cfClearance": "…",
  "cookies": [ { "name": "cf_clearance", "value": "…", "domain": "example.com", "path": "/", "httpOnly": true, "secure": true, "sameSite": "None" } ],
  "userAgent": "Mozilla/5.0 …",
  "pageUrl": "https://example.com/",
  "clicks": 1,
  "sawChallenge": true,
  "note": "cf_clearance is bound to the IP + User-Agent that earned it…"
}
\`\`\`

**Binding — read this.** \`cf_clearance\` is tied to the IP address and User-Agent that completed the
challenge. If the sandbox solved it on its own IP and your client then calls the site from a different
IP, Cloudflare rejects the cookie. Therefore:

1. Pass a \`proxy\` you control (the one your client will also use), **and**
2. Send every subsequent request with the returned \`userAgent\` and the returned cookies.

If you omit \`proxy\`, the result is still useful for learning (you can see the challenge flow), but the
cookie will only work from the sandbox's IP.

### 3.7 \`RecaptchaV2Task\` — Google reCAPTCHA v2 (checkbox path)

| Field | Type | Required | Notes |
|---|---|---|---|
| websiteURL | string | yes | |
| sitekey | string | yes | |
| proxy / userAgent / waitMs | | no | as above |

**Solution:** \`{ "gRecaptchaResponse": "…", "userAgent": "…", "clicks": 1, "pageUrl": "…" }\`

This build handles the **checkbox path only**. When Google's risk engine decides to show an image puzzle,
the task fails with \`errorCode: "ERROR_SOLVER_FAILED"\` and a description starting with
\`reCAPTCHA showed an image challenge\`. That is the expected outcome from a datacenter IP.

---

## 4. Test against your own Cloudflare site (recommended first step)

Cloudflare publishes **test sitekeys** for Turnstile so you can exercise your integration without
triggering real challenges. Add one to your own test page:

| Sitekey | Behaviour |
|---|---|
| \`1x00000000000000000000AA\` | Always passes (visible widget) |
| \`3x00000000000000000000FF\` | Forces an interactive challenge (visible widget) |
| \`2x00000000000000000000AA\` | Always blocks (visible widget) |
| \`1x00000000000000000000BB\` | Always passes (invisible widget) |

Minimal test page:

\`\`\`html
<!doctype html>
<html>
  <head>
    <script src="https://challenges.cloudflare.com/turnstile/v0/api.js" async defer></script>
  </head>
  <body>
    <form method="POST" action="/verify">
      <div class="cf-turnstile" data-sitekey="1x00000000000000000000AA"></div>
      <button type="submit">Submit</button>
    </form>
  </body>
</html>
\`\`\`

Then call \`TurnstileTask\` with \`websiteURL\` pointing at that page. For the full-page challenge,
enable "Under Attack Mode" on a test hostname in the Cloudflare dashboard and use \`AntiCloudflareTask\`.

---

## 5. Client examples

### Python (requests)

\`\`\`python
import base64, time, requests

BASE = "https://capcha.namansoni.in/api"
CLIENT_KEY = "csk_…"

def solve(task: dict, timeout: int = 240) -> dict:
    r = requests.post(f"{BASE}/createTask", json={"clientKey": CLIENT_KEY, "task": task}, timeout=300)
    r.raise_for_status()
    data = r.json()
    if data.get("errorId"):
        raise RuntimeError(f'{data["errorCode"]}: {data["errorDescription"]}')
    task_id = data["taskId"]
    deadline = time.time() + timeout
    while data.get("status") in ("pending", "processing") and time.time() < deadline:
        time.sleep(2)
        data = requests.post(f"{BASE}/getTaskResult", json={"clientKey": CLIENT_KEY, "taskId": task_id}, timeout=60).json()
    if data.get("status") != "ready":
        raise RuntimeError(f'{data.get("errorCode")}: {data.get("errorDescription")}')
    return data["solution"]

# 1) Text CAPTCHA from a file
with open("captcha.png", "rb") as f:
    b64 = base64.b64encode(f.read()).decode()
print(solve({"type": "ImageToTextTask", "body": b64}))

# 2) Grid puzzle
print(solve({"type": "GridSelectTask", "imageUrl": "https://example.com/grid.jpg", "prompt": "buses", "rows": 3, "cols": 3}))

# 3) Audio CAPTCHA
with open("captcha.mp3", "rb") as f:
    b64 = base64.b64encode(f.read()).decode()
print(solve({"type": "AudioToTextTask", "body": b64, "numeric": True}))

# 4) Slider puzzle
with open("bg.png", "rb") as f:
    bg = base64.b64encode(f.read()).decode()
with open("piece.png", "rb") as f:
    piece = base64.b64encode(f.read()).decode()
print(solve({"type": "SliderTask", "body": bg, "piece": piece}))

# 5) Turnstile token
print(solve({"type": "TurnstileTask", "websiteURL": "https://your-test-site.example/login"}))

# 6) Cloudflare cf_clearance through your own proxy
print(solve({
    "type": "AntiCloudflareTask",
    "websiteURL": "https://your-test-site.example/",
    "proxy": {"server": "http://proxy.example:8080", "username": "user", "password": "pass"},
}))
\`\`\`

### JavaScript (Node 18+, fetch)

\`\`\`javascript
import { readFileSync } from "node:fs";

const BASE = "https://capcha.namansoni.in/api";
const CLIENT_KEY = process.env.CAPTCHA_CLIENT_KEY;

async function solve(task, { timeoutMs = 240_000 } = {}) {
  let res = await fetch(\`\${BASE}/createTask\`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ clientKey: CLIENT_KEY, task }),
  }).then((r) => r.json());
  if (res.errorId) throw new Error(\`\${res.errorCode}: \${res.errorDescription}\`);

  const deadline = Date.now() + timeoutMs;
  while (res.status === "pending" || res.status === "processing") {
    if (Date.now() > deadline) throw new Error("gave up waiting for the task");
    await new Promise((r) => setTimeout(r, 2000));
    res = await fetch(\`\${BASE}/getTaskResult\`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ clientKey: CLIENT_KEY, taskId: res.taskId }),
    }).then((r) => r.json());
  }
  if (res.status !== "ready") throw new Error(\`\${res.errorCode}: \${res.errorDescription}\`);
  return res.solution;
}

const body = readFileSync("captcha.png").toString("base64");
console.log(await solve({ type: "ImageToTextTask", body }));
console.log(await solve({ type: "TurnstileTask", websiteURL: "https://your-test-site.example/login" }));
\`\`\`

### curl

\`\`\`bash
# Create a key in the dashboard, then:
curl -s https://capcha.namansoni.in/api/createTask \\
  -H 'content-type: application/json' \\
  -d '{"clientKey":"csk_…","task":{"type":"TurnstileTask","websiteURL":"https://your-test-site.example/login"}}'

curl -s https://capcha.namansoni.in/api/getTaskResult \\
  -H 'content-type: application/json' \\
  -d '{"clientKey":"csk_…","taskId":"TASK_ID_FROM_ABOVE"}'
\`\`\`

---

## 6. Using the token/cookie you got back

- **Turnstile:** put \`solution.token\` into the field the site expects (\`cf-turnstile-response\` by
  default) and submit the site's form/AJAX request. Tokens are single-use, valid for 300 s.
- **reCAPTCHA v2:** put \`solution.gRecaptchaResponse\` into \`g-recaptcha-response\`.
- **Cloudflare \`cf_clearance\`:** set every cookie from \`solution.cookies\` on your HTTP client and send
  \`solution.userAgent\` as the \`User-Agent\` header — **from the same proxy IP** the task used.

---

## 7. Limits & honest caveats

- Inline image/audio bodies are not stored after the task finishes (privacy + DB size). Tasks that carry
  them cannot be retried via \`getTaskResult\`; create a new task instead.
- Browser tasks run a **stock Chromium** in a sandbox. No fingerprint spoofing, no automation-flag hiding.
  Success depends on the IP reputation of the sandbox (or your proxy) and the target's tolerance.
- This service is for **your own sites and authorised testing**. Automating past bot protection on sites
  you do not own violates their terms and may be unlawful.
- Rate limit: global default of 120 tasks/hour per key (admin-configurable in Settings → Limits), and each
  key can have its own override (API Keys tab).
- Solve deadline: 120 s by default (admin-configurable, max 240 s).
- Browser defaults: the service owner can set a default proxy, User-Agent and wait timeouts in the admin
  dashboard. A task that includes its own \`proxy\`, \`userAgent\` or \`waitMs\` overrides them.
`;

/** Compact version for pasting into a chat prompt when token space matters. */
export const DOCS_SUMMARY_MD = `# Captcha Service API (quick reference)

Base: https://capcha.namansoni.in/api — POST JSON, body includes "clientKey".

POST /createTask  {"clientKey","task":{"type",...}} → {errorId, taskId, status, solveTimeMs, solution | errorCode+errorDescription}
POST /getTaskResult {"clientKey","taskId"} → same shape; poll while status is pending/processing
POST /getBalance {"clientKey"} → {tasksTotal, hourlyLimit, hourlyUsed, byType}

Task types:
- ImageToTextTask {body|imageUrl, caseSensitive?, numeric?, hint?} → {text}
- GridSelectTask {body|imageUrl, prompt, rows?, cols?} → {tiles:[row-major indices]}
- AudioToTextTask {body|audioUrl, language?, numeric?} → {text}
- SliderTask {body|imageUrl (background), piece? (base64), pieceY?} → {x, y?, method}
- TurnstileTask {websiteURL, sitekey?, proxy?, userAgent?, waitMs?} → {token, userAgent}
- AntiCloudflareTask {websiteURL, proxy?, userAgent?, waitMs?} → {cfClearance, cookies[], userAgent}
- RecaptchaV2Task {websiteURL, sitekey, proxy?} → {gRecaptchaResponse, userAgent}

Errors: {errorId:1, errorCode, errorDescription}. Tasks that fail to solve return errorId 0 with status "failed".
Limits: ~120 tasks/hour/key, 120 s deadline. Browser tasks use a stock Chromium in a sandbox.
`;
