// SPDX-License-Identifier: AGPL-3.0-only
// Evolutionary tuner for BotParams. Runs BotGame.ts games in parallel child
// processes (CPU only, no LLM). Resumable: results append to a JSONL file and
// already-played (params, seed) games are reused.
//
// Usage:
//   node src/harness/Tune.mjs --name imp1 --difficulty Impossible --gens 10 \
//     --pop 12 --seeds 4 --maxMin 45 --jobs 14
//     [--extra "--roulette --bot us --autoplay"]  extra BotGame flags (online FFA lobby mode)
//
// Adapted from the reference harness (Deeznull2/openfront-bot, bot/harness/Tune.mjs).
// Ranges and fitness are identical; paths point at src/harness/BotGame.ts and
// results/ instead of tests/bot/ + ../bot_runs/.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { childSpawnOptions, defaultJobs, killChild } from "../platform/platform.mjs";
import { createLogger, parseLevel } from "./log.mjs";
import { writeLiveStatus } from "./live.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BOTGAME = path.join(HERE, "BotGame.ts");
// Efficiency: when the real-engine runner is installed, spawn it
// DIRECTLY instead of via the BotGame.ts wrapper (saves ~0.45s/game of
// node+tsx startup; the wrapper's only real-engine jobs — roulette
// resolution, param merging — are done identically by the runner
// itself via the shared harness/roulette.ts). Mock fallback unchanged.
const REAL_RUNNER = path.resolve(HERE, "../../tools/game/tests/bot/BotGame.ts");
const REAL_MARKER = path.resolve(HERE, "../../tools/game/tests/bot/OFML_REAL_RUNNER");
const GAME_SCRIPT = fs.existsSync(REAL_RUNNER) && fs.existsSync(REAL_MARKER) && process.env.OFML_USE_MOCK !== "1" ? REAL_RUNNER : BOTGAME;
// Direct-runner spawn context: cwd must be the engine root (tsx resolves
// the engine tsconfig paths from there), and a relative --recordViews in
// EXTRA must be absolutized against the repo root (the wrapper used to
// do this). No-ops on the mock/wrapper path.
const GAME_CWD = GAME_SCRIPT === REAL_RUNNER ? path.resolve(HERE, "../../tools/game") : undefined;
function gameExtra(extra) {
  if (!GAME_CWD) return extra;
  return extra.map((tok, i) => (tok === "--recordViews" && extra[i + 1] ? path.resolve(extra[i + 1]) : tok));
}
function gameSpawnOptions(stdio) {
  return childSpawnOptions({ stdio, ...(GAME_CWD ? { cwd: GAME_CWD } : {}) });
}


const arg = (n, d) => {
  const i = process.argv.indexOf(`--${n}`);
  return i >= 0 ? process.argv[i + 1] : d;
};
const fail = (msg) => { console.error(`[Tune] ${msg}`); process.exit(2); };
{
  const lvl = arg("logLevel", "") || (process.argv.includes("--verbose") ? "debug" : process.argv.includes("--quiet") ? "warn" : "");
  if (lvl) process.env.OFML_LOG_LEVEL = parseLevel(lvl);
}
const tlog = createLogger({ prefix: "tune" });
const LIVE = process.argv.includes("--live") || process.env.OFML_LIVE === "1";
const EVENTS = process.argv.includes("--events");
const EVENT_ARGS = EVENTS ? [] : ["--noEventLog"];
const RESULTS_DIR = path.resolve(HERE, "../../results");
const liveState = { played: 0, wins: 0, deaths: 0, timeouts: 0, errors: 0, recent: [] };
let liveLastWrite = 0;
function noteLive(r) {
  liveState.played++;
  if (r.outcome === "win") liveState.wins++;
  else if (r.outcome === "dead") liveState.deaths++;
  else if (r.outcome === "timeout") liveState.timeouts++;
  else if (r.outcome === "error") liveState.errors++;
  liveState.recent.push({ seed: r.seed, outcome: r.outcome, finalShare: r.finalShare ?? 0, finalRank: r.finalRank ?? null, minutes: r.minutes ?? null });
  if (liveState.recent.length > 50) liveState.recent.shift();
  if (!LIVE) return;
  const now = Date.now();
  if (now - liveLastWrite < 500) return;
  liveLastWrite = now;
  writeLiveStatus(RESULTS_DIR, { tool: "tune", name: NAME, difficulty: DIFF, maxMin: MAXMIN, ...liveState, recent: [...liveState.recent] },
    { onError: (e) => tlog.debug(`live status write failed: ${e.message}`) });
}
const intArg = (n, d, min) => {
  const v = +arg(n, String(d));
  if (!Number.isInteger(v) || v < min) fail(`--${n} must be an integer >= ${min}, got ${arg(n, String(d))}`);
  return v;
};
const NAME = arg("name", "tune");
if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(NAME) || NAME.includes("..")) fail(`--name must be a safe file-name stem, got ${NAME}`);
const DIFF = arg("difficulty", "Impossible");
const GENS = intArg("gens", 10, 1);
const POP = intArg("pop", 12, 1);
const SEEDS = intArg("seeds", 4, 1);
const MAXMIN = intArg("maxMin", 45, 1);
if (MAXMIN > 1000) fail(`--maxMin must be <= 1000, got ${MAXMIN}`);
const JOBS = intArg("jobs", defaultJobs(), 1); // platform layer: CPUs - reserve, OFML_JOBS wins
// Optional wall-clock ceiling per game (ms; 0 = off) — see Eval.mjs.
const GAME_TIMEOUT_MS = intArg("timeoutMs", 0, 0);
const EXTRA = arg("extra", "").split(" ").filter(Boolean);
const OUT = path.resolve(HERE, "../../results", `tune_${NAME}.jsonl`);
fs.mkdirSync(path.dirname(OUT), { recursive: true });

const RANGES = {
  trigger: [0.3, 0.95],
  reserve: [0.05, 0.6],
  expand: [0.0, 0.45],
  rate: [5, 60],
  wDist: [0, 2],
  wLand: [0, 2],
  wTribe: [0, 2],
  distCap: [100, 600],
  defK: [0, 1.5],
  defMin: [0, 0.4],
  allyRange: [80, 500],
  defCap: [0.3, 0.9],
  cExtra: [0, 1.5],
  counterMax: [0.3, 0.9],
  cFloor: [0.1, 0.6],
  cPart: [0, 1.5],
  dumpAt: [0.6, 1],
  dumpKeep: [0.2, 0.7],
  dumpRel: [0.3, 4],
  commit: [0, 3],
  chainEvery: [0, 600],
  atomPush: [0, 5],
};
// Fixed (not tuned) params passed to every game, e.g. --fixed '{"ally":1,"betray":0}'
let FIXED;
try { FIXED = JSON.parse(arg("fixed", "{}")); } catch (e) { fail(`--fixed is not valid JSON: ${e.message}`); }
if (!FIXED || typeof FIXED !== "object" || Array.isArray(FIXED)) fail("--fixed must be a JSON object");
const BASE = { trigger: 0.55, reserve: 0.35, expand: 0.15, rate: 40, wDist: 2, wLand: 1, wTribe: 0.5,
  distCap: 400, defK: 0.75, defMin: 0.15, allyRange: 250, defCap: 0.6, cExtra: 0.5, counterMax: 0.6, cFloor: 0,
  cPart: 0.75, dumpAt: 0.9, dumpKeep: 0.5, dumpRel: 2, commit: 1.2, chainEvery: 100, atomPush: 0 };
// --base file.json: start from a saved best set (only tuned keys are taken).
if (arg("base", "")) {
  let b;
  try { b = JSON.parse(fs.readFileSync(arg("base", ""), "utf8")); } catch (e) { fail(`--base unreadable: ${e.message}`); }
  if (!b || typeof b !== "object" || Array.isArray(b)) fail("--base file must contain a JSON object");
  for (const k of Object.keys(RANGES)) if (b[k] !== undefined) BASE[k] = b[k];
}

let rngState = 12345 + GENS;
const rand = () => ((rngState = (rngState * 1103515245 + 12345) % 2147483648) / 2147483648);
const gauss = () => Math.sqrt(-2 * Math.log(rand() + 1e-12)) * Math.cos(2 * Math.PI * rand());
const clip = (k, v) => Math.min(RANGES[k][1], Math.max(RANGES[k][0], v));
const round = (p) =>
  Object.fromEntries(Object.entries(p).map(([k, v]) => [k, k === "rate" || k === "distCap" || k === "allyRange" || k === "chainEvery" ? Math.round(v) : +v.toFixed(3)]));
// Cache keys are built per (candidate, seed) game; candidate objects are
// stable within a generation, so memoize the rounded serialization.
const keyCache = new WeakMap();
const key = (p) => {
  let hit = keyCache.get(p);
  if (hit === undefined) {
    hit = JSON.stringify({ ...round(p), ...FIXED });
    keyCache.set(p, hit);
  }
  return hit;
};
const randomParams = () =>
  round(Object.fromEntries(Object.keys(RANGES).map((k) => [k, RANGES[k][0] + rand() * (RANGES[k][1] - RANGES[k][0])])));
const mutate = (p, s) =>
  round(Object.fromEntries(Object.keys(RANGES).map((k) => [k, clip(k, p[k] + gauss() * s * (RANGES[k][1] - RANGES[k][0]))])));

// Hash of the code that decides a game's outcome. Included in every
// cache key so editing the bot never reuses stale games (same rule as
// Eval.mjs — see docs/06-evaluation.md).
const CODE_FILES = [
  ...fs.readdirSync(path.join(HERE, "../bot")).filter((f) => f.endsWith(".ts")).map((f) => path.join(HERE, "../bot", f)),
  path.join(HERE, "BotGame.ts"),
  path.join(HERE, "mockEngine.ts"),
  path.join(HERE, "roulette.ts"),
];
const CODE = (() => {
  // Incremental hashing == hashing the "\0"-joined contents (same digest),
  // without materializing the joined string.
  const h = crypto.createHash("sha1");
  CODE_FILES.forEach((f, i) => {
    if (i > 0) h.update("\0");
    h.update(fs.existsSync(f) ? fs.readFileSync(f, "utf8") : f);
  });
  return h.digest("hex").slice(0, 12);
})();
// Append FD held open for game rows (see Eval.mjs rationale).
const OUT_FD = fs.openSync(OUT, "a");
const appendLine = (line) => fs.writeSync(OUT_FD, line);

// Everything that changes a game's outcome belongs in the cache key:
// code hash, difficulty, maxMin, extra/early flags, params, seed.
// (Previously the in-process key omitted CODE while the on-disk load
// included it, so resumed runs never hit the cache and replayed games.)
const CTX = [CODE, DIFF, MAXMIN, EXTRA.join(" "), arg("earlyMin", "0"), arg("earlyShare", "0.01")].join("|");
const gameKey = (p, seed) => `${CTX}|${key(p)}|${seed}`;

// Cache of finished games: CTX|key|seed -> result (stored on each row as _k)
const cache = new Map();
if (fs.existsSync(OUT)) {
  for (const line of fs.readFileSync(OUT, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const r = JSON.parse(line);
      if (r._k && r.outcome !== "error") cache.set(r._k, r);
    } catch {}
  }
}

function play(p, seed) {
  const k = gameKey(p, seed);
  if (cache.has(k)) { const hit = cache.get(k); noteLive(hit); return Promise.resolve(hit); }
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", GAME_SCRIPT, "--seed", seed, "--difficulty", DIFF,
        "--maxMin", String(MAXMIN), "--params", JSON.stringify({ ...p, ...FIXED }), "--fast",
        "--earlyMin", arg("earlyMin", "0"), "--earlyShare", arg("earlyShare", "0.01"), ...gameExtra(EXTRA), ...EVENT_ARGS],
      gameSpawnOptions(["ignore", "pipe", "pipe"]),
    );
    const chunks = [];
    let settled = false;
    const timer = GAME_TIMEOUT_MS > 0 ? setTimeout(() => killChild(child), GAME_TIMEOUT_MS) : null;
    const done = (r) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(r);
    };
    child.stdout.on("data", (d) => { chunks.push(d); });
    child.stderr.on("data", () => {}); // drained (a chatty child must not block on a full pipe)
    child.on("error", (e) => done({ seed, outcome: "error", finalShare: 0, maxShare: 0, checkpoints: {}, error: String(e) }));
    child.on("close", () => {
      const out = Buffer.concat(chunks).toString("utf8");
      const line = out.trim().split("\n").filter((l) => l.startsWith("{")).pop();
      let r;
      try {
        r = JSON.parse(line);
      } catch {
        r = { seed, outcome: "error", finalShare: 0, maxShare: 0, checkpoints: {} };
      }
      if (r.outcome === "error") tlog.warn(`game seed=${seed} failed (infra error, will retry on resume)`);
      r.tuned = round(p);
      r.fixed = FIXED;
      // Never cache/append infrastructure failures: a transient error must
      // be retried on resume, not frozen in as this param set's result.
      if (r.outcome !== "error") {
        r._k = k;
        appendLine(JSON.stringify(r) + "\n");
        cache.set(k, r);
      }
      noteLive(r);
      done(r);
    });
  });
}

async function pool(tasks) {
  const results = new Array(tasks.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(JOBS, tasks.length) }, async () => {
      while (next < tasks.length) {
        const i = next++;
        results[i] = await tasks[i]();
      }
    }),
  );
  return results;
}

// Fitness: wins dominate, then how much land we hold and how early.
function gameScore(r) {
  if (r.outcome === "win") return 3 + Math.max(0, (MAXMIN - r.minutes) / MAXMIN);
  const s10 = r.checkpoints?.["10m"]?.share ?? r.finalShare;
  const dead = r.outcome === "dead" ? 0.5 : 0;
  return 2 * r.finalShare + r.maxShare + s10 - dead;
}

// Salted with the run NAME: different tune runs (different --name) draw
// different seeds -> different roulette maps per generation, so a tune
// cannot quietly overfit one fixed map set across repeated runs.
const seedsFor = (gen) => Array.from({ length: SEEDS }, (_, i) => `${NAME}-t${gen}_${i}`);

let pop = [round(BASE)];
while (pop.length < POP) pop.push(pop.length < POP / 2 ? mutate(BASE, 0.15) : randomParams());

for (let gen = 0; gen < GENS; gen++) {
  // Fresh seeds per generation (avoid overfitting to maps/spawns), shared by all candidates.
  const seeds = seedsFor(gen);
  const tasks = pop.flatMap((p) => seeds.map((s) => () => play(p, s)));
  const t0 = Date.now();
  const res = await pool(tasks);
  const scored = pop.map((p, i) => {
    const rs = res.slice(i * SEEDS, (i + 1) * SEEDS);
    return {
      p,
      fit: rs.reduce((a, r) => a + gameScore(r), 0) / SEEDS,
      wins: rs.filter((r) => r.outcome === "win").length,
      deaths: rs.filter((r) => r.outcome === "dead").length,
      share: +(rs.reduce((a, r) => a + r.finalShare, 0) / SEEDS).toFixed(3),
    };
  });
  scored.sort((a, b) => b.fit - a.fit);
  const summary = {
    gen,
    minutes: +((Date.now() - t0) / 60000).toFixed(1),
    best: scored[0],
    top: scored.slice(0, 4).map((s) => ({ fit: +s.fit.toFixed(3), wins: s.wins, deaths: s.deaths, share: s.share })),
  };
  console.log(JSON.stringify(summary));
  tlog.info(`gen ${gen} best fit=${scored[0].fit.toFixed(3)} wins=${scored[0].wins} deaths=${scored[0].deaths}`);
  fs.appendFileSync(path.resolve(HERE, "../../results", `tune_${NAME}_gens.jsonl`), JSON.stringify(summary) + "\n");
  const elite = scored.slice(0, Math.max(2, Math.floor(POP / 3))).map((s) => s.p);
  const sigma = Math.max(0.04, 0.15 * (1 - gen / GENS));
  pop = [...elite];
  while (pop.length < POP) pop.push(mutate(elite[pop.length % elite.length], sigma));
}
