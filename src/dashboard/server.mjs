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
 * Live updates: the UI polls /api/status every second while enabled;
 * Eval/Tune refresh results/live/status.json as games finish (--live).
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createLogger } from "../harness/log.mjs";
import { getDashboardStatus } from "./store.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(HERE, "public");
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

export function createDashboardServer({ resultsDir, logger = createLogger({ prefix: "dashboard" }) } = {}) {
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
  const server = http.createServer((req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://dashboard.local");
      const pathname = url.pathname;
      if (req.method !== "GET" && req.method !== "HEAD") {
        res.writeHead(405, { allow: "GET, HEAD" }).end("method not allowed");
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
  return server;
}

export function parseArgs(argv) {
  const out = { port: 4173, host: process.env.OFML_DASHBOARD_HOST ?? "127.0.0.1", resultsDir: undefined };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port") out.port = Number(argv[++i]);
    else if (a === "--host") out.host = argv[++i] ?? out.host;
    else if (a === "--resultsDir") out.resultsDir = argv[++i];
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
    console.log("usage: node src/dashboard/server.mjs [--port 4173] [--host 127.0.0.1] [--resultsDir results]");
    return 0;
  }
  const logger = createLogger({ prefix: "dashboard" });
  const server = createDashboardServer({ resultsDir: args.resultsDir, logger });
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
    logger.info("read-only; Ctrl+C to stop. Polling updates every 1s while the UI toggle is on.");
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
