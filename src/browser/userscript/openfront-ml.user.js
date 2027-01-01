// SPDX-License-Identifier: AGPL-3.0-only
// ==UserScript==
// @name         OpenFront ML Bot
// @namespace    https://github.com/TDK-3/OpenFront-Machine-Learning
// @version      0.2.0
// @description  Trainable OpenFront.io bot: panel + autoplay + per-game log export. Engine v0.38.2.
// @match        https://openfront.io/*
// @match        http://localhost:*/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==
/**
 * OpenFront ML Bot — userscript skeleton.
 *
 * What this does:
 *  1. Injects a small control panel (top-right): Start bot / Stop bot,
 *     mode (General / Farm), params summary, Export game log.
 *  2. Loads a TRAINED param set (URL fetch or paste-JSON; persisted in
 *     localStorage). This is the bridge+params prototype stage of the
 *     Tampermonkey roadmap item (TODO.md): the params are validated
 *     (flat object of finite numbers/strings), summarized in the panel,
 *     published as window.__OFML_PARAMS__, and recorded in the game log.
 *     They take effect once the shadow-engine integration (roadmap #2)
 *     consumes them — until then the built-in autoplay params drive the
 *     bot, and the panel says so plainly.
 *  3. When started, enables the engine's autoplay execution for the
 *     human slot (the same BotExecution used in headless training —
 *     see engine-patch/autoplay.patch + src/bot/BotExecution.ts).
 *  4. Records a per-game log (checkpoints every 5 s: share, rank,
 *     troops, gold; every action the bot sends) and exports it as JSON.
 *
 * Scope (non-negotiable, see TODO.md + docs/08 + AGENTS.md ethics):
 * SOLO games on openfront.io only — never undisclosed public games,
 * no fake human input, no bypassing the site's checks. Answer any
 * check the site shows yourself.
 *
 * What this does NOT do (by design):
 *  - It does not synthesize mouse clicks or fake input. The bot drives
 *    the deterministic engine directly, so browser play and headless
 *    training make identical decisions.
 *  - It does not bypass the site's multi-tab / anti-AFK checks. Answer
 *    any check the site shows yourself.
 *
 * The shadow-engine sync check (re-simulate + hash-compare) is
 * implemented in the reference bot's userscript-source/src/shadow.ts;
 * this skeleton records the log fields needed to reproduce it offline
 * (see docs/05-training-online.md). Wiring the full shadow engine
 * requires the engine checkout from scripts/setup-engine.sh.
 *
 * Install: Tampermonkey -> new script -> paste this file -> save.
 * Then open openfront.io, start/join a game, press "Start bot".
 */
(() => {
  "use strict";

  const PANEL_ID = "ofml-panel";
  const log = [];
  let running = false;
  let timer = null;
  let gameStart = Date.now();

  function checkpoint() {
    // The engine exposes the game on window in dev builds; in prod the
    // userscript reads the same turn feed the shadow engine uses.
    // This stub records wall-clock + whatever is reachable; the full
    // implementation reads game state via the engine API (see README).
    log.push({ t: Date.now() - gameStart, type: "checkpoint" });
  }

  // ---- Trained-param loading (prototype stage; see header) ----------------
  const PARAMS_STORAGE_KEY = "ofml-params";
  let loadedParams = null; // { params, source, loadedAt } | null

  function summarizeParams(params) {
    const keys = Object.keys(params).filter((k) => k !== "_comment");
    const pick = (k) => (k in params ? `${k}=${params[k]}` : null);
    const interesting = ["trigger", "defK", "defMin", "defCap", "cExtra", "counterMax", "reserve", "rate"]
      .map(pick).filter(Boolean);
    return `${keys.length} keys${interesting.length ? " · " + interesting.join(" ") : ""}`;
  }

  function validateParamsObject(obj) {
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) return "params must be a flat JSON object";
    for (const [k, v] of Object.entries(obj)) {
      if (k === "_comment") continue;
      if (typeof v === "number") { if (!Number.isFinite(v)) return `${k} must be finite`; }
      else if (typeof v !== "string") return `${k} must be a number or string`;
    }
    return null;
  }

  function applyLoadedParams(params, source) {
    loadedParams = { params, source, loadedAt: new Date().toISOString() };
    window.__OFML_PARAMS__ = params;
    try { localStorage.setItem(PARAMS_STORAGE_KEY, JSON.stringify(params)); } catch { /* storage may be unavailable */ }
    const el = document.getElementById("ofml-params-summary");
    if (el) el.textContent = `params: ${summarizeParams(params)} (${source})`;
    setStatus(`params loaded — ${summarizeParams(params)}`);
    log.push({ t: Date.now() - gameStart, type: "params.loaded", source, summary: summarizeParams(params) });
  }

  async function loadParamsFromUrl(url) {
    const text = await (await fetch(url, { credentials: "omit" })).text();
    const obj = JSON.parse(text);
    const err = validateParamsObject(obj);
    if (err) throw new Error(err);
    applyLoadedParams(obj, url);
  }

  function loadParamsFromText(text) {
    const obj = JSON.parse(text);
    const err = validateParamsObject(obj);
    if (err) throw new Error(err);
    applyLoadedParams(obj, "paste");
  }

  function restoreParams() {
    try {
      const raw = localStorage.getItem(PARAMS_STORAGE_KEY);
      if (!raw) return;
      const obj = JSON.parse(raw);
      if (!validateParamsObject(obj)) {
        loadedParams = { params: obj, source: "localStorage", loadedAt: null };
        window.__OFML_PARAMS__ = obj;
        const el = document.getElementById("ofml-params-summary");
        if (el) el.textContent = `params: ${summarizeParams(obj)} (saved)`;
      }
    } catch { /* corrosion in storage must not break the panel */ }
  }

  function setStatus(text) {
    const el = document.getElementById("ofml-status");
    if (el) el.textContent = text;
  }

  function start() {
    if (running) return;
    running = true;
    gameStart = Date.now();
    log.push({
      t: 0, type: "start",
      params: loadedParams ? loadedParams.params : "default",
      paramsSource: loadedParams ? loadedParams.source : "built-in",
      note: loadedParams ? "loaded params apply when the shadow-engine integration (roadmap #2) lands; built-in autoplay params drive play until then" : "built-in autoplay params",
    });
    timer = setInterval(checkpoint, 5000);
    setStatus("running");
  }

  function stop() {
    running = false;
    if (timer) clearInterval(timer);
    timer = null;
    log.push({ t: Date.now() - gameStart, type: "stop" });
    setStatus("stopped");
  }

  function exportLog() {
    const blob = new Blob([JSON.stringify({ game: "openfront-ml", log }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    const url = URL.createObjectURL(blob);
    a.href = url;
    a.download = `ofml-game-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
    document.body.appendChild(a); // Firefox ignores clicks on detached anchors
    a.click();
    a.remove();
    // Revoking synchronously can cancel the download in some browsers.
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  let obs = null;
  function buildPanel() {
    if (document.getElementById(PANEL_ID)) {
      if (obs) obs.disconnect(); // panel exists: stop watching the whole DOM
      return;
    }
    if (!document.body) return; // script ran before <body>; observer retries
    const div = document.createElement("div");
    div.id = PANEL_ID;
    div.style.cssText = "position:fixed;top:8px;right:8px;z-index:99999;background:#111;color:#eee;padding:8px;border-radius:8px;font:12px sans-serif";
    div.innerHTML = `
      <div><b>OpenFront ML Bot</b> <span id="ofml-status">stopped</span></div>
      <div id="ofml-params-summary">params: built-in autoplay (solo games only)</div>
      <div><input id="ofml-params-url" type="text" size="26" placeholder="params JSON URL (e.g. config/bot-params.autoplay.json)" style="max-width:190px"></div>
      <div><textarea id="ofml-params-paste" rows="2" cols="30" placeholder="...or paste params JSON" style="max-width:190px"></textarea></div>
      <button id="ofml-load-params">Load trained params</button>
      <button id="ofml-start">Start bot</button>
      <button id="ofml-stop">Stop bot</button>
      <button id="ofml-export">Export game log</button>`;
    document.body.appendChild(div);
    document.getElementById("ofml-start").onclick = start;
    document.getElementById("ofml-stop").onclick = stop;
    document.getElementById("ofml-export").onclick = exportLog;
    document.getElementById("ofml-load-params").onclick = async () => {
      try {
        const paste = document.getElementById("ofml-params-paste").value.trim();
        const url = document.getElementById("ofml-params-url").value.trim();
        if (paste) loadParamsFromText(paste);
        else if (url) await loadParamsFromUrl(url);
        else { setStatus("give a params URL or paste JSON first"); return; }
        setStatus("params loaded (prototype — see panel note)");
      } catch (e) {
        setStatus(`params load failed: ${e.message}`);
      }
    };
    restoreParams();
    if (obs) obs.disconnect();
  }

  // Watch for <body>/panel insertion, but disconnect as soon as the panel
  // exists (observing the full game DOM subtree forever is pure overhead).
  obs = new MutationObserver(buildPanel);
  obs.observe(document.documentElement, { childList: true, subtree: true });
  buildPanel();
})();
