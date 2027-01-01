// SPDX-License-Identifier: AGPL-3.0-only
// Evaluate one or more param sets on N seeds in parallel; prints a summary per set.
// Usage: node src/harness/Eval.mjs --difficulty Impossible --seeds 12 --maxMin 30 \
//          --sets '[{"distCap":400},{"distCap":400,"defK":0.75,"defMin":0.15}]' [--tag x]
//        [--extra "--roulette --bot us --autoplay"]   (extra BotGame flags, space-separated)
// Seeds are shared by every set (common random numbers: paired comparison).
// fit = win + finalShare + 0.2*survived  (shaped score; win dominates).
// Phase tests (short games, same real lobbies): --maxMin 12 = early game,
// --maxMin 30 = mid game. Then compare phaseFit = alive * (finalShare*10 +
// (1 - rankPct)), rankPct = finalRank / majors in the lobby (0 = top).
// --hopeless: stop hopeless games (BotGame strict rule; they count as losses).
// --audit K (default 4): with --hopeless, every K-th seed still plays uncut; the
// summary's badCuts = wins the rule would have cut (must stay 0, else loosen it).
//
// Method v2:
// - Paired stats: every set after the first (the control, --control i) gets the
//   per-seed difference of --metric (default phaseFit) vs the control: mean, 95%
//   bootstrap CI, sign test (W/L/T and two-sided p). Adopt a change only when the
//   CI is above 0 (or p < 0.05), never on the raw mean alone.
// - Racing: --batch B plays seeds in batches of B (default: all at once); after each
//   batch, sets whose CI upper bound is < 0 vs the control are dropped (clearly
//   worse), and the run stops early when every remaining set is decided.
// - Cache: every game is stored in results/games_cache.jsonl keyed by
//   (params, seed, difficulty, maxMin, flags, cut, hash of the bot code). A re-run
//   (control re-used across evals, interrupted run) plays only the missing games.
//   --noCache disables it. Code edits change the hash, so stale games never mix in.
// - Branching: --branchAt M plays each seed once with the branch set (--branchSet
//   JSON, default the control set) to minute M and snapshots it
//   (results/snaps, gzipped); every set then resumes from that shared state with fresh
//   bot/stand-in executions (BotGame --fromSnap). Removes the early-game noise
//   from mid/late-game tests and skips re-simulating minutes 0..M. Seeds where
//   the bot is dead/cut before M are skipped (no branch to compare).
//
// --league '[{...},{...}]': bot-vs-bot round-robin. Each seed plays ONE
// game with all sets seated together (BotGame --league; real runner if
// installed, else the mock league). Per-set summaries aggregate the
// placements (win/dead/timeout counts, avg shares/rank) — there is no
// paired control here because the sets compete inside the same game.
// Cannot combine with --sets/--branchAt.
//
// Adapted from the reference harness (Deeznull2/openfront-bot, bot/harness/Eval.mjs).
// The only structural change: BotGame lives at src/harness/BotGame.ts (run via tsx)
// instead of tests/bot/BotGame.ts inside the engine checkout.
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { childSpawnOptions, defaultJobs, killChild } from "../platform/platform.mjs";
import { METRICS, majors, pairedStats } from "./stats.mjs";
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
const fail = (msg) => { console.error(`[Eval] ${msg}`); process.exit(2); };
// Verbosity (--logLevel/--verbose/--quiet or OFML_LOG_LEVEL) + live dashboard
// status (--live / OFML_LIVE=1) + per-game event logs (--events; off by
// default in bulk runs). Logs go to stderr; stdout keeps only JSON summaries.
{
  const lvl = arg("logLevel", "") || (process.argv.includes("--verbose") ? "debug" : process.argv.includes("--quiet") ? "warn" : "");
  if (lvl) process.env.OFML_LOG_LEVEL = parseLevel(lvl);
}
const elog = createLogger({ prefix: "eval" });
const LIVE = process.argv.includes("--live") || process.env.OFML_LIVE === "1";
const EVENTS = process.argv.includes("--events");
const EVENT_ARGS = EVENTS ? [] : ["--noEventLog"];
const RESULTS_DIR = path.resolve(HERE, "../../results");
const liveState = { played: 0, wins: 0, deaths: 0, timeouts: 0, errors: 0, recent: [] };
let liveLastWrite = 0;
function noteLive(r, si) {
  liveState.played++;
  if (r.outcome === "win") liveState.wins++;
  else if (r.outcome === "dead") liveState.deaths++;
  else if (r.outcome === "timeout") liveState.timeouts++;
  else if (r.outcome === "error") liveState.errors++;
  liveState.recent.push({ seed: r.seed, setIndex: si ?? null, outcome: r.outcome, finalShare: r.finalShare ?? 0, finalRank: r.finalRank ?? null, minutes: r.minutes ?? null });
  if (liveState.recent.length > 50) liveState.recent.shift();
  if (!LIVE) return;
  const now = Date.now();
  if (now - liveLastWrite < 500) return; // throttle atomic rewrites
  liveLastWrite = now;
  writeLiveStatus(RESULTS_DIR, { tool: "eval", tag: TAG, metric: METRIC, difficulty: DIFF, maxMin: +MAXMIN, ...liveState, recent: [...liveState.recent] },
    { onError: (e) => elog.debug(`live status write failed: ${e.message}`) });
}
const intArg = (n, d, min) => {
  const v = +arg(n, String(d));
  if (!Number.isInteger(v) || v < min) fail(`--${n} must be an integer >= ${min}, got ${arg(n, String(d))}`);
  return v;
};
const DIFF = arg("difficulty", "Impossible");
const SEED_LIST = arg("seedList", "").split(",").filter(Boolean).map(Number);
if (SEED_LIST.some((s) => !Number.isInteger(s) || s < 0)) fail(`--seedList entries must be non-negative integers, got ${arg("seedList", "")}`);
const SEEDS = SEED_LIST.length || intArg("seeds", 12, 1);
const MAXMIN = arg("maxMin", "30");
if (!Number.isFinite(+MAXMIN) || +MAXMIN <= 0 || +MAXMIN > 1000) fail(`--maxMin must be in (0,1000], got ${MAXMIN}`);
const JOBS = intArg("jobs", defaultJobs(), 1); // platform layer: CPUs - reserve, OFML_JOBS wins
let SETS;
try { SETS = JSON.parse(arg("sets", "[{}]")); } catch (e) { fail(`--sets is not valid JSON: ${e.message}`); }
if (!Array.isArray(SETS) || SETS.length === 0 || SETS.some((s) => !s || typeof s !== "object" || Array.isArray(s))) {
  fail("--sets must be a non-empty JSON array of objects");
}
const TAG = arg("tag", "eval");
if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(TAG) || TAG.includes("..")) fail(`--tag must be a safe file-name stem, got ${TAG}`);
// Default seed prefix derives from the run tag: repeated runs with the
// same tag reproduce (cache-friendly), different tags draw different
// seeds -> different roulette maps/spawns (anti-overfitting). Pass
// --seedPrefix explicitly to force a specific seed set.
const SEED_PREFIX = arg("seedPrefix", "");
const SEED_PREFIX_RESOLVED = SEED_PREFIX || `${TAG}_`;
const SEED_START = intArg("seedStart", 0, 0);
const EARLY = ["--earlyMin", arg("earlyMin", "0"), "--earlyShare", arg("earlyShare", "0.01")];
for (const [n, v] of [["earlyMin", arg("earlyMin", "0")], ["earlyShare", arg("earlyShare", "0.01")]]) {
  if (!Number.isFinite(+v)) fail(`--${n} must be a finite number, got ${v}`);
}
const EXTRA = arg("extra", "").split(" ").filter(Boolean);
const HOPELESS = process.argv.includes("--hopeless");
const AUDIT = intArg("audit", 4, 0);
const CONTROL = intArg("control", 0, 0);
if (CONTROL >= SETS.length) fail(`--control ${CONTROL} out of range for ${SETS.length} set(s)`);
const METRIC = arg("metric", "phaseFit");
const BATCH = intArg("batch", SEEDS, 1);
const USE_CACHE = !process.argv.includes("--noCache");
const BRANCH = intArg("branchAt", 0, 0);
if (BRANCH > 0 && BRANCH >= +MAXMIN) fail(`--branchAt must be < --maxMin (${MAXMIN}), got ${BRANCH}`);
// Optional wall-clock ceiling per game (ms; 0 = off). A hung child would
// otherwise stall a whole eval forever.
const GAME_TIMEOUT_MS = intArg("timeoutMs", 0, 0);
let BRANCH_SET;
try { BRANCH_SET = JSON.parse(arg("branchSet", "null")) ?? SETS[CONTROL]; } catch (e) { fail(`--branchSet is not valid JSON: ${e.message}`); }
// League mode: --league '[{...},{...}]' (2..16 sets) instead of --sets.
const LEAGUE_JSON = arg("league", "");
let LEAGUE_SETS = null;
if (LEAGUE_JSON) {
  try { LEAGUE_SETS = JSON.parse(LEAGUE_JSON); } catch (e) { fail(`--league is not valid JSON: ${e.message}`); }
  if (!Array.isArray(LEAGUE_SETS) || LEAGUE_SETS.length < 2 || LEAGUE_SETS.length > 16 ||
      LEAGUE_SETS.some((s) => !s || typeof s !== "object" || Array.isArray(s))) {
    fail("--league must be a JSON array of 2..16 param-set objects");
  }
  if (process.argv.includes("--sets")) fail("--league cannot combine with --sets (league sets are the competitors)");
  if (BRANCH > 0) fail("--league cannot combine with --branchAt");
}
const OUT = path.resolve(HERE, "../../results", `eval_${TAG}.jsonl`);
const SNAPS = arg("snapDir", path.resolve(HERE, "../../results/snaps"));
const CACHE = path.resolve(HERE, "../../results/games_cache.jsonl");
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.mkdirSync(path.dirname(CACHE), { recursive: true });

// Hash of the code that decides a game's outcome for the bot/stand-ins.
// Includes EVERY bot source file: the policy is split across
// spawn/attack/economy/diplomacy/navy/nukes.ts, so hashing only
// policy.ts would let edits to those files reuse stale cached games.
const CODE_FILES = [
  ...fs.readdirSync(path.join(HERE, "../bot")).filter((f) => f.endsWith(".ts")).map((f) => path.join(HERE, "../bot", f)),
  path.join(HERE, "BotGame.ts"),
  path.join(HERE, "mockEngine.ts"),
  path.join(HERE, "roulette.ts"),
  path.join(HERE, "StandIn.ts"),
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
// Append FDs held open for the run: one open/write/close per game result
// (appendFileSync) is pure overhead in bulk mock runs. writeSync makes
// each line visible to other readers immediately, as before.
const OUT_FD = fs.openSync(OUT, "a");
const CACHE_FD = USE_CACHE ? fs.openSync(CACHE, "a") : null;
const appendLine = (fd, line) => { if (fd !== null) fs.writeSync(fd, line); };

const cache = new Map();
if (USE_CACHE && fs.existsSync(CACHE)) {
  for (const l of fs.readFileSync(CACHE, "utf8").split("\n")) {
    if (!l) continue;
    // Cache keys start with the current CODE hash; lines from older code
    // revisions can never hit, so skip their JSON.parse entirely.
    if (!l.includes(CODE)) continue;
    try { const o = JSON.parse(l); cache.set(o.k, o.r); } catch { /* torn line */ }
  }
}

// Param-set serialization is recomputed for every (set, seed) game key;
// the set objects are stable for the whole run, so cache by identity.
const sortedCache = new WeakMap();
const sorted = (o) => {
  let hit = sortedCache.get(o);
  if (hit === undefined) {
    hit = JSON.stringify(Object.keys(o).sort().reduce((a, k) => ((a[k] = o[k]), a), {}));
    sortedCache.set(o, hit);
  }
  return hit;
};
const metric = METRICS[METRIC];
if (!metric) throw new Error(`unknown --metric ${METRIC}; one of ${Object.keys(METRICS)}`);

function runGame(p, seed, more) {
  return new Promise((resolve) => {
    const child = spawn(
      process.execPath,
      ["--import", "tsx", GAME_SCRIPT, "--seed", seed, "--difficulty", DIFF,
        "--maxMin", MAXMIN, "--params", JSON.stringify(p), "--fast", ...EARLY, ...gameExtra(EXTRA), ...EVENT_ARGS, ...more],
      gameSpawnOptions(["ignore", "pipe", "pipe"]),
    );
    const chunks = [];
    let outLen = 0, err = "", settled = false;
    const timer = GAME_TIMEOUT_MS > 0 ? setTimeout(() => killChild(child), GAME_TIMEOUT_MS) : null;
    const done = (r) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(r);
    };
    // Chunk list + one join/parse at close (string += per chunk is O(n^2)
    // on chatty children; the 1MB cap behavior is unchanged).
    child.stdout.on("data", (d) => { if (outLen < 1_000_000) { chunks.push(d); outLen += d.length; } });
    child.stderr.on("data", (d) => { if (err.length < 4096) err += d; }); // drained, capped
    child.on("error", (e) => done({ seed, outcome: "error", finalShare: 0, maxShare: 0, error: String(e) }));
    child.on("close", (code) => {
      const out = Buffer.concat(chunks).toString("utf8");
      const line = out.trim().split(/\r?\n/).filter((l) => l.startsWith("{")).pop();
      try { done(JSON.parse(line)); } catch {
        if (err.trim()) elog.warn(`game seed=${seed} failed (exit ${code}): ${err.trim().slice(0, 500)}`);
        done({ seed, outcome: "error", finalShare: 0, maxShare: 0 });
      }
    });
  });
}

const NL = String.fromCharCode(10);
const cutFor = (i) => (HOPELESS && !(AUDIT > 0 && i % AUDIT === 0) ? ["--hopeless"] : []);

async function play(p, seed, i, more = [], si = null) {
  const cut = cutFor(i);
  const key = [CODE, sorted(p), seed, DIFF, MAXMIN, EARLY.join(" "), EXTRA.join(" "), cut.join(""),
    ...more.map((x) => path.basename(String(x)))].join("|");
  if (USE_CACHE && cache.has(key)) {
    const r = { ...cache.get(key), set: p, cached: true };
    appendLine(OUT_FD, JSON.stringify(r) + NL);
    noteLive(r, si);
    return r;
  }
  const r = await runGame(p, seed, [...cut, ...more]);
  if (USE_CACHE && r.outcome !== "error") {
    cache.set(key, r);
    appendLine(CACHE_FD, JSON.stringify({ k: key, r }) + NL);
  }
  r.set = p;
  appendLine(OUT_FD, JSON.stringify(r) + NL);
  noteLive(r, si);
  return r;
}

// Branch snapshots: one per (code, branch set, flags, seed, minute). null = no branch
// (the bot died or was cut before M).
const snapOf = new Map();
async function ensureSnap(i) {
  const seed = `${SEED_PREFIX_RESOLVED}${i}`;
  const h = crypto.createHash("sha1").update([CODE, sorted(BRANCH_SET), DIFF, EARLY.join(" "),
    EXTRA.join(" "), cutFor(i).join("")].join("|")).digest("hex").slice(0, 10);
  const f = path.join(SNAPS, `${h}_${seed}_${BRANCH}.snap`);
  const none = f + ".none";
  if (fs.existsSync(f)) return snapOf.set(i, f);
  if (fs.existsSync(none)) return snapOf.set(i, null);
  fs.mkdirSync(SNAPS, { recursive: true });
  const r = await runGame(BRANCH_SET, seed, [...cutFor(i), "--snapAt", String(BRANCH), "--snapOut", f]);
  if (r.outcome === "snap" && fs.existsSync(f)) snapOf.set(i, f);
  else {
    fs.writeFileSync(none, JSON.stringify(r));
    snapOf.set(i, null);
  }
}

// --- League round-robin (early-exit path; the set-vs-set flow below is
// untouched when --league is absent). ---
async function runLeagueEval() {
  const leagueKey = JSON.stringify(LEAGUE_SETS);
  const perBot = LEAGUE_SETS.map(() => ({ n: 0, win: 0, dead: 0, lost: 0, timeout: 0, sumFinal: 0, sumMax: 0, sumRank: 0, deathSum: 0, deathN: 0 }));
  let errors = 0;
  async function playLeague(seed, i) {
    const key = [CODE, "league:" + leagueKey, seed, DIFF, MAXMIN, EARLY.join(" "), EXTRA.join(" "), cutFor(i).join("")].join("|");
    let r;
    if (USE_CACHE && cache.has(key)) {
      r = { ...cache.get(key), cached: true };
    } else {
      r = await runGame({}, seed, [...cutFor(i), "--league", JSON.stringify(LEAGUE_SETS)]);
      if (USE_CACHE && r.outcome !== "error") {
        cache.set(key, r);
        appendLine(CACHE_FD, JSON.stringify({ k: key, r }) + NL);
      }
    }
    appendLine(OUT_FD, JSON.stringify({ ...r, league: LEAGUE_SETS }) + NL);
    noteLive(r, null);
    if (!Array.isArray(r.placements)) {
      errors++;
      elog.warn(`league seed=${seed}: no placements in result (outcome=${r.outcome})`);
      return;
    }
    for (const pl of r.placements) {
      const b = perBot[pl.index];
      if (!b) continue;
      b.n++;
      if (pl.outcome === "win") b.win++;
      else if (pl.outcome === "dead") b.dead++;
      else if (pl.outcome === "lost") b.lost++;
      else b.timeout++;
      b.sumFinal += pl.finalShare ?? 0;
      b.sumMax += pl.maxShare ?? 0;
      b.sumRank += pl.finalRank ?? 0;
      if (pl.deathMin != null) { b.deathSum += pl.deathMin; b.deathN++; }
    }
  }
  const idxs = SEED_LIST.length ? SEED_LIST : Array.from({ length: SEEDS }, (_, k) => SEED_START + k);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(JOBS, idxs.length) }, async () => {
    while (next < idxs.length) {
      const i = idxs[next++];
      await playLeague(`${SEED_PREFIX_RESOLVED}${i}`, i);
    }
  }));
  if (LIVE) writeLiveStatus(RESULTS_DIR, { tool: "eval", tag: TAG, metric: METRIC, difficulty: DIFF, maxMin: +MAXMIN, done: true, ...liveState, recent: [...liveState.recent] }, { onError: () => {} });
  elog.info(`league done: games=${idxs.length} errors=${errors}`);
  let winner = -1;
  perBot.forEach((b, si) => {
    const n = Math.max(1, b.n);
    console.log(JSON.stringify({
      set: LEAGUE_SETS[si], league: true, n: b.n, games: idxs.length, errors,
      win: b.win, dead: b.dead, lost: b.lost, timeout: b.timeout,
      finalShare: +(b.sumFinal / n).toFixed(3), maxShare: +(b.sumMax / n).toFixed(3),
      avgRank: +(b.sumRank / n).toFixed(2),
      avgDeathMin: b.deathN ? +(b.deathSum / b.deathN).toFixed(1) : null,
    }));
    if (b.n > 0 && (winner < 0 || b.win > perBot[winner].win ||
        (b.win === perBot[winner].win && b.sumRank / b.n < perBot[winner].sumRank / perBot[winner].n))) winner = si;
  });
  console.log(JSON.stringify({ leagueWinner: winner, by: "wins, then avg rank" }));
  process.exit(0);
}
if (LEAGUE_SETS) await runLeagueEval();

const results = []; // { si, i, r }
let alive = SETS.map((_, si) => si);
const verdict = SETS.map(() => "open");

async function pool(n, jobs) {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(JOBS, n) }, async () => {
    while (next < n) await jobs(next++);
  }));
}

async function runBatch(seedIdx) {
  if (BRANCH > 0) {
    await pool(seedIdx.length, (k) => ensureSnap(seedIdx[k]));
    const skipped = seedIdx.filter((i) => !snapOf.get(i));
    if (skipped.length) elog.warn(`[branch] no branch (dead/cut before ${BRANCH}m): seeds ${skipped.join(",")}`);
    seedIdx = seedIdx.filter((i) => snapOf.get(i));
  }
  const more = (i) => (BRANCH > 0 ? ["--fromSnap", snapOf.get(i)] : []);
  const tasks = alive.flatMap((si) => seedIdx.map((i) => ({ si, i })));
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(JOBS, tasks.length) }, async () => {
    while (next < tasks.length) {
      const t = tasks[next++];
      results.push({ si: t.si, i: t.i, r: await play(SETS[t.si], `${SEED_PREFIX_RESOLVED}${t.i}`, t.i, more(t.i), t.si) });
    }
  }));
}

function diffs(si) {
  const by = (s) => new Map(results.filter((x) => x.si === s).map((x) => [x.i, metric(x.r)]));
  const c = by(CONTROL);
  const t = by(si);
  return [...t.keys()].filter((i) => c.has(i)).sort((a, b) => a - b).map((i) => t.get(i) - c.get(i));
}

const ALL_IDX = SEED_LIST.length ? SEED_LIST : Array.from({ length: SEEDS }, (_, k) => SEED_START + k);
for (let b = 0; b < ALL_IDX.length; b += BATCH) {
  const idx = ALL_IDX.slice(b, b + BATCH);
  await runBatch(idx);
  if (SETS.length < 2 || BATCH >= SEEDS) continue;
  for (const si of alive) {
    if (si === CONTROL) continue;
    const s = pairedStats(diffs(si));
    if (s && s.n >= 12 && s.hi < 0) verdict[si] = "dropped";
    else if (s && s.n >= 12 && s.lo > 0) verdict[si] = "better";
  }
  alive = alive.filter((si) => verdict[si] !== "dropped");
  elog.info(`[race] seeds ${ALL_IDX[0]}..${idx[idx.length - 1]}: ` +
    SETS.map((_, si) => `${si}:${verdict[si]}`).join(" "));
  if (alive.every((si) => si === CONTROL || verdict[si] !== "open")) break;
}

if (LIVE) writeLiveStatus(RESULTS_DIR, { tool: "eval", tag: TAG, metric: METRIC, difficulty: DIFF, maxMin: +MAXMIN, done: true, ...liveState, recent: [...liveState.recent] }, { onError: () => {} });
elog.info(`done: played=${liveState.played} wins=${liveState.wins} deaths=${liveState.deaths} timeouts=${liveState.timeouts} errors=${liveState.errors}`);

SETS.forEach((p, si) => {
  const rs = results.filter((x) => x.si === si).map((x) => x.r);
  const n = rs.length;
  if (n === 0) return;
  const cnt = (o) => rs.filter((r) => r.outcome === o).length;
  const avg = (f) => +(rs.reduce((a, r) => a + (f(r) ?? 0), 0) / n).toFixed(3);
  const s = si === CONTROL ? null : pairedStats(diffs(si));
  console.log(JSON.stringify({
    set: p, n, win: cnt("win"), dead: cnt("dead"), timeout: cnt("timeout"), lost: cnt("lost"),
    avgDeathMin: +(rs.filter((r) => r.deathMin != null).reduce((a, r) => a + r.deathMin, 0) / Math.max(1, cnt("dead"))).toFixed(1),
    share10: avg(METRICS.share10), finalShare: avg((r) => r.finalShare), maxShare: avg((r) => r.maxShare),
    avgRank: avg((r) => r.finalRank),
    rankPct: avg((r) => r.finalRank / majors(r)),
    phaseFit: avg(METRICS.phaseFit),
    badCuts: rs.filter((r) => r.outcome === "win" && r.hopelessAt != null).length,
    fit: avg(METRICS.fit),
    cached: rs.filter((r) => r.cached).length,
    ...(si === CONTROL ? { control: true } : { vsControl: { metric: METRIC, ...s,
      verdict: verdict[si] !== "open" ? verdict[si] : s && s.lo > 0 ? "better" : s && s.hi < 0 ? "worse" : "open" } }),
  }));
});
