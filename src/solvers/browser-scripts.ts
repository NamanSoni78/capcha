/**
 * Playwright scripts executed inside the E2B sandbox. Each script reads its
 * config from /tmp/job/config.json and prints exactly one line beginning with
 * `__RESULT__` followed by a JSON object (the protocol parsed by lib/e2b.ts).
 *
 * These run a *real, unmodified* Chromium. Nothing here spoofs fingerprints or
 * hides automation — the goal is to exercise the legitimate widget flow.
 */

const PRELUDE = `const fs = require('fs');
// The Playwright Docker image installs browsers into /ms-playwright and points the
// PLAYWRIGHT_BROWSERS_PATH env at it. E2B template builds do not carry base-image ENVs
// over, so set it here when the directory exists — otherwise launch() looks in
// ~/.cache/ms-playwright and finds nothing. Set BEFORE requiring playwright so any
// import-time registry capture also sees it.
if (!process.env.PLAYWRIGHT_BROWSERS_PATH && fs.existsSync('/ms-playwright')) {
  process.env.PLAYWRIGHT_BROWSERS_PATH = '/ms-playwright';
}
const { chromium } = require('playwright');
const cfg = JSON.parse(fs.readFileSync('/tmp/job/config.json', 'utf8'));
function out(o) { process.stdout.write('__RESULT__' + JSON.stringify(o) + '\\n'); }
async function clickChallengeCheckbox(page) {
  for (const frame of page.frames()) {
    const u = frame.url();
    if (!u.includes('challenges.cloudflare.com') && !u.includes('recaptcha')) continue;
    try {
      const cb = frame.locator('input[type="checkbox"]');
      if ((await cb.count()) > 0 && (await cb.first().isVisible())) { await cb.first().click({ timeout: 2000 }); return true; }
      const label = frame.locator('.cb-lb, label, .ctp-checkbox-label, .mark, .cb-i, .ctp-checkbox-container');
      if ((await label.count()) > 0 && (await label.first().isVisible())) { await label.first().click({ timeout: 2000 }); return true; }
    } catch (e) {}
  }
  return false;
}
async function launch() {
  // The E2B microVM is the isolation boundary, so Chromium's own sandbox layer is disabled
  // (it cannot use user namespaces inside many VM/container setups).
  // When a virtual display is available (template built with xvfb), run the real browser
  // headed: a genuine full Chromium instead of the easily-detected headless shell.
  const headed = !!process.env.DISPLAY;
  let browser;
  try {
    browser = await chromium.launch({ headless: !headed, chromiumSandbox: false, proxy: cfg.proxy || undefined });
  } catch (e) {
    const listing = fs.existsSync('/ms-playwright')
      ? ' /ms-playwright contains: ' + fs.readdirSync('/ms-playwright').join(', ')
      : ' /ms-playwright is missing — the sandbox template was built without the Playwright image.';
    throw new Error(String(e && e.message || e) + listing);
  }
  const context = await browser.newContext({
    locale: 'en-US',
    timezoneId: 'UTC',
    viewport: { width: 1280, height: 800 },
    userAgent: cfg.userAgent || undefined,
  });
  const page = await context.newPage();
  const ua = await page.evaluate(() => navigator.userAgent);
  return { browser, context, page, ua };
}`;

const wrap = (body: string) => `${PRELUDE}\n(async () => {\n${body}\n})().catch((e) => out({ ok: false, error: 'SCRIPT_CRASH', message: String(e && e.message || e) }));\n`;

/** Standalone Turnstile widget → cf-turnstile-response token. */
export const TURNSTILE_SCRIPT = wrap(`  const { browser, page, ua } = await launch();
  const navTimeoutMs = cfg.navTimeoutMs || 45000;
  try {
    await page.goto(cfg.url, { waitUntil: 'domcontentloaded', timeout: navTimeoutMs });
    const sitekeyFound = cfg.sitekey ? (await page.locator('[data-sitekey="' + cfg.sitekey + '"]').count()) > 0 : null;
    const deadline = Date.now() + (cfg.waitMs || 60000);
    let clicks = 0;
    while (Date.now() < deadline) {
      const token = await page.evaluate(() => {
        const els = document.querySelectorAll('[name="cf-turnstile-response"]');
        for (const el of els) if (el && el.value) return el.value;
        try {
          if (window.turnstile && typeof window.turnstile.getResponse === 'function') {
            const r = window.turnstile.getResponse();
            if (r) return r;
          }
        } catch (e) {}
        return null;
      });
      if (token && token.length > 20) {
        out({ ok: true, token: token, userAgent: ua, clicks: clicks, sitekeyFound: sitekeyFound, pageUrl: page.url(), browserMode: process.env.DISPLAY ? 'headed' : 'headless' });
        await browser.close();
        return;
      }
      if (await clickChallengeCheckbox(page)) clicks += 1;
      await page.waitForTimeout(1000);
    }
    const sawChallengeFrame = page.frames().some(function (f) { return f.url().indexOf('challenges.cloudflare.com') >= 0; });
    const title = await page.title().catch(function () { return '?'; });
    let debugScreenshot = null;
    if (cfg.debug) {
      try { debugScreenshot = 'data:image/png;base64,' + (await page.screenshot({ type: 'png' })).toString('base64'); } catch (e) {}
    }
    out({
      ok: false,
      error: 'NO_TOKEN',
      message: 'No token before the deadline. clicks=' + clicks +
        ', sitekeyFound=' + sitekeyFound +
        ', challengeFrame=' + sawChallengeFrame +
        ', browserMode=' + (process.env.DISPLAY ? 'headed' : 'headless') +
        ', title=' + title +
        ', url=' + page.url() +
        '. The widget served an interactive challenge or scored this sandbox too low —' +
        ' retry, or pass your own proxy.',
      clicks: clicks,
      sitekeyFound: sitekeyFound,
      sawChallengeFrame: sawChallengeFrame,
      debugScreenshot: debugScreenshot,
    });
  } catch (e) {
    out({ ok: false, error: 'NAV_ERROR', message: String(e && e.message || e) });
  } finally {
    await browser.close().catch(() => {});
  }`);

/** Full-page Cloudflare challenge ("Just a moment...") → cookies incl. cf_clearance. */
export const CLOUDFLARE_SCRIPT = wrap(`  const { browser, context, page, ua } = await launch();
  const navTimeoutMs = cfg.navTimeoutMs || 45000;
  try {
    await page.goto(cfg.url, { waitUntil: 'domcontentloaded', timeout: navTimeoutMs });
    const deadline = Date.now() + (cfg.waitMs || 60000);
    let clicks = 0;
    let sawChallenge = false;
    while (Date.now() < deadline) {
      const cookies = await context.cookies();
      const clearance = cookies.find((c) => c.name === 'cf_clearance');
      const title = await page.title().catch(() => '');
      if (/just a moment|attention required|checking/i.test(title)) sawChallenge = true;
      if (clearance) {
        out({
          ok: true,
          cfClearance: clearance.value,
          cookies: cookies.map((c) => ({ name: c.name, value: c.value, domain: c.domain, path: c.path, expires: c.expires, httpOnly: c.httpOnly, secure: c.secure, sameSite: c.sameSite })),
          userAgent: ua,
          title: title,
          url: page.url(),
          clicks: clicks,
          sawChallenge: sawChallenge,
        });
        await browser.close();
        return;
      }
      if (await clickChallengeCheckbox(page)) clicks += 1;
      await page.waitForTimeout(1500);
    }
    out({ ok: false, error: 'NO_CLEARANCE', message: 'No cf_clearance cookie was issued before the deadline. The challenge may need a different browser or a cleaner IP (pass your own proxy), or the page may simply not be protected.', clicks: clicks, sawChallenge: sawChallenge, title: await page.title().catch(() => '') });
  } catch (e) {
    out({ ok: false, error: 'NAV_ERROR', message: String(e && e.message || e) });
  } finally {
    await browser.close().catch(() => {});
  }`);

/** reCAPTCHA v2 checkbox path → g-recaptcha-response. Image challenges are reported, not solved. */
export const RECAPTCHA_V2_SCRIPT = wrap(`  const { browser, page, ua } = await launch();
  const navTimeoutMs = cfg.navTimeoutMs || 45000;
  try {
    await page.goto(cfg.url, { waitUntil: 'domcontentloaded', timeout: navTimeoutMs });
    const deadline = Date.now() + (cfg.waitMs || 45000);
    let clicks = 0;
    while (Date.now() < deadline) {
      const token = await page.evaluate(() => {
        const el = document.querySelector('#g-recaptcha-response, textarea[name="g-recaptcha-response"]');
        return el && el.value && el.value.length > 20 ? el.value : null;
      });
      if (token) {
        out({ ok: true, gRecaptchaResponse: token, userAgent: ua, clicks: clicks, pageUrl: page.url() });
        await browser.close();
        return;
      }
      let challengeSeen = false;
      for (const frame of page.frames()) {
        if (!frame.url().includes('/bframe')) continue;
        try {
          if ((await frame.locator('.rc-imageselect, .rc-doscaptcha-body').count()) > 0) challengeSeen = true;
        } catch (e) {}
      }
      if (challengeSeen) {
        out({ ok: false, error: 'CHALLENGE_REQUIRED', message: 'reCAPTCHA showed an image challenge after the checkbox click (its risk engine flagged the sandbox session). This build handles the checkbox path only.', clicks: clicks });
        await browser.close();
        return;
      }
      if (await clickChallengeCheckbox(page)) clicks += 1;
      await page.waitForTimeout(1000);
    }
    out({ ok: false, error: 'NO_TOKEN', message: 'No g-recaptcha-response token appeared before the deadline. Check that the page really embeds reCAPTCHA v2 with this sitekey.', clicks: clicks });
  } catch (e) {
    out({ ok: false, error: 'NAV_ERROR', message: String(e && e.message || e) });
  } finally {
    await browser.close().catch(() => {});
  }`);
