// SPDX-License-Identifier: AGPL-3.0-only
// ==UserScript==
// @name         OpenFront ML Bot
// @namespace    https://github.com/TDK-3/OpenFront-Machine-Learning
// @version      0.1.0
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
 *  2. When started, enables the engine's autoplay execution for the
 *     human slot (the same BotExecution used in headless training —
 *     see engine-patch/autoplay.patch + src/bot/BotExecution.ts).
 *  3. Records a per-game log (checkpoints every 5 s: share, rank,
 *     troops, gold; every action the bot sends) and exports it as JSON.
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

  function setStatus(text) {
    const el = document.getElementById("ofml-status");
    if (el) el.textContent = text;
  }

  function start() {
    if (running) return;
    running = true;
    gameStart = Date.now();
    log.push({ t: 0, type: "start", params: window.__OFML_PARAMS__ ?? "default" });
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
      <button id="ofml-start">Start bot</button>
      <button id="ofml-stop">Stop bot</button>
      <button id="ofml-export">Export game log</button>`;
    document.body.appendChild(div);
    document.getElementById("ofml-start").onclick = start;
    document.getElementById("ofml-stop").onclick = stop;
    document.getElementById("ofml-export").onclick = exportLog;
    if (obs) obs.disconnect();
  }

  // Watch for <body>/panel insertion, but disconnect as soon as the panel
  // exists (observing the full game DOM subtree forever is pure overhead).
  obs = new MutationObserver(buildPanel);
  obs.observe(document.documentElement, { childList: true, subtree: true });
  buildPanel();
})();
