/**
 * End-to-end smoke test against a running instance.
 *
 *   BASE_URL=http://localhost:3000 ADMIN_USERNAME=admin ADMIN_PASSWORD=secret npm run smoke
 *
 * Exercises: blank landing page, admin login (wrong + right), session enforcement,
 * API key creation, every error path of createTask, a real slider solve (pure CV),
 * image-to-text + grid + audio through an in-process mock OpenAI-compatible server,
 * getTaskResult and getBalance. Needs no external services.
 */
import http from "node:http";
import { PNG } from "pngjs";
import { chatText } from "../src/lib/openai";

const BASE = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/+$/, "");
const USER = process.env.ADMIN_USERNAME ?? "admin";
const PASS = process.env.ADMIN_PASSWORD ?? "admin";

let passed = 0;
let failed = 0;
function check(name: string, cond: boolean, detail?: unknown) {
  if (cond) {
    passed += 1;
    console.log(`  ✓ ${name}`);
  } else {
    failed += 1;
    console.log(`  ✗ ${name}`, detail !== undefined ? JSON.stringify(detail).slice(0, 300) : "");
  }
}

let cookie = "";
async function call(path: string, body?: unknown, opts: { withCookie?: boolean; method?: string } = {}) {
  const res = await fetch(BASE + path, {
    method: opts.method ?? (body === undefined ? "GET" : "POST"),
    headers: { "content-type": "application/json", ...(opts.withCookie && cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: "manual",
  });
  const setCookie = res.headers.get("set-cookie");
  if (setCookie) cookie = setCookie.split(";")[0];
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not json */
  }
  return { status: res.status, text, json };
}

// ── Mock OpenAI-compatible server ─────────────────────────────────────────────
function startMockLlm(): Promise<{ url: string; close: () => void; calls: Record<string, number> }> {
  const calls: Record<string, number> = {};
  const server = http.createServer((req, res) => {
    let data = "";
    req.on("data", (c) => (data += c));
    req.on("end", () => {
      const url = req.url ?? "";
      calls[url] = (calls[url] ?? 0) + 1;
      res.setHeader("content-type", "application/json");
      if (url.endsWith("/chat/completions")) {
        const body = JSON.parse(data);
        const sys = body.messages?.[0]?.content ?? "";
        const isGrid = String(sys).includes("row-major");
        const hasImage = JSON.stringify(body.messages).includes("data:image/");
        if (isGrid) {
          res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: '{"tiles":[0,4,8]}' } }] }));
        } else if (hasImage) {
          // Simulates a reasoning model: empty visible content, answer at the end of reasoning.
          res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "", reasoning_content: "I read the characters one by one.\nK7pQz" }, finish_reason: "stop" }] }));
        } else if ((body.max_tokens ?? 0) < 100) {
          res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "" }, finish_reason: "length" }] }));
        } else {
          res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: "no-image" } }] }));
        }
      } else if (url.endsWith("/audio/transcriptions")) {
        res.end(JSON.stringify({ text: " 4 8 2 9 1 3 " }));
      } else {
        res.statusCode = 404;
        res.end("{}");
      }
    });
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as { port: number };
      resolve({ url: `http://127.0.0.1:${addr.port}/v1`, close: () => server.close(), calls });
    });
  });
}

// ── Image fixtures (generated with pngjs) ─────────────────────────────────────
function noiseBg(w = 300, h = 150, gapX = 180, gapW = 50) {
  const png = new PNG({ width: w, height: h });
  let seed = 42;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const original = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) original[i] = 60 + Math.floor(rnd() * 160);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const inGap = x >= gapX && x < gapX + gapW && y >= 40 && y < 40 + gapW;
      const v = inGap ? 20 : original[i];
      png.data[i * 4] = v;
      png.data[i * 4 + 1] = v;
      png.data[i * 4 + 2] = v;
      png.data[i * 4 + 3] = 255;
    }
  }
  return { bg: PNG.sync.write(png), original, w, gapX, gapW };
}
function pieceFrom(original: Uint8Array, w: number, gapX: number, gapY: number, size: number) {
  const png = new PNG({ width: size, height: size });
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const v = original[(gapY + y) * w + (gapX + x)];
      const i = (y * size + x) * 4;
      png.data[i] = v;
      png.data[i + 1] = v;
      png.data[i + 2] = v;
      png.data[i + 3] = 255;
    }
  }
  return PNG.sync.write(png);
}
function tinyPng() {
  const png = new PNG({ width: 4, height: 4 });
  for (let i = 0; i < 16; i++) {
    png.data[i * 4] = 200;
    png.data[i * 4 + 3] = 255;
  }
  return PNG.sync.write(png);
}

async function main() {
  console.log(`Smoke test against ${BASE}\n`);

  console.log("Public surface");
  const home = await fetch(BASE + "/", { redirect: "manual" });
  const homeHtml = await home.text();
  check("GET / returns 200 and renders nothing visible", home.status === 200 && homeHtml.replace(/<head>[\s\S]*?<\/head>/, "").replace(/<script[\s\S]*?<\/script>/g, "").replace(/<[^>]+>/g, "").trim() === "", homeHtml.slice(0, 120));
  const adminPage = await fetch(BASE + "/admin", { redirect: "manual" });
  check("GET /admin renders the login page", adminPage.status === 200 && /Sign in/i.test(await adminPage.text()));

  console.log("\nAdmin auth");
  const bad = await call("/api/admin/login", { username: USER, password: "definitely-wrong" });
  check("wrong password → 401", bad.status === 401, bad);
  const noCookie = await call("/api/admin/keys");
  check("admin API without session → 401", noCookie.status === 401, noCookie.status);
  const good = await call("/api/admin/login", { username: USER, password: PASS });
  check("correct login → 200 + session cookie", good.status === 200 && /cs_admin=/.test(cookie), good);
  const dash = await fetch(BASE + "/admin/dashboard", { headers: { cookie }, redirect: "manual" });
  check("GET /admin/dashboard with session → 200", dash.status === 200 && /captcha service/.test(await dash.text()));
  const dashNo = await fetch(BASE + "/admin/dashboard", { redirect: "manual" });
  check("GET /admin/dashboard without session → redirect to /admin", dashNo.status === 307 || dashNo.status === 302, dashNo.status);

  console.log("\nFresh-database bootstrap");
  const overviewFirst = await call("/api/admin/overview", undefined, { withCookie: true });
  check(
    "overview is safe as the very first DB access on a fresh database",
    overviewFirst.status === 200 && overviewFirst.json?.usage?.total === 0 && Array.isArray(overviewFirst.json?.solvers),
    overviewFirst.json
  );

  console.log("\nAPI keys");
  const created = await call("/api/admin/keys", { name: "smoke-test" }, { withCookie: true });
  const key = created.json?.key?.key;
  check("create key → csk_ prefix", typeof key === "string" && key.startsWith("csk_"), created.json);
  const list = await call("/api/admin/keys", undefined, { withCookie: true });
  check("list keys hides hashes and full keys", Array.isArray(list.json?.keys) && !JSON.stringify(list.json).includes(key), list.json?.keys);

  console.log("\ncreateTask error paths");
  const unknownKey = await call("/api/createTask", { clientKey: "csk_nope", task: { type: "ImageToTextTask", body: "x" } });
  check("unknown clientKey → 403 ERROR_KEY_DOES_NOT_EXIST", unknownKey.status === 403 && unknownKey.json?.errorCode === "ERROR_KEY_DOES_NOT_EXIST");
  const badType = await call("/api/createTask", { clientKey: key, task: { type: "FunCaptchaTask" } });
  check("unsupported type → ERROR_TASK_NOT_SUPPORTED", badType.json?.errorCode === "ERROR_TASK_NOT_SUPPORTED", badType.json);
  const badParams = await call("/api/createTask", { clientKey: key, task: { type: "TurnstileTask" } });
  check("missing websiteURL → ERROR_BAD_PARAMETERS naming the field", badParams.json?.errorCode === "ERROR_BAD_PARAMETERS" && /websiteURL/.test(badParams.json?.errorDescription), badParams.json);

  console.log("\nPer-key hourly limits + browser defaults");
  const limitedKey = await call("/api/admin/keys", { name: "limited", hourlyLimit: 1 }, { withCookie: true });
  const limitedKeyVal = limitedKey.json?.key?.key;
  check("create key with hourlyLimit: 1", typeof limitedKeyVal === "string" && limitedKeyVal.startsWith("csk_"), limitedKey.json);
  const fx0 = noiseBg();
  const first = await call("/api/createTask", { clientKey: limitedKeyVal, task: { type: "SliderTask", body: Buffer.from(fx0.bg).toString("base64") } });
  check("limited key: first task allowed", first.json?.status === "ready", first.json);
  const second = await call("/api/createTask", { clientKey: limitedKeyVal, task: { type: "SliderTask", body: Buffer.from(fx0.bg).toString("base64") } });
  check("limited key: second task → 429 ERROR_RATE_LIMITED", second.status === 429 && second.json?.errorCode === "ERROR_RATE_LIMITED", second.json);
  const balLimited = await call("/api/getBalance", { clientKey: limitedKeyVal });
  check("getBalance reports the key's own limit", balLimited.json?.hourlyLimit === 1, balLimited.json?.hourlyLimit);
  const proxySaved = await call(
    "/api/admin/settings",
    { group: "browser", values: { proxy: { server: "http://proxy.example:8080", username: "user", password: "proxy-pass-123" }, userAgent: "", navTimeoutMs: 30000, waitMs: 45000 } },
    { withCookie: true, method: "PUT" }
  );
  const bs = proxySaved.json?.settings?.browser;
  check("browser settings saved, password never echoed", bs?.proxy?.server === "http://proxy.example:8080" && bs?.proxy?.hasPassword === true && !JSON.stringify(proxySaved.json).includes("proxy-pass-123"), bs);
  const proxyKept = await call(
    "/api/admin/settings",
    { group: "browser", values: { proxy: { server: "http://proxy.example:8080", username: "user", password: "" }, userAgent: "", navTimeoutMs: 30000, waitMs: 45000 } },
    { withCookie: true, method: "PUT" }
  );
  check("blank proxy password keeps the saved one", proxyKept.json?.settings?.browser?.proxy?.hasPassword === true, proxyKept.json?.settings?.browser);
  await call("/api/admin/settings", { group: "browser", values: { proxy: { server: "", username: "", password: "" }, userAgent: "", navTimeoutMs: 45000, waitMs: 60000 } }, { withCookie: true, method: "PUT" });

  console.log("\nSlider (pure computer vision)");
  const fx = noiseBg();
  const piece = pieceFrom(fx.original, fx.w, fx.gapX, 40, fx.gapW);
  const withPiece = await call("/api/createTask", { clientKey: key, task: { type: "SliderTask", body: Buffer.from(fx.bg).toString("base64"), piece: Buffer.from(piece).toString("base64") } });
  check(
    "with piece → finds the gap at x=180, y=40",
    withPiece.json?.status === "ready" && Math.abs(withPiece.json?.solution?.x - 180) <= 1 && Math.abs(withPiece.json?.solution?.y - 40) <= 1,
    withPiece.json
  );
  const noPiece = await call("/api/createTask", { clientKey: key, task: { type: "SliderTask", body: Buffer.from(fx.bg).toString("base64") } });
  check("without piece → heuristic gap estimate within 8px", noPiece.json?.status === "ready" && Math.abs(noPiece.json?.solution?.x - 180) <= 8, noPiece.json?.solution);

  console.log("\nModel-backed solvers (mock OpenAI-compatible endpoint)");
  const notConfigured = await call("/api/createTask", { clientKey: key, task: { type: "ImageToTextTask", body: Buffer.from(tinyPng()).toString("base64") } });
  check(
    "before configuration → 503 ERROR_NOT_CONFIGURED (unless LLM_* env vars exist)",
    notConfigured.status === 503 || notConfigured.json?.status === "ready",
    notConfigured.json
  );
  const mock = await startMockLlm();
  const saved = await call(
    "/api/admin/settings",
    { group: "llm", values: { baseUrl: mock.url, apiKey: "sk-test-1234", model: "mock-vision" } },
    { withCookie: true, method: "PUT" }
  );
  check("save vision settings (key masked in response)", saved.json?.settings?.llm?.apiKey?.set === true && !JSON.stringify(saved.json).includes("sk-test-1234"), saved.json?.settings?.llm);
  const badImg = await call("/api/createTask", { clientKey: key, task: { type: "ImageToTextTask", body: "bm90IGFuIGltYWdl" } });
  check("non-image base64 → ERROR_BAD_PARAMETERS", badImg.json?.errorCode === "ERROR_BAD_PARAMETERS", badImg.json);
  const ssrf = await call("/api/createTask", { clientKey: key, task: { type: "ImageToTextTask", imageUrl: "http://127.0.0.1/x.png" } });
  check("private-URL image fetch rejected", ssrf.json?.errorCode === "ERROR_BAD_PARAMETERS", ssrf.json);
  const b64 = Buffer.from(tinyPng()).toString("base64");
  const ocr = await call("/api/createTask", { clientKey: key, task: { type: "ImageToTextTask", body: b64 } });
  check("ImageToTextTask → { text: 'K7pQz' } (reasoning model: answer taken from the reasoning tail)", ocr.json?.status === "ready" && ocr.json?.solution?.text === "K7pQz", ocr.json);
  let truncated: string | null = null;
  try {
    await chatText({ provider: { baseUrl: mock.url, apiKey: "sk-test", model: "mock" }, messages: [{ role: "user", content: "hi" }], maxTokens: 50, timeoutMs: 5_000 });
  } catch (e) {
    truncated = (e as { code?: string; message: string }).code === "ERROR_UPSTREAM" ? (e as Error).message : null;
  }
  check("reasoning model that exhausts max_tokens → clear actionable error", Boolean(truncated && /max_tokens/.test(truncated)), truncated);
  const grid = await call("/api/createTask", { clientKey: key, task: { type: "GridSelectTask", body: b64, prompt: "cats" } });
  check("GridSelectTask → { tiles: [0,4,8] }", grid.json?.status === "ready" && JSON.stringify(grid.json?.solution?.tiles) === "[0,4,8]", grid.json);
  const wav = Buffer.alloc(44 + 100);
  wav.write("RIFF", 0, "ascii");
  wav.write("WAVE", 8, "ascii");
  const audio = await call("/api/createTask", { clientKey: key, task: { type: "AudioToTextTask", body: wav.toString("base64"), numeric: true } });
  check("AudioToTextTask (STT inherits vision endpoint) → { text: '482913' }", audio.json?.status === "ready" && audio.json?.solution?.text === "482913", audio.json);
  check("mock endpoint received chat + transcription calls", (mock.calls["/v1/chat/completions"] ?? 0) >= 2 && (mock.calls["/v1/audio/transcriptions"] ?? 0) >= 1, mock.calls);

  console.log("\ngetTaskResult / getBalance / limits");
  const result = await call("/api/getTaskResult", { clientKey: key, taskId: withPiece.json?.taskId });
  check("getTaskResult returns the stored solution", result.json?.status === "ready" && result.json?.solution?.x === 180, result.json?.solution);
  const foreign = await call("/api/getTaskResult", { clientKey: key, taskId: "00000000-0000-4000-8000-000000000000" });
  check("unknown taskId → 404 ERROR_TASKID_INVALID", foreign.status === 404 && foreign.json?.errorCode === "ERROR_TASKID_INVALID");
  const balance = await call("/api/getBalance", { clientKey: key });
  check("getBalance → usage with byType breakdown", balance.json?.tasksTotal >= 5 && balance.json?.byType?.SliderTask?.total >= 2, balance.json);
  await call("/api/admin/settings", { group: "solve", values: { tasksPerHour: 1 } }, { withCookie: true, method: "PUT" });
  const limited = await call("/api/createTask", { clientKey: key, task: { type: "SliderTask", body: Buffer.from(fx.bg).toString("base64") } });
  check("hourly limit → 429 ERROR_RATE_LIMITED", limited.status === 429 && limited.json?.errorCode === "ERROR_RATE_LIMITED", limited.json);
  await call("/api/admin/settings", { group: "solve", values: { tasksPerHour: 120 } }, { withCookie: true, method: "PUT" });
  const tasks = await call("/api/admin/tasks?limit=200", undefined, { withCookie: true });
  check("admin task log redacts base64 payloads", Array.isArray(tasks.json?.tasks) && !JSON.stringify(tasks.json).includes(Buffer.from(fx.bg).toString("base64").slice(0, 40)));
  const e2b = await call("/api/admin/e2b-test", {}, { withCookie: true });
  check("e2b test without a key → clear NOT_CONFIGURED / failure", e2b.status === 502 || /not configured/i.test(e2b.json?.errorDescription ?? e2b.json?.result?.detail ?? ""), e2b.json);

  // Cleanup: restore settings so the DB is not left pointing at a dead mock endpoint.
  await call("/api/admin/settings", { group: "llm", values: { baseUrl: "", apiKey: "", model: "" } }, { withCookie: true, method: "PUT" });
  mock.close();
  await call("/api/admin/logout", {}, { withCookie: true });

  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.error("Smoke test crashed:", e);
  process.exit(1);
});
