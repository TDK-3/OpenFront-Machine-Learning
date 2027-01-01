#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Tracking dashboard server (read-only, zero dependencies).
 *
 *   node src/dashboard/server.mjs [--port 4173] [--host 127.0.0.1] [--resultsDir results]
 *   npm run dashboard
 *   .\\scripts\\dashboard.ps1            (Windows)
 *   ./scripts/dashboard.sh              (Linux/macOS)
 *
 * Serves the dark-mode single-page UI (desktop + mobile responsive) and
 * /api/status (aggregated from results/ — see store.mjs). The server
 * never writes to the repo and binds localhost by default; pass
 * --host 0.0.0.0 only on networks you trust (e.g. local LAN preview).
 * Live updates: the UI subscribes to the SSE stream /api/events (push
 * on results/ changes, polled fallback in the client); Eval/Tune
 * refresh results/live/status.json as games finish (--live). Per-game
 * drill-down: /api/game?file=<summary basename> (bounded reads).
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createLogger } from "../harness/log.mjs";
import { killChild } from "../platform/platform.mjs";
import { getDashboardStatus, readGameDetail } from "./store.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(HERE, "public");
const REPO_ROOT = path.join(HERE, "..", "..");
const EVAL_SCRIPT = path.join(HERE, "..", "harness", "Eval.mjs");
const TUNE_SCRIPT = path.join(HERE, "..", "harness", "Tune.mjs");
const RUN_DIFFICULTIES = new Set(["Easy", "Medium", "Hard", "Impossible"]);
const EXTRA_BLOCKED = new Set(["--sets", "--league", "--tag", "--seeds", "--seedList", "--maxMin", "--difficulty", "--gens", "--jobs", "--timeoutMs"]);

/** True for loopback bind addresses (control API is loopback-only). */
export function isLoopbackHost(host) {
  return host === "127.0.0.1" || host === "::1" || host === "localhost";
}

/**
 * Validate a run-start request body into a spawn argv (no shell).
 * Pure + exported for tests. Returns { tool, argv, label } or { error }.
 */
export function validateRunRequest(body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return { error: "body must be a JSON object" };
  const tool = body.tool;
  if (tool !== "eval" && tool !== "tune") return { error: 'tool must be "eval" or "tune"' };
  const intField = (v, def, lo, hi) => {
    if (v === undefined) return def;
    const n = Number(v);
    return Number.isInteger(n) && n >= lo && n <= hi ? n : null;
  };
  const seeds = intField(body.seeds, 6, 1, 64);
  if (seeds === null) return { error: "seeds must be an integer in [1,64]" };
  let maxMin = 15;
  if (body.maxMin !== undefined) {
    maxMin = Number(body.maxMin);
    if (!Number.isFinite(maxMin) || maxMin < 0.5 || maxMin > 120) return { error: "maxMin must be in [0.5,120]" };
  }
  const difficulty = body.difficulty === undefined ? "Impossible" : String(body.difficulty);
  if (!RUN_DIFFICULTIES.has(difficulty)) return { error: `difficulty must be one of ${[...RUN_DIFFICULTIES].join("/")}` };
  const tag = body.tag === undefined ? "dash" : String(body.tag);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(tag) || tag.includes("..")) return { error: "tag must be a safe file-name stem" };
  const jobs = body.jobs === undefined ? null : intField(body.jobs, null, 1, 16);
  if (body.jobs !== undefined && jobs === null) return { error: "jobs must be an integer in [1,16]" };
  let extraTokens = [];
  if (body.extra !== undefined) {
    if (typeof body.extra !== "string" || body.extra.length > 200) return { error: "extra must be a string <= 200 chars" };
    extraTokens = body.extra.split(/\s+/).filter(Boolean);
    for (const tok of extraTokens) {
      if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(tok)) return { error: `extra token not allowed: ${tok}` };
      if (EXTRA_BLOCKED.has(tok)) return { error: `extra token not allowed: ${tok}` };
    }
  }
  const argv = [tool === "eval" ? EVAL_SCRIPT : TUNE_SCRIPT,
    "--seeds", String(seeds), "--maxMin", String(maxMin), "--difficulty", difficulty,
    "--tag", tag, "--live", ...extraTokens];
  if (jobs !== null) argv.push("--jobs", String(jobs));
  if (tool === "eval") {
    if (body.sets !== undefined) {
      if (!Array.isArray(body.sets) || body.sets.length < 1 || body.sets.length > 4 ||
          body.sets.some((s) => !s || typeof s !== "object" || Array.isArray(s))) {
        return { error: "sets must be an array of 1..4 param-set objects" };
      }
      const json = JSON.stringify(body.sets);
      if (json.length > 4096) return { error: "sets JSON exceeds 4096 chars" };
      argv.push("--sets", json);
    }
  } else {
    const gens = intField(body.gens, 3, 1, 20);
    if (gens === null) return { error: "gens must be an integer in [1,20]" };
    argv.push("--gens", String(gens));
  }
  return { tool, argv, label: `${tool} seeds=${seeds} maxMin=${maxMin} diff=${difficulty} tag=${tag}` };
}

function defaultSpawnRun(argv) {
  return spawn(process.execPath, argv, { cwd: REPO_ROOT, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
}
const STATIC = Object.freeze({
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/index.html": { file: "index.html", type: "text/html; charset=utf-8" },
  "/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" },
  "/styles.css": { file: "styles.css", type: "text/css; charset=utf-8" },
  "/favicon.svg": { file: "favicon.svg", type: "image/svg+xml" },
});

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "content-security-policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'",
};

export function createDashboardServer({ resultsDir, logger = createLogger({ prefix: "dashboard" }), control = null } = {}) {
  // Control state (null = read-only posture). `control.spawnRun` is an
  // injection seam for tests; production spawns Eval/Tune directly.
  const controlState = control ? {
    token: String(control.token ?? ""),
    spawnRun: typeof control.spawnRun === "function" ? control.spawnRun : defaultSpawnRun,
    active: null, // { tool, label, startedAt, pid, done, exitCode, tail, child }
  } : null;
  const runSummary = () => {
    const a = controlState?.active;
    if (!a) return null;
    return { tool: a.tool, label: a.label, startedAt: a.startedAt, pid: a.pid, done: a.done, exitCode: a.exitCode };
  };
  const tokenOk = (req) => {
    if (!controlState?.token) return false;
    const got = String(req.headers["x-ofml-token"] ?? "");
    const a = Buffer.from(got);
    const b = Buffer.from(controlState.token);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  };
  const readJsonBody = (req) => new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (d) => {
      size += d.length;
      if (size > 16384) { reject(new Error("body too large")); req.destroy(); return; }
      chunks.push(d);
    });
    req.on("end", () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); }
      catch { reject(new Error("body must be valid JSON")); }
    });
    req.on("error", reject);
  });
  const root = path.resolve(resultsDir ?? path.join(HERE, "..", "..", "results"));
  // Static asset cache validated by (mtimeMs, size) → ETag/304 revalidation
  // instead of re-reading three tiny files from disk on every request.
  const assetCache = new Map();
  const loadAsset = (pathname, entry) => {
    const filePath = path.join(PUBLIC_DIR, entry.file);
    const st = fs.statSync(filePath);
    const etag = `"${st.size.toString(36)}-${Math.floor(st.mtimeMs).toString(36)}"`;
    const hit = assetCache.get(pathname);
    if (hit && hit.etag === etag) return { ...hit, etag };
    const data = fs.readFileSync(filePath);
    assetCache.set(pathname, { data, etag });
    return { data, etag };
  };
  // --- SSE push: watch results/ and broadcast fresh status on change ---
  const sseClients = new Set();
  let broadcastTimer = null;
  let lastBroadcast = 0;
  const broadcastStatus = () => {
    broadcastTimer = null;
    const now = Date.now();
    if (now - lastBroadcast < 1000) { scheduleBroadcast(); return; }
    lastBroadcast = now;
    let payload;
    try { payload = `event: status\ndata: ${JSON.stringify(getDashboardStatus(root))}\n\n`; }
    catch { return; }
    for (const res of [...sseClients]) {
      try { res.write(payload); } catch { sseClients.delete(res); }
    }
  };
  const scheduleBroadcast = () => {
    if (broadcastTimer || sseClients.size === 0) return;
    broadcastTimer = setTimeout(broadcastStatus, 200);
    broadcastTimer.unref?.();
  };
  let watcher = null;
  try {
    watcher = fs.watch(root, { recursive: true }, scheduleBroadcast);
  } catch {
    try {
      const subs = [root, path.join(root, "logs"), path.join(root, "live")].filter((d) => { try { return fs.statSync(d).isDirectory(); } catch { return false; } });
      const ws = subs.map((d) => fs.watch(d, scheduleBroadcast));
      watcher = { close: () => ws.forEach((w) => { try { w.close(); } catch {} }) };
    } catch { watcher = null; }
  }
  watcher?.on?.("error", () => {});
  const heartbeat = setInterval(() => {
    for (const res of [...sseClients]) {
      try { res.write(": ping\n\n"); } catch { sseClients.delete(res); }
    }
  }, 15000);
  heartbeat.unref?.();
  const disposePush = () => {
    try { watcher?.close(); } catch { /* already closed */ }
    clearInterval(heartbeat);
    if (broadcastTimer) clearTimeout(broadcastTimer);
    for (const res of [...sseClients]) { try { res.end(); } catch { /* closing */ } }
    sseClients.clear();
  };

  const server = http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://dashboard.local");
      const pathname = url.pathname;
      const isControlPost = controlState && req.method === "POST" && (pathname === "/api/runs" || pathname === "/api/runs/stop");
      if (req.method !== "GET" && req.method !== "HEAD" && !isControlPost) {
        res.writeHead(405, { allow: "GET, HEAD" }).end("method not allowed");
        return;
      }
      if (pathname === "/api/session") {
        res.writeHead(200, { ...SECURITY_HEADERS, "content-type": "application/json", "cache-control": "no-store" });
        res.end(JSON.stringify({ control: !!controlState }));
        return;
      }
      if (pathname === "/api/runs" && (req.method === "GET" || req.method === "HEAD")) {
        res.writeHead(200, { ...SECURITY_HEADERS, "content-type": "application/json", "cache-control": "no-store" });
        res.end(JSON.stringify({ control: !!controlState, run: runSummary() }));
        return;
      }
      if (isControlPost) {
        const reply = (code, obj) => {
          res.writeHead(code, { ...SECURITY_HEADERS, "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify(obj));
        };
        if (!tokenOk(req)) { reply(401, { error: "missing or bad x-ofml-token" }); return; }
        const origin = req.headers.origin;
        if (origin && new URL(origin).host !== req.headers.host) { reply(403, { error: "cross-origin control request refused" }); return; }
        if (pathname === "/api/runs/stop") {
          const a = controlState.active;
          if (a && !a.done && a.child) {
            try { killChild(a.child); } catch { /* already gone */ }
            reply(200, { stopped: true });
          } else reply(200, { stopped: false });
          return;
        }
        let body;
        try { body = await readJsonBody(req); }
        catch (e) { reply(400, { error: e.message }); return; }
        const v = validateRunRequest(body);
        if (v.error) { reply(400, { error: v.error }); return; }
        if (controlState.active && !controlState.active.done) {
          reply(409, { error: "a run is already in progress", run: runSummary() });
          return;
        }
        let child;
        try { child = controlState.spawnRun(v.argv); }
        catch (e) { reply(500, { error: `spawn failed: ${e.message}` }); return; }
        const rec = {
          tool: v.tool, label: v.label, startedAt: new Date().toISOString(),
          pid: child?.pid ?? null, done: false, exitCode: null, tail: "", child,
        };
        controlState.active = rec;
        const onData = (d) => { rec.tail = (rec.tail + d.toString()).slice(-4000); };
        try { child.stdout?.on?.("data", onData); child.stderr?.on?.("data", onData); } catch { /* fake children may lack streams */ }
        child.on?.("close", (code) => { rec.done = true; rec.exitCode = code ?? null; });
        child.on?.("error", () => { rec.done = true; rec.exitCode = rec.exitCode ?? -1; });
        logger.info(`control: started ${v.label}`);
        reply(200, { started: true, run: runSummary() });
        return;
      }
      if (pathname === "/api/health") {
        res.writeHead(200, { ...SECURITY_HEADERS, "content-type": "application/json", "cache-control": "no-store" });
        res.end(JSON.stringify({ ok: true, resultsDir: root }));
        return;
      }
      if (pathname === "/api/status") {
        const status = getDashboardStatus(root);
        res.writeHead(200, { ...SECURITY_HEADERS, "content-type": "application/json", "cache-control": "no-store" });
        res.end(JSON.stringify(status));
        return;
      }
      if (pathname === "/api/game") {
        const file = url.searchParams.get("file") ?? "";
        if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\.summary\.json$/.test(file) || file.includes("..")) {
          res.writeHead(400, { ...SECURITY_HEADERS, "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify({ error: "file must be a <stem>.summary.json basename" }));
          return;
        }
        const detail = readGameDetail(root, file);
        res.writeHead(detail ? 200 : 404, { ...SECURITY_HEADERS, "content-type": "application/json", "cache-control": "no-store" });
        res.end(JSON.stringify(detail ?? { error: "game summary not found" }));
        return;
      }
      if (pathname === "/api/events") {
        if (req.method !== "GET") {
          res.writeHead(405, { allow: "GET" }).end("method not allowed");
          return;
        }
        res.writeHead(200, {
          ...SECURITY_HEADERS,
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-store",
          connection: "keep-alive",
          "x-accel-buffering": "no",
        });
        res.write("retry: 2000\n\n");
        try { res.write(`event: status\ndata: ${JSON.stringify(getDashboardStatus(root))}\n\n`); } catch { /* client gone */ }
        sseClients.add(res);
        req.on("close", () => sseClients.delete(res));
        return;
      }
      const entry = STATIC[pathname];
      if (!entry) {
        res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
        res.end("not found");
        return;
      }
      // Fixed allowlist of basenames only — no user input reaches the
      // filesystem path, so traversal is impossible by construction.
      let asset;
      try {
        asset = loadAsset(pathname, entry);
      } catch {
        res.writeHead(500, { ...SECURITY_HEADERS, "content-type": "text/plain; charset=utf-8" });
        res.end("dashboard asset missing (index.html/app.js/styles.css/favicon.svg)");
        return;
      }
      if (req.headers["if-none-match"] === asset.etag) {
        res.writeHead(304, { ...SECURITY_HEADERS, etag: asset.etag, "cache-control": "private, max-age=300" });
        res.end();
        return;
      }
      res.writeHead(200, {
        ...SECURITY_HEADERS,
        "content-type": entry.type,
        etag: asset.etag,
        "cache-control": "private, max-age=300",
      });
      res.end(req.method === "HEAD" ? undefined : asset.data);
    } catch (e) {
      logger.error(`request failed: ${e.message}`);
      if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "internal error" }));
    }
  });
  server.on("clientError", (_err, socket) => socket.destroy());
  server.on("close", disposePush);
  // Test/production teardown helper: ends SSE streams + stops watchers so
  // server.close() can complete (plain close() would wait on open SSE).
  server.ofmlDispose = disposePush;
  return server;
}

export function parseArgs(argv) {
  const out = { port: 4173, host: process.env.OFML_DASHBOARD_HOST ?? "127.0.0.1", resultsDir: undefined, control: process.env.OFML_DASHBOARD_CONTROL === "1" };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port") out.port = Number(argv[++i]);
    else if (a === "--host") out.host = argv[++i] ?? out.host;
    else if (a === "--resultsDir") out.resultsDir = argv[++i];
    else if (a === "--control") out.control = true;
    else if (a === "--help" || a === "-h") out.help = true;
    else throw new Error(`unknown flag: ${a}`);
  }
  if (!Number.isInteger(out.port) || out.port < 0 || out.port > 65535) {
    throw new Error(`--port must be an integer in [0,65535], got ${out.port}`);
  }
  return out;
}

export function main(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    console.error(`[dashboard] ${e.message}`);
    return 2;
  }
  if (args.help) {
    console.log("usage: node src/dashboard/server.mjs [--port 4173] [--host 127.0.0.1] [--resultsDir results] [--control]");
    return 0;
  }
  const logger = createLogger({ prefix: "dashboard" });
  // Control mode: loopback-only (see docs/12 threat model). A random
  // per-process token is printed once; the UI asks the user to paste
  // it (persisted in localStorage). Non-loopback binds refuse control.
  let control = null;
  if (args.control) {
    if (!isLoopbackHost(args.host)) {
      logger.error(`--control refused: host ${args.host} is not loopback; serving read-only (see docs/12-logging-dashboard.md)`);
    } else {
      const token = crypto.randomBytes(24).toString("hex");
      control = { token };
      logger.info(`control API enabled (loopback only). Token for the dashboard control panel: ${token}`);
    }
  }
  const server = createDashboardServer({ resultsDir: args.resultsDir, logger, control });
  server.on("error", (e) => {
    if (e.code === "EADDRINUSE") {
      logger.error(`port ${args.port} is already in use — pick another with --port`);
      process.exit(2);
    }
    logger.error(`server error: ${e.message}`);
    process.exit(1);
  });
  server.listen(args.port, args.host, () => {
    const addr = server.address();
    logger.info(`tracking dashboard http://${args.host === "0.0.0.0" ? "localhost" : args.host}:${addr.port}/ (results: ${args.resultsDir ?? path.join(HERE, "..", "..", "results")})`);
    logger.info(`${control ? "read-only + control API" : "read-only"}; Ctrl+C to stop. Live updates push over SSE (/api/events); UI falls back to polling.`);
  });
  // undefined = "server started, keep process alive" (guard must not exit).
  return undefined;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // main() returning a number = already-finished CLI path (help/arg error);
  // undefined = server started and listening (must NOT exit).
  const code = main();
  if (code !== undefined) process.exit(code);
}
