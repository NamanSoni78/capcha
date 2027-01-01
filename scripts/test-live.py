#!/usr/bin/env python3
"""
Live end-to-end test for a deployed captcha service.

Usage:
    BASE_URL=https://capcha.namansoni.in CLIENT_KEY=csk_… python3 scripts/test-live.py
    TURNSTILE_PAGE=https://…/ optional — page with a Turnstile widget for the closed-loop test

Generates its own test images (slider gap, distorted text, 3x3 grid), runs the model-backed
tasks, and — if TURNSTILE_PAGE is set — solves the real widget and submits the token back to
the page for server-side verification.
"""
import base64, io, os, random, re, sys, time
import requests

BASE = os.environ.get("BASE_URL", "https://capcha.namansoni.in").rstrip("/") + "/api"
KEY = os.environ.get("CLIENT_KEY", "")
TURNSTILE_PAGE = os.environ.get("TURNSTILE_PAGE", "https://for-turnstile-testing.07mrbeastofficial.workers.dev/")
SPEECH_SAMPLE = os.environ.get("SPEECH_SAMPLE", "https://raw.githubusercontent.com/ggerganov/whisper.cpp/master/samples/jfk.wav")

assert KEY, "set CLIENT_KEY=csk_… "
P = F = 0
def check(name, cond, detail=""):
    global P, F
    if cond: P += 1; print("  PASS", name)
    else: F += 1; print("  FAIL", name, "->", str(detail)[:400])
    return cond

def api(path, payload, timeout=300):
    r = requests.post(BASE + path, json=payload, timeout=timeout)
    try: return r.status_code, r.json()
    except Exception: return r.status_code, {"_raw": r.text[:200]}

def solve(task, timeout=300):
    code, d = api("/createTask", {"clientKey": KEY, "task": task}, timeout)
    if d.get("errorId"): return d
    while d.get("status") in ("pending", "processing"):
        time.sleep(3)
        code, d = api("/getTaskResult", {"clientKey": KEY, "taskId": d.get("taskId")}, timeout=120)
    return d

# ── image generators (PIL) ─────────────────────────────────────────────────────
from PIL import Image, ImageDraw, ImageFont

def png(img):
    buf = io.BytesIO(); img.save(buf, "PNG"); return base64.b64encode(buf.getvalue()).decode()

def slider_images():
    W, H, GX, GW, GY = 300, 150, 180, 50, 40
    rng = random.Random(42)
    noise = [[60 + rng.randrange(160) for _ in range(W)] for _ in range(H)]
    bg = Image.new("L", (W, H)); bg.putdata([20 if (GX <= x < GX+GW and GY <= y < GY+GW) else noise[y][x]
                                             for y in range(H) for x in range(W)])
    piece = Image.new("L", (GW, GW)); piece.putdata([noise[GY+y][GX+x] for y in range(GW) for x in range(GW)])
    return png(bg), png(piece), GX, GY

def captcha_text_image(word="K7PQZ"):
    # deliberately easy: big letters, slight rotation, one light strike line —
    # a real captcha is harder; this checks the pipeline reads text at all.
    img = Image.new("RGB", (320, 110), (250, 250, 248))
    rng = random.Random(7)
    x = 22
    for ch in word:
        f = ImageFont.load_default(size=64)
        tile = Image.new("RGBA", (80, 110), (0, 0, 0, 0))
        d = ImageDraw.Draw(tile)
        d.text((8, 16), ch, font=f, fill=(25 + rng.randrange(50), 20, 90 + rng.randrange(70)))
        tile = tile.rotate(rng.uniform(-14, 14), expand=True, resample=Image.BICUBIC)
        img.paste(tile, (x, rng.randrange(2, 14)), tile)
        x += 58
    d = ImageDraw.Draw(img)
    d.line([(0, 84), (320, 66)], fill=(170, 165, 175), width=2)
    for _ in range(60):
        d.point((rng.randrange(320), rng.randrange(110)), fill=(120, 120, 130))
    return png(img), word

def grid_image():
    # 3x3 grid, solid red squares in tiles 2, 4, 6 (row-major)
    cell, red = 120, {2, 4, 6}
    img = Image.new("RGB", (cell * 3, cell * 3), (250, 250, 250))
    d = ImageDraw.Draw(img)
    for i in range(9):
        r, c = divmod(i, 3)
        box = (c * cell + 6, r * cell + 6, (c + 1) * cell - 6, (r + 1) * cell - 6)
        if i in red: d.rectangle(box, fill=(210, 30, 30))
        else: d.rectangle(box, fill=(252, 252, 252), outline=(200, 200, 200))
    return png(img), sorted(red)

# ── the suite ──────────────────────────────────────────────────────────────────
print("base url:", BASE)
print("public surface")
r = requests.get(BASE.replace("/api", ""), timeout=30)
vis = re.sub(r"<head>[\s\S]*?</head>|<script[\s\S]*?</script>|<[^>]+>", "", r.text).strip()
check("landing page 200 & renders nothing", r.status_code == 200 and vis == "", r.status_code)
r = requests.get(BASE.replace("/api", "") + "/admin", timeout=30)
check("admin login page up", r.status_code == 200 and "Sign in" in r.text, r.status_code)

print("\nauth + error paths")
check("getBalance with real key", api("/getBalance", {"clientKey": KEY})[1].get("errorId") == 0)
code, d = api("/createTask", {"clientKey": "csk_nope", "task": {"type": "ImageToTextTask", "body": "AAAA"}})
check("unknown key -> 403", code == 403 and d.get("errorCode") == "ERROR_KEY_DOES_NOT_EXIST", d)
code, d = api("/createTask", {"clientKey": KEY, "task": {"type": "FunCaptchaTask"}})
check("unsupported type", d.get("errorCode") == "ERROR_TASK_NOT_SUPPORTED", d)
code, d = api("/createTask", {"clientKey": KEY, "task": {"type": "TurnstileTask"}})
check("missing websiteURL named in error", d.get("errorCode") == "ERROR_BAD_PARAMETERS" and "websiteURL" in d.get("errorDescription", ""), d)
code, d = api("/getTaskResult", {"clientKey": KEY, "taskId": "00000000-0000-4000-8000-000000000000"})
check("unknown taskId -> 404", code == 404 and d.get("errorCode") == "ERROR_TASKID_INVALID", (code, d))

print("\nslider (pure computer vision)")
bg, piece, gx, gy = slider_images()
d = solve({"type": "SliderTask", "body": bg, "piece": piece})
s = d.get("solution") or {}
check("with piece -> exact gap (x=%d, y=%d)" % (gx, gy), d.get("status") == "ready" and abs(s.get("x", -9) - gx) <= 2 and abs(s.get("y", -9) - gy) <= 2, d)
d = solve({"type": "SliderTask", "body": bg})
s = d.get("solution") or {}
check("without piece -> gap within 8px", d.get("status") == "ready" and abs(s.get("x", -99) - gx) <= 8, d)

print("\nvision model (image -> text)")
img, word = captcha_text_image()
d = solve({"type": "ImageToTextTask", "body": img, "caseSensitive": False, "minLength": 5, "maxLength": 5, "numeric": False})
if d.get("status") == "ready":
    got = (d["solution"].get("text") or "").lower()
    check("reads generated captcha '%s'" % word, got == word.lower(), got or d)
else:
    check("vision model configured? (%s)" % d.get("errorCode"), False, d)

print("\nvision model (grid selection)")
gimg, red = grid_image()
d = solve({"type": "GridSelectTask", "body": gimg, "prompt": "tiles that are solid red", "rows": 3, "cols": 3})
if d.get("status") == "ready":
    got = d["solution"].get("tiles") or []
    check("finds the red tiles %s" % red, got == red, got)
else:
    check("vision model configured? (%s)" % d.get("errorCode"), False, d)

print("\nspeech model (audio url)")
d = solve({"type": "AudioToTextTask", "audioUrl": SPEECH_SAMPLE, "language": "en"})
if d.get("status") == "ready":
    txt = (d.get("solution") or {}).get("text") or ""
    check("transcribes the sample (expects 'fellow Americans'; audio answers are space-collapsed by design)", "fellowamericans" in txt.replace(" ", "").lower(), txt[:120])
    print("        transcript:", txt[:100])
else:
    print("  NOTE audio task did not solve:", d.get("errorCode"), "-", str(d.get("errorDescription"))[:120])

if os.environ.get("SKIP_TURNSTILE"):
    print("\nTurnstile — skipped (SKIP_TURNSTILE is set)")
else:
    print("\nTurnstile — real widget on", TURNSTILE_PAGE)
    d = solve({"type": "TurnstileTask", "websiteURL": TURNSTILE_PAGE, "sitekey": "0x4AAAAAAHLKPt1p8jkaml1f", "debug": True})
    sol = d.get("solution") or {}
    token = sol.get("token")
    if d.get("status") == "ready" and token:
        print("  token obtained (len %d, clicks=%s, sitekeyFound=%s)" % (len(token), sol.get("clicks"), sol.get("sitekeyFound")))
        print("  userAgent:", (sol.get("userAgent") or "")[:90])
        # closed loop: submit the token to the page exactly like the widget's own form does
        r = requests.post(TURNSTILE_PAGE, data={"cf-turnstile-response": token},
                          headers={"User-Agent": sol.get("userAgent") or "Mozilla/5.0"}, timeout=60)
        verified = "success-icon" in r.text and "cf-turnstile" not in r.text.split("success-icon")[0]
        rejected = "error-msg" in r.text
        check("token ACCEPTED by the page (server-side siteverify)", verified and not rejected,
              (r.status_code, "rejected by siteverify" if rejected else r.text[:200]))
    else:
        m = re.search(r"\[debug screenshot\] (data:image/png;base64,[A-Za-z0-9+/=]+)", str(d.get("errorDescription")))
        if m:
            import base64 as _b64
            shot = "/tmp/turnstile-debug.png"
            open(shot, "wb").write(_b64.b64decode(m.group(1).split(",", 1)[1]))
            print("  debug screenshot saved:", shot)
        check("turnstile solve", False, str(d.get("errorDescription"))[:220])

print("\ngetBalance after the run")
code, d = api("/getBalance", {"clientKey": KEY})
if d.get("errorId") == 0:
    print("  key:", d.get("keyName"), "| tasks:", d.get("tasksTotal"), "| limit:", d.get("hourlyLimit"), "| by type:", d.get("byType"))
    check("usage recorded", d.get("tasksTotal", 0) >= 2)
else:
    check("getBalance", False, d)

print("\n" + "=" * 52)
print("LIVE TEST RESULT: %d passed, %d failed" % (P, F))
print("=" * 52)
sys.exit(1 if F else 0)
