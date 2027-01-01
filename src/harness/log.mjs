// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Leveled logging for host-side tooling (harness, scripts, dashboard).
 *
 * Levels (increasing verbosity): error < warn < info < debug < trace.
 * Controlled by, in priority order: explicit createLogger({level}),
 * OFML_LOG_LEVEL env, default "info". Format: OFML_LOG_FORMAT=text|json.
 * Output goes to stderr by default — stdout is reserved for the JSON
 * result lines that Eval/Tune parse (BotGame contract), so logging can
 * never corrupt machine-readable output on any platform.
 *
 * The bot core (src/bot) never logs; adapters record events instead
 * (src/bot/events.ts) and the harness decides what is worth printing.
 *
 * Optional log shipping: OFML_LOG_FILE=<path> appends every emitted line
 * (same level filtering + format) to a file, for long training sessions
 * where stderr scrolls away. Parent directories are created; write
 * failures disable the file sink silently (logging must never break the
 * tool it is debugging).
 */
import process from "node:process";
import fs from "node:fs";
import path from "node:path";

export const LOG_LEVELS = Object.freeze({ error: 0, warn: 1, info: 2, debug: 3, trace: 4 });
export const LEVEL_NAMES = Object.freeze(Object.keys(LOG_LEVELS));

/** Parse a level name (case-insensitive); invalid → fallback. "off"/"silent" → error+1 (nothing). */
export function parseLevel(value, fallback = "info") {
  const v = String(value ?? "").trim().toLowerCase();
  if (v === "off" || v === "silent" || v === "none") return "off";
  return v in LOG_LEVELS ? v : fallback;
}

function levelValue(name) {
  return name === "off" ? -1 : LOG_LEVELS[name] ?? LOG_LEVELS.info;
}

export function createLogger({
  level,
  prefix = "",
  stream = process.stderr,
  env = process.env,
  format,
  namespace = "",
} = {}) {
  // No explicit level → resolve OFML_LOG_LEVEL on every emit, so a CLI
  // flag that sets the env var (BotGame --logLevel) applies uniformly to
  // loggers created at import time in other modules.
  const dynamic = level === undefined;
  const thresholdNow = () => levelValue(parseLevel(dynamic ? (env.OFML_LOG_LEVEL ?? "info") : level));
  const resolvedFormat = format ?? (env.OFML_LOG_FORMAT === "json" ? "json" : "text");
  const useColor = env.OFML_LOG_COLOR !== "0" && stream?.isTTY && resolvedFormat === "text";
  const COLORS = { error: "31", warn: "33", info: "36", debug: "90", trace: "90" };
  const label = [prefix, namespace].filter(Boolean).join(":");
  // OFML_LOG_FILE append sink (lazy: parent dirs + first write on first
  // emit; `fileSinkDead` latches off after any failure).
  const logFile = env.OFML_LOG_FILE ? path.resolve(String(env.OFML_LOG_FILE)) : null;
  let fileSinkReady = false;
  let fileSinkDead = false;
  const appendFile = (line) => {
    if (!logFile || fileSinkDead) return;
    try {
      if (!fileSinkReady) {
        fs.mkdirSync(path.dirname(logFile), { recursive: true });
        fileSinkReady = true;
      }
      fs.appendFileSync(logFile, line);
    } catch {
      fileSinkDead = true;
    }
  };
  const emit = (name, msg, meta) => {
    if (LOG_LEVELS[name] > thresholdNow()) return;
    const ts = new Date().toISOString();
    if (resolvedFormat === "json") {
      const line = JSON.stringify({ ts, level: name, ...(label ? { scope: label } : {}), msg: String(msg), ...(meta !== undefined ? { meta } : {}) }) + "\n";
      stream.write(line);
      appendFile(line);
      return;
    }
    const lvl = useColor ? `\x1b[${COLORS[name]}m${name.toUpperCase().padEnd(5)}\x1b[0m` : name.toUpperCase().padEnd(5);
    const head = [ts, lvl, ...(label ? [`[${label}]`] : [])].join(" ");
    const tail = meta === undefined ? "" : ` ${typeof meta === "string" ? meta : JSON.stringify(meta)}`;
    const line = `${head} ${msg}${tail}\n`;
    stream.write(line);
    appendFile(line);
  };
  return {
    get level() { return parseLevel(dynamic ? (env.OFML_LOG_LEVEL ?? "info") : level); },
    error: (m, meta) => emit("error", m, meta),
    warn: (m, meta) => emit("warn", m, meta),
    info: (m, meta) => emit("info", m, meta),
    debug: (m, meta) => emit("debug", m, meta),
    trace: (m, meta) => emit("trace", m, meta),
    /** Logger sharing this stream/format with an added scope prefix. */
    child(scope) {
      return createLogger({ level: dynamic ? undefined : level, prefix: label, namespace: scope, stream, env, format: resolvedFormat });
    },
    enabled(name) { return LOG_LEVELS[name] <= thresholdNow(); },
  };
}

/** Shared default logger (env-configured). */
export const log = createLogger();
