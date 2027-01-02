// SPDX-License-Identifier: AGPL-3.0-only
/**
 * BotGame — headless single-game runner (CLI).
 *
 *   npx tsx src/harness/BotGame.ts --seed s1 --difficulty Impossible \
 *     [--params '{"trigger":0.55,...}'] [--maxMin 40] [--map World] \
 *     [--players 30] [--fast] [--roulette] [--bot us] [--autoplay] \
 *     [--hopeless --earlyMin 10 --earlyShare 0.01] \
 *     [--snapAt 20 --snapOut game.snap] [--fromSnap game.snap] \
 *     [--logLevel debug|info|warn|error|off] [--verbose|--quiet] \
 *     [--noEventLog] [--logDir results/logs]
 *
 * Logging (docs/12-logging-dashboard.md): leveled logs go to stderr
 * (OFML_LOG_LEVEL; --verbose=debug, --quiet=warn). Per-game event
 * streams + end-of-game summaries (aggression + win/loss analysis) are
 * written under results/logs/ unless --noEventLog / OFML_EVENT_LOG=0.
 * Eval/Tune pass --noEventLog by default (bulk runs keep only JSONL).
 *
 * Prints ONE JSON line (the result) on stdout — Eval.mjs / Tune.mjs parse
 * the last line starting with "{". All diagnostics go to stderr.
 *
 * Modes:
 *  - default: local game vs bots on the mock engine. Delegates to a
 *    real-engine runner only if one is installed + marker-flagged
 *    (tools/game/tests/bot/OFML_REAL_RUNNER; see docs/09-roadmap.md).
 *  - --roulette: online-FFA lobby mode: (map, players, compact) drawn from
 *    the online 30+ FFA mix by seed (config/training.online-ffa.json).
 *    --bot us: our bot plays the human slot; everyone else is a StandIn
 *    (Impossible Nation AI through a human view). See StandIn.ts.
 *  - --autoplay: the bot plays the human slot in a solo game.
 *  - --hopeless: stop hopeless games early (they count as losses; audit
 *    runs keep every K-th seed uncut — see Eval.mjs --audit).
 *  - --snapAt/--fromSnap: branching — play to minute M, snapshot, resume
 *    with different params (removes early-game noise from late tests).
 *
 * Flag names mirror the reference harness (Deeznull2/openfront-bot,
 * bot/harness/BotGame.ts) so Eval/Tune invocations are interchangeable.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { AUTOPLAY_PARAMS, DEFAULT_PARAMS, mergeParams, type BotParams } from "../bot/params.js";
// Mock engine + event sinks are imported DYNAMICALLY on the mock paths
// only (below, after real-engine delegation): the wrapper process
// delegates most real games, and statically importing the whole mock
// engine + bot brain cost ~0.5s of tsx startup on every such game.
import { log, parseLevel } from "./log.mjs";
import { rouletteLobby } from "./roulette.js";

const arg = (name: string, def = ""): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : def;
};
const has = (name: string) => process.argv.includes(`--${name}`);

// Verbosity: explicit flag wins, then --verbose/--quiet, then env.
{
  const lvl = arg("logLevel", "");
  const chosen = lvl || (has("verbose") ? "debug" : has("quiet") ? "warn" : "");
  if (chosen) process.env.OFML_LOG_LEVEL = parseLevel(chosen);
}
const blog = log.child("botgame");

const seed = arg("seed", "s1");
const difficulty = arg("difficulty", "Impossible");
const maxMin = Number(arg("maxMin", "40"));
if (!Number.isFinite(maxMin) || maxMin <= 0 || maxMin > 1000) {
  console.error(`[BotGame] --maxMin must be in (0, 1000], got ${arg("maxMin", "40")}`);
  process.exit(2);
}
const map = arg("map", "World");
const playersRaw = arg("players");
const players = playersRaw ? Number(playersRaw) : undefined;
if (players !== undefined && (!Number.isInteger(players) || players < 2 || players > 1000)) {
  console.error(`[BotGame] --players must be an integer in [2, 1000], got ${playersRaw}`);
  process.exit(2);
}
const paramsJson = arg("params", "");
const roulette = has("roulette");
const autoplay = has("autoplay");
const botUs = arg("bot", "") === "us";
const hopeless = has("hopeless");
const earlyMin = Number(arg("earlyMin", "0"));
const earlyShare = Number(arg("earlyShare", "0.01"));
if (!Number.isFinite(earlyMin) || earlyMin < 0) {
  console.error(`[BotGame] --earlyMin must be a finite number >= 0, got ${arg("earlyMin", "0")}`);
  process.exit(2);
}
if (!Number.isFinite(earlyShare) || earlyShare < 0 || earlyShare > 1) {
  console.error(`[BotGame] --earlyShare must be in [0,1], got ${arg("earlyShare", "0.01")}`);
  process.exit(2);
}
const recordViewsPath = arg("recordViews", "");
const recordEveryMin = Number(arg("recordEveryMin", "1"));
if (!Number.isFinite(recordEveryMin) || recordEveryMin <= 0) {
  console.error(`[BotGame] --recordEveryMin must be a finite number > 0, got ${arg("recordEveryMin", "1")}`);
  process.exit(2);
}
const snapAt = Number(arg("snapAt", "0"));
if (!Number.isFinite(snapAt) || snapAt < 0 || snapAt >= maxMin) {
  console.error(`[BotGame] --snapAt must be in [0, maxMin), got ${arg("snapAt", "0")}`);
  process.exit(2);
}
const snapOut = arg("snapOut", "");
const fromSnap = arg("fromSnap", "");

// Roulette: draw (map, players, compact) from config/ffa_cells.json
// (synthetic engine-map mix, scripts/generate-ffa-cells.mjs) by seed;
// inline-table fallback inside src/harness/roulette.ts.
let lobbyMap = map;
let lobbyPlayers = players;
let lobbyCompact = has("compact");
if (roulette) {
  const r = rouletteLobby(seed);
  lobbyMap = r.map;
  lobbyPlayers = r.players;
  lobbyCompact = lobbyCompact || r.compact;
}

// --league: bot-vs-bot param sets. The real runner seats real
// BotExecutions; without an engine checkout the mock engine runs its
// multi-policy league (fast agent-diversity sweeps; mock fidelity
// caveat applies). Single-set leagues use the solo path.
const leagueJson = arg("league", "");
let leagueSets: unknown[] = [];
if (leagueJson) {
  try {
    const parsed: unknown = JSON.parse(leagueJson);
    if (!Array.isArray(parsed) || parsed.length < 1 || parsed.length > 16) throw new Error("must be a JSON array of 1..16 param sets");
    leagueSets = parsed;
  } catch (e) {
    console.error(`[BotGame] invalid --league: ${(e as Error).message}`);
    process.exit(2);
  }
}

let params: BotParams = { ...DEFAULT_PARAMS };
if (autoplay || botUs) params = { ...AUTOPLAY_PARAMS };
if (leagueSets.length) {
  // Mock fallback uses set 0 as the single-bot params (real runner gets all).
  try {
    const first = leagueSets[0];
    const obj = typeof first === "string" ? JSON.parse(first) : first;
    if (obj && typeof obj === "object") params = mergeParams({ ...params, ...(obj as Partial<BotParams>) });
  } catch (e) {
    console.error(`[BotGame] invalid --league[0]: ${(e as Error).message}`);
    process.exit(2);
  }
}
if (paramsJson) {
  try {
    params = mergeParams({ ...params, ...JSON.parse(paramsJson) });
  } catch (e) {
    console.error(`[BotGame] invalid --params: ${(e as Error).message}`);
    process.exit(2);
  }
}

if (fromSnap && !fs.existsSync(fromSnap)) {
  console.error(`[BotGame] snapshot not found: ${fromSnap}`);
  process.exit(2);
}
if ((snapAt > 0 || fromSnap) && !has("fast")) {
  console.error("[BotGame] --snapAt/--fromSnap need --fast (headless stepping)");
  process.exit(2);
}

// Real-engine delegation: setup-engine.mjs copies THIS (mock) BotGame into
// tools/game/tests/bot/, so mere existence of that file must NOT trigger
// delegation (it would recurse into a mock copy with missing imports).
// Delegation only fires when a genuine real-engine runner is installed,
// marked by the OFML_REAL_RUNNER marker file next to it (see
// docs/09-roadmap.md — porting a real runner is future work; the adapter
// BotExecution.ts is the piece meant to run in the real engine).
// Set OFML_USE_MOCK=1 to force the mock engine.
const here = path.dirname(fileURLToPath(import.meta.url));
const realEngine = path.resolve(here, "../../tools/game/tests/bot/BotGame.ts");
const realMarker = path.resolve(here, "../../tools/game/tests/bot/OFML_REAL_RUNNER");
if (fs.existsSync(realEngine) && fs.existsSync(realMarker) && process.env.OFML_USE_MOCK !== "1") {
  const fwd = [
    "--seed", seed, "--difficulty", difficulty, "--maxMin", String(maxMin),
    "--map", lobbyMap,
    ...(lobbyPlayers !== undefined ? ["--players", String(lobbyPlayers)] : []),
    ...(lobbyCompact ? ["--compact"] : []),
    ...(has("nationFallback") ? ["--nationFallback"] : []),
    ...(leagueJson ? ["--league", leagueJson] : []),
    ...(has("bots") ? ["--bots", arg("bots", "25")] : []),
    "--params", paramsJson || "{}",
    "--logDir", path.resolve(here, "../../results/logs"),
    ...(has("noEventLog") ? ["--noEventLog"] : []),
    "--fast",
    ...(has("native") ? ["--native"] : []),
    // Without these the real runner keeps the engine default (overtime off), so
    // every wrapper-launched --overtime eval silently ran with the 80% win bar.
    ...(has("overtime") ? ["--overtime"] : []),
    ...(arg("overtimeStart", "") !== "" ? ["--overtimeStart", arg("overtimeStart", "25")] : []),
    ...(arg("digestEvery", "0") !== "0" ? ["--digestEvery", arg("digestEvery", "0"), "--digestOut", path.resolve(arg("digestOut", "digest.jsonl"))] : []),
    // --roulette is resolved above into --map/--players/--compact and
    // deliberately NOT forwarded: one draw, no double-divergence risk.
    ...(botUs ? ["--bot", "us"] : []),
    ...(autoplay ? ["--autoplay"] : []),
    ...(hopeless ? ["--hopeless"] : []),
    ...(earlyMin ? ["--earlyMin", String(earlyMin)] : []),
    ...(earlyShare !== 0.01 ? ["--earlyShare", String(earlyShare)] : []),
    ...(recordViewsPath ? ["--recordViews", path.resolve(recordViewsPath), "--recordEveryMin", String(recordEveryMin)] : []),
    ...(snapAt > 0 ? ["--snapAt", String(snapAt)] : []),
    ...(snapOut ? ["--snapOut", snapOut] : []),
    ...(fromSnap ? ["--fromSnap", fromSnap] : []),
    ...(process.env.OFML_LOG_LEVEL ? ["--logLevel", process.env.OFML_LOG_LEVEL] : []),
  ];
  const r = spawnSync(process.execPath, ["--import", "tsx", realEngine, ...fwd], {
    // windowsHide: no-op on POSIX, stops console flashes on Windows (docs/11-platforms.md)
    stdio: "inherit", cwd: path.resolve(here, "../../tools/game"), windowsHide: true,
  });
  process.exit(r.status ?? 1);
}

// Sampled-view recorder (--recordViews): appends one flat JSONL row per
// sample ({seed, engine, bot?, ...features}); outcomes join by seed in
// tools/analysis/proxy_fit.py --views. Append failures are never fatal.
if (recordViewsPath) {
  try { fs.mkdirSync(path.dirname(path.resolve(recordViewsPath)), { recursive: true }); } catch { /* optional instrumentation */ }
}
const mockRecordView = recordViewsPath
  ? (f: import("../bot/recordViews.js").ViewFeatures, botIndex?: number) => {
      try {
        fs.appendFileSync(recordViewsPath, JSON.stringify({ seed, engine: "mock", ...(botIndex !== undefined ? { bot: botIndex } : {}), ...f }) + "\n");
      } catch { /* recording is optional instrumentation */ }
    }
  : undefined;
const mockRecordEveryTicks = Math.max(1, Math.round(recordEveryMin * 600));

const { runMockGame, runMockLeague } = await import("./mockEngine.js");
const { DemuxEventSink, FileEventSink, gameLogStem, writeGameSummary } = await import("./eventLog.js");

// Mock-engine league (no real runner installed): N policy bots in one
// mock game, per-bot event files + summaries, placements in the result.
if (leagueSets.length > 1) {
  const base = autoplay || botUs ? { ...AUTOPLAY_PARAMS } : { ...DEFAULT_PARAMS };
  let paramsOverlay: Record<string, unknown> = {};
  if (paramsJson) { try { paramsOverlay = JSON.parse(paramsJson) as Record<string, unknown>; } catch { /* validated above */ } }
  const leagueParams = leagueSets.map((entry, i) => {
    let obj: Record<string, unknown> = {};
    try { const parsed = typeof entry === "string" ? JSON.parse(entry) : entry; if (parsed && typeof parsed === "object") obj = parsed as Record<string, unknown>; }
    catch (e) { console.error(`[BotGame] invalid --league[${i}]: ${(e as Error).message}`); process.exit(2); }
    return mergeParams({ ...base, ...obj, ...(i === 0 ? paramsOverlay : {}) } as Partial<BotParams>);
  });
  const lgEnabled = !has("noEventLog") && process.env.OFML_EVENT_LOG !== "0";
  const lgDir = arg("logDir", path.resolve(here, "../../results/logs"));
  let lgStem = "";
  let lgSinks: InstanceType<typeof FileEventSink>[] = [];
  let lgEvents: InstanceType<typeof DemuxEventSink> | undefined;
  if (lgEnabled) {
    lgStem = gameLogStem(seed);
    lgSinks = leagueParams.map((_, i) => new FileEventSink(path.join(lgDir, `${lgStem}-bot${i}.events.jsonl`)));
    lgEvents = new DemuxEventSink(lgSinks);
  }
  blog.info(`league start seed=${seed} diff=${difficulty} maxMin=${maxMin} bots=${leagueParams.length} engine=mock events=${lgEnabled}`);
  const lgResult = runMockLeague(seed, leagueParams, maxMin, {
    difficulty, map: lobbyMap, players: lobbyPlayers, events: lgEvents,
    recordView: mockRecordView, recordEveryTicks: mockRecordEveryTicks,
  });
  if (lgEnabled && lgResult.placements) {
    for (const pl of lgResult.placements) {
      try {
        writeGameSummary(lgDir, `${lgStem}-bot${pl.index}`, {
          ...lgResult, outcome: pl.outcome, finalShare: pl.finalShare, maxShare: pl.maxShare,
          finalRank: pl.finalRank, deathMin: pl.deathMin, checkpoints: pl.index === 0 ? lgResult.checkpoints : {},
        }, lgSinks[pl.index]);
      } catch (e) { blog.warn(`league summary bot${pl.index} failed: ${(e as Error).message}`); }
    }
  }
  console.log(JSON.stringify(lgResult));
  process.exit(0);
}
if (fromSnap) {
  // The mock engine cannot resume a snapshot; it replays from tick 0 with
  // the given params. Branching semantics require the real engine runner.
  blog.warn("mock engine ignores --fromSnap (replays from scratch); branching needs the real engine");
}

const eventLogEnabled = !has("noEventLog") && process.env.OFML_EVENT_LOG !== "0";
const logsDir = arg("logDir", path.resolve(here, "../../results/logs"));
let sink: InstanceType<typeof FileEventSink> | undefined;
let stem = "";
if (eventLogEnabled) {
  stem = gameLogStem(seed);
  sink = new FileEventSink(path.join(logsDir, `${stem}.events.jsonl`));
}
blog.info(`start seed=${seed} diff=${difficulty} maxMin=${maxMin} players=${lobbyPlayers ?? "default"} roulette=${roulette} autoplay=${autoplay} events=${eventLogEnabled}`);
blog.debug("params", params);
const result = runMockGame(seed, params, maxMin, {
  difficulty, map: lobbyMap, players: lobbyPlayers, recordView: mockRecordView, recordEveryTicks: mockRecordEveryTicks,
  hopeless, earlyMin, earlyShare,
  snapAt: snapAt > 0 ? snapAt : undefined, snapOut: snapOut || undefined,
  events: sink,
});
if (sink) {
  try {
    writeGameSummary(logsDir, stem, result, sink);
  } catch (e) {
    blog.warn(`summary write failed: ${(e as Error).message}`);
  }
}

// Single JSON line on stdout (Eval/Tune parse the last "{" line).
console.log(JSON.stringify(result));
