// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Browser probe (TEMP HAND-OFF KIT — run by temp/driver.mjs on an
 * unrestricted Windows machine; see ../README.md).
 *
 * Drives the local OpenFront dev server (Vite client :9000) with
 * Playwright/Chromium and records EVERYTHING needed to validate the
 * userscript + shadow-engine path (TODO items 6-7):
 *   - page loads, console/page errors, failed requests,
 *   - button inventory at each phase (so selectors in
 *     src/browser/page.ts can be corrected from evidence),
 *   - userscript injection: #ofml-panel presence, params load from
 *     localStorage ("ofml-params") -> window.__OFML_PARAMS__,
 *   - single-player flow: modal -> bot_autoplay toggle -> Start ->
 *     game canvas, with a screenshot at every phase,
 *   - window-global scan for game/engine hooks a shadow engine
 *     could sync against.
 *
 * Every step is isolated: a failed click/screenshot is recorded and
 * the probe continues. Output JSON goes to --out; screenshots to
 * --shots. Exit 0 unless the browser itself cannot launch.
 *
 * Usage:
 *   node browser/probe.mjs --baseUrl http://localhost:9000
 *     --out results/browser/probe.json --shots results/browser
 *     --userscript ../../src/browser/userscript/openfront-ml.user.js
 *     [--params ../../config/bot-params.autoplay.json]
 *     [--sampleSeconds 60]
 */
import fs from "node:fs";
import path from "node:path";

const arg = (name, def = "") => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : def;
};
const BASE = arg("baseUrl", "http://localhost:9000").replace(/\/$/, "");
const OUT = arg("out", "results/browser/probe.json");
const SHOTS = arg("shots", "results/browser");
const USERSCRIPT = arg("userscript", "");
const PARAMS = arg("params", "");
const SAMPLE_MS = Math.max(0, Number(arg("sampleSeconds", "60")) || 60) * 1000;

fs.mkdirSync(path.dirname(path.resolve(OUT)), { recursive: true });
fs.mkdirSync(SHOTS, { recursive: true });

const report = {
  startedAt: new Date().toISOString(),
  baseUrl: BASE,
  steps: [],
  console: [],
  pageErrors: [],
  failedRequests: [],
};
const step = (name, ok, detail = "") => {
  report.steps.push({ name, ok: !!ok, detail: String(detail).slice(0, 2000), at: new Date().toISOString() });
  console.log(`[probe] ${ok ? "ok " : "FAIL"} ${name}${detail ? ` — ${String(detail).slice(0, 200)}` : ""}`);
};
const shot = async (page, name) => {
  const file = path.join(SHOTS, `${name}.png`);
  try { await page.screenshot({ path: file }); return path.relative(process.cwd(), file); }
  catch (e) { return `screenshot failed: ${e.message}`; }
};
async function dumpButtons(page, label) {
  try {
    const buttons = await page.evaluate(() => {
      const els = [...document.querySelectorAll('button, a, [role="button"], input[type="checkbox"], input[type="range"]')];
      return els.slice(0, 120).map((el) => ({
        tag: el.tagName.toLowerCase(),
        text: (el.innerText || el.value || el.getAttribute("aria-label") || "").trim().slice(0, 80),
        testid: el.getAttribute("data-testid") || "",
        labelKey: el.getAttribute("data-label-key") || "",
        id: el.id || "",
        visible: !!(el.offsetWidth || el.offsetHeight),
      }));
    });
    report.steps.push({ name: `buttons:${label}`, ok: true, detail: "", at: new Date().toISOString(), buttons });
    return buttons;
  } catch (e) {
    step(`buttons:${label}`, false, e.message);
    return [];
  }
}
const clickText = async (page, re, label) => {
  const btns = await page.$$("button, a, [role='button']");
  for (const b of btns) {
    try {
      const text = ((await b.innerText()) || "").trim();
      if (re.test(text)) { await b.click(); step(label, true, `clicked "${text.slice(0, 60)}"`); return true; }
    } catch { /* try next */ }
  }
  step(label, false, `no element matching ${re}`);
  return false;
};

let browser;
try {
  const { chromium } = await import("playwright");
  browser = await chromium.launch({ headless: true });
} catch (e) {
  step("launch chromium", false, `${e.message} — run: npx playwright install chromium (in temp/)`);
  fs.writeFileSync(OUT, JSON.stringify(report, null, 2) + "\n");
  process.exit(2);
}

try {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  page.on("console", (m) => { if (report.console.length < 300) report.console.push({ type: m.type(), text: m.text().slice(0, 500) }); });
  page.on("pageerror", (e) => { if (report.pageErrors.length < 100) report.pageErrors.push(String(e).slice(0, 1000)); });
  page.on("requestfailed", (r) => { if (report.failedRequests.length < 100) report.failedRequests.push({ url: r.url().slice(0, 300), error: r.failure()?.errorText || "" }); });
  page.on("response", (r) => { if (r.status() >= 400 && report.failedRequests.length < 100) report.failedRequests.push({ url: r.url().slice(0, 300), status: r.status() }); });

  // 1) Home page.
  try {
    await page.goto(BASE, { waitUntil: "domcontentloaded", timeout: 90_000 });
    await page.waitForTimeout(4000);
    step("goto home", true, page.url());
  } catch (e) { step("goto home", false, e.message); }
  report.shots = { home: await shot(page, "01-home") };
  await dumpButtons(page, "home");

  // 2) Userscript injection + params load (localStorage "ofml-params").
  if (USERSCRIPT && fs.existsSync(USERSCRIPT)) {
    try {
      const paramsJson = PARAMS && fs.existsSync(PARAMS) ? fs.readFileSync(PARAMS, "utf8") : '{"trigger":0.5}';
      await page.evaluate((raw) => { try { localStorage.setItem("ofml-params", raw); } catch { /* noop */ } }, paramsJson);
      await page.addScriptTag({ path: path.resolve(USERSCRIPT) });
      await page.waitForTimeout(2500);
      const probe = await page.evaluate(() => ({
        panel: !!document.getElementById("ofml-panel"),
        paramsType: typeof window.__OFML_PARAMS__,
        paramsKeys: window.__OFML_PARAMS__ && typeof window.__OFML_PARAMS__ === "object" ? Object.keys(window.__OFML_PARAMS__).slice(0, 20) : [],
        summaryText: document.getElementById("ofml-params-summary")?.textContent || "",
      }));
      step("userscript panel + params", probe.panel && probe.paramsType === "object", JSON.stringify(probe).slice(0, 400));
      report.userscript = probe;
    } catch (e) { step("userscript injection", false, e.message); }
  } else {
    step("userscript injection", false, USERSCRIPT ? `not found: ${USERSCRIPT}` : "no --userscript given");
  }
  report.shots.userscript = await shot(page, "02-userscript");

  // 3) Single-player modal. Probe v1 evidence: home has an exact-text
  //    "SOLO" button (big green, above CREATE LOBBY); there is no
  //    "Single Player" label, and top-nav PLAY opens the lobby browser.
  try {
    const solo = page.locator('button:text-is("SOLO")');
    if (await solo.count()) {
      await solo.first().click();
      step("open single-player (SOLO)", true, "button:text-is(SOLO)");
    } else {
      await clickText(page, /^solo$/i, "open single-player (SOLO text)");
    }
  } catch (e) { step("open single-player (SOLO)", false, e.message); }
  await page.waitForTimeout(2500);
  report.shots.modal = await shot(page, "03-singleplayer-modal");
  await dumpButtons(page, "singleplayer-modal");

  // 4) bot_autoplay toggle ([data-label-key="game_settings.bot_autoplay"]).
  try {
    const loc = page.locator('[data-label-key="game_settings.bot_autoplay"]');
    if (await loc.count()) { await loc.first().click(); step("enable bot_autoplay toggle", true, "label-key selector"); }
    else { await clickText(page, /autoplay|bot/i, "enable bot_autoplay toggle (text fallback)"); }
  } catch (e) { step("enable bot_autoplay toggle", false, e.message); }
  await page.waitForTimeout(1000);
  report.shots.toggle = await shot(page, "04-after-toggle");

  // 5) Start the game; wait for canvas (page.ts waitForGame equivalent).
  //    Modal button label unknown until dumped above — try Start/Play/
  //    Begin visible in the modal area first, then anywhere.
  await clickText(page, /^(start( game)?|play|begin)\b/i, "click start/play");
  try {
    await page.waitForSelector("canvas", { timeout: 45_000 });
    step("game canvas present", true, "");
  } catch (e) { step("game canvas present", false, e.message); }
  report.shots.game = await shot(page, "05-game-start");
  await dumpButtons(page, "game");

  // 6) Sample the running game + scan window globals for shadow sync hooks.
  try {
    const globals = await page.evaluate(() => {
      const keys = Object.keys(window);
      return {
        interesting: keys.filter((k) => /game|engine|runner|bot|ofml|client|socket/i.test(k)).slice(0, 100),
        totalWindowKeys: keys.length,
        canvasCount: document.querySelectorAll("canvas").length,
        title: document.title,
      };
    });
    step("window globals scan", true, JSON.stringify(globals).slice(0, 600));
    report.globals = globals;
  } catch (e) { step("window globals scan", false, e.message); }

  const samples = [];
  const deadline = Date.now() + SAMPLE_MS;
  let i = 0;
  while (Date.now() < deadline) {
    i++;
    const snap = await page.evaluate(() => ({
      canvases: document.querySelectorAll("canvas").length,
      bodyText: (document.body?.innerText || "").replace(/\s+/g, " ").slice(0, 300),
    })).catch((e) => ({ error: String(e).slice(0, 200) }));
    samples.push({ at: new Date().toISOString(), ...snap });
    report.shots[`sample${i}`] = await shot(page, `06-sample-${i}`);
    await page.waitForTimeout(10_000);
  }
  report.samples = samples;
  step("game sampling", true, `${samples.length} samples`);
} catch (e) {
  step("probe fatal", false, e.message);
} finally {
  try { await browser.close(); } catch { /* noop */ }
}

report.finishedAt = new Date().toISOString();
fs.writeFileSync(OUT, JSON.stringify(report, null, 2) + "\n");
console.log(`[probe] wrote ${OUT} — ${report.steps.filter((s) => s.ok).length}/${report.steps.length} steps ok`);
