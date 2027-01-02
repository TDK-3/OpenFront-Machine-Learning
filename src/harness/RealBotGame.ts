// SPDX-License-Identifier: AGPL-3.0-only
/**
 * RealBotGame — headless BotGame on the REAL OpenFront engine (v0.38.2).
 *
 * This file is installed by scripts/setup-engine.mjs as
 * tools/game/tests/bot/BotGame.ts (plus the OFML_REAL_RUNNER marker the
 * delegating src/harness/BotGame.ts keys on). It builds a genuine
 * singleplayer game through the engine's own createGameRunner —
 * same map loader, nation creation, WinCheckExecution and tick loop
 * the shipped client/server use — then seats our BotExecution(s) in
 * the human slot(s):
 *
 *   solo (--autoplay / --bot us):      our bot vs the map's nations
 *   league (--league '[{...},{...}]'): N BotExecutions with distinct
 *                                      param sets in ONE real game
 *                                      (bot-vs-bot self-play training)
 *
 * The loop steps game.executeNextTick() directly: GameRunner's
 * update-packing callback is client-view work the headless trainer
 * doesn't need, and skipping it changes no simulation outcomes.
 * stdout carries exactly one JSON line (the MockResult-shaped result
 * plus `engine: "real"` and, for leagues, per-bot placements);
 * engine console noise is redirected to stderr.
 *
 * --snapAt/--snapOut snapshot via GameRunner.snapshot(); --fromSnap
 * restores and REPLACES the restored bot executions with fresh
 * BotExecutions carrying the requested params (engine snapshots store
 * BotExecution slots as plain NationExecutions — see BotExecution.ts).
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { simpleHash } from "@openfront/engine-lib/Util";
import { createGameRunner, createGameRunnerFromSnapshot } from "@openfront/engine/GameRunner";
import { BotExecution } from "@openfront/engine/execution/bot/BotExecution";
import {
  Difficulty,
  GameMapSize,
  GameMode,
  GameType,
  Nation,
  PlayerType,
} from "@openfront/engine-api/game/GameTypes";
import type { GameID, ClientID, GameStartInfo } from "@openfront/engine-api/Schemas";
import type { MapFiles } from "@openfront/engine-api/game/MapFiles";
import { AUTOPLAY_PARAMS, DEFAULT_PARAMS, mergeParams, type BotParams } from "../bot/params.js";
import { FileEventSink, gameLogStem, writeGameSummary } from "./eventLog.js";
import { log, parseLevel } from "./log.mjs";
import { rouletteLobby } from "./roulette.js";
import type { ViewFeatures } from "../bot/recordViews.js";
import type { MockPlacement, MockResult } from "./mockEngine.js";

const arg = (name: string, def = ""): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : def;
};
const has = (name: string) => process.argv.includes(`--${name}`);

{
  const lvl = arg("logLevel", "");
  const chosen = lvl || (has("verbose") ? "debug" : has("quiet") ? "warn" : "");
  if (chosen) process.env.OFML_LOG_LEVEL = parseLevel(chosen);
}
const blog = log.child("realbotgame");

// stdout is reserved for the final JSON line.
console.log = (...a: unknown[]) => console.error(...a);

const seed = arg("seed", "s1");
const difficultyName = arg("difficulty", "Impossible");
const DIFFICULTIES: Record<string, Difficulty> = {
  Easy: Difficulty.Easy, Medium: Difficulty.Medium,
  Hard: Difficulty.Hard, Impossible: Difficulty.Impossible,
};
const difficulty = DIFFICULTIES[difficultyName];
if (!difficulty) {
  console.error(`[RealBotGame] --difficulty must be Easy|Medium|Hard|Impossible, got ${difficultyName}`);
  process.exit(2);
}
const maxMin = Number(arg("maxMin", "40"));
if (!Number.isFinite(maxMin) || maxMin <= 0 || maxMin > 1000) {
  console.error(`[RealBotGame] --maxMin must be in (0, 1000], got ${arg("maxMin", "40")}`);
  process.exit(2);
}
let mapName = arg("map", "World");
const playersArg = arg("players");
let players = playersArg ? Number(playersArg) : undefined;
if (players !== undefined && (!Number.isInteger(players) || players < 1 || players > 1000)) {
  console.error(`[RealBotGame] --players must be an integer in [1, 1000], got ${playersArg}`);
  process.exit(2);
}
const botsTribes = Number(arg("bots", "25"));
if (!Number.isInteger(botsTribes) || botsTribes < 0 || botsTribes > 400) {
  console.error(`[RealBotGame] --bots must be an integer in [0, 400], got ${arg("bots", "25")}`);
  process.exit(2);
}
const autoplay = has("autoplay");
const botUs = arg("bot", "") === "us";
const roulette = has("roulette");
let compact = has("compact");
const hopeless = has("hopeless");
const earlyMin = Number(arg("earlyMin", "0"));
const earlyShare = Number(arg("earlyShare", "0.01"));
const recordViewsPath = arg("recordViews", "");
const recordEveryMin = Number(arg("recordEveryMin", "1"));
if (!Number.isFinite(recordEveryMin) || recordEveryMin <= 0) {
  console.error(`[RealBotGame] --recordEveryMin must be a finite number > 0, got ${arg("recordEveryMin", "1")}`);
  process.exit(2);
}
// --digestEvery N --digestOut f.jsonl: hash the full tile state and per-player
// stats every N ticks (one JSON line each). Two runs whose digests match tick
// for tick are bit-identical in the state that matters (see docs/research/engine-perf-profile.md).
const digestEvery = Number(arg("digestEvery", "0"));
const digestOut = arg("digestOut", "");
// --native: install native/build/flood_kernel.node (bit-exact floodComponent).
const useNative = has("native");
let nativeCalls = 0;
const snapAt = Number(arg("snapAt", "0"));
const snapOut = arg("snapOut", "");
const fromSnap = arg("fromSnap", "");
const paramsJson = arg("params", "");
const leagueJson = arg("league", "");

// Roulette lobby draw (shared with BotGame.ts via roulette.ts: same
// seed -> same cell in mock and real runs). Explicit --map/--players/
// --compact win over the cell; via BotGame delegation the wrapper has
// already resolved the cell and forwards explicit flags instead.
if (roulette) {
  const r = rouletteLobby(seed);
  mapName = r.map;
  if (players === undefined) players = r.players;
  if (!compact) compact = r.compact;
}

const baseParams: BotParams = autoplay || botUs ? { ...AUTOPLAY_PARAMS } : { ...DEFAULT_PARAMS };
function paramsFromEntry(entry: unknown, index: number): BotParams {
  try {
    const obj = typeof entry === "string" ? JSON.parse(entry) : entry;
    if (!obj || typeof obj !== "object" || Array.isArray(obj)) throw new Error("entry must be an object or JSON object string");
    return mergeParams({ ...AUTOPLAY_PARAMS, ...(obj as Partial<BotParams>) });
  } catch (e) {
    console.error(`[RealBotGame] --league[${index}] invalid: ${(e as Error).message}`);
    process.exit(2);
  }
}
let leagueParams: BotParams[] = [];
if (leagueJson) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(leagueJson);
  } catch (e) {
    console.error(`[RealBotGame] --league must be valid JSON: ${(e as Error).message}`);
    process.exit(2);
  }
  if (!Array.isArray(parsed) || parsed.length < 1 || parsed.length > 16) {
    console.error("[RealBotGame] --league must be a JSON array of 1..16 param sets");
    process.exit(2);
  }
  leagueParams = parsed.map((entry, i) => paramsFromEntry(entry, i));
}
const soloParams: BotParams = paramsJson
  ? mergeParams({ ...(leagueParams[0] ?? baseParams), ...JSON.parse(paramsJson) })
  : (leagueParams[0] ?? baseParams);
if (leagueParams.length) leagueParams[0] = soloParams;
const botParamSets: BotParams[] = leagueParams.length ? leagueParams : [soloParams];
const isLeague = botParamSets.length > 1;

const here = path.dirname(fileURLToPath(import.meta.url));
function findEngineRoot(): string {
  const cands = [
    path.resolve(here, "../.."),
    path.resolve(here, "../../.."),
    path.resolve(process.cwd(), "tools/game"),
    process.cwd(),
  ];
  for (const c of cands) {
    if (fs.existsSync(path.join(c, "resources", "maps"))) return c;
  }
  throw new Error(`cannot locate engine resources/maps near ${here} (run scripts/setup-engine.mjs first)`);
}

function loadMapFiles(engineRoot: string, name: string, size: GameMapSize): MapFiles {
  const mapsDir = path.join(engineRoot, "resources", "maps");
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  const dirs = fs.readdirSync(mapsDir);
  const dir = dirs.find((d) => norm(d) === norm(name)) ?? name.toLowerCase();
  const base = path.join(mapsDir, dir);
  const manifest = JSON.parse(fs.readFileSync(path.join(base, "manifest.json"), "utf8"));
  const read = (f: string) => new Uint8Array(fs.readFileSync(path.join(base, f)));
  const mapId = manifest.id ?? name;
  return size === GameMapSize.Compact
    ? { map: mapId, mapSize: size, manifest, map4xBin: read("map4x.bin"), map16xBin: read("map16x.bin") }
    : { map: mapId, mapSize: size, manifest, mapBin: read("map.bin"), map4xBin: read("map4x.bin") };
}

/** Per-bot placement (shared with the mock league). */
type Placement = MockPlacement;

function errorResult(message: string): MockResult & { engine: string } {
  return {
    seed, outcome: "error", finalShare: 0, maxShare: 0, finalRank: 0, minutes: 0,
    deathMin: null, hopelessAt: null, checkpoints: {},
    lobby: { players: 0, map: mapName, difficulty: difficultyName },
    nations: 0, params: botParamSets[0] ?? baseParams, engine: "real",
    ...(message ? {} : {}),
  } as MockResult & { engine: string };
}

interface DigestSource {
  tileStateBuffer(): Uint16Array;
  ticks(): number;
  players(): Array<{ smallID(): number; troops(): number; gold(): number; isAlive(): boolean; numTilesOwned(): number }>;
}

// SHA-256 over the raw tile-state buffer (owner, fallout, and every other bit)
// plus each player's id, troops, gold, alive flag, and tile count.
function stateDigest(game: DigestSource): string {
  const h = createHash("sha256");
  const buf = game.tileStateBuffer();
  h.update(Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength));
  for (const p of game.players()) {
    h.update(`|${p.smallID()}:${p.troops()}:${p.gold()}:${p.isAlive() ? 1 : 0}:${p.numTilesOwned()}`);
  }
  return h.digest("hex");
}

async function main(): Promise<void> {
  const engineRoot = findEngineRoot();
  if (useNative) {
    const addon = path.resolve(engineRoot, "..", "..", "native", "build", "flood_kernel.node");
    if (!fs.existsSync(addon)) throw new Error(`--native: ${addon} missing; run: node native/build.mjs`);
    const nativeMod = createRequire(import.meta.url)(addon) as { floodComponent: (...a: unknown[]) => number };
    // Count engine calls into the kernel so a run can prove it used the native path.
    nativeCalls = 0;
    (globalThis as { __OFML_NATIVE__?: unknown }).__OFML_NATIVE__ = {
      floodComponent: (...a: unknown[]) => {
        nativeCalls++;
        return nativeMod.floodComponent(...a);
      },
    };
  }
  if (digestEvery > 0 && digestOut) fs.writeFileSync(digestOut, "");
  const mapFiles = loadMapFiles(engineRoot, mapName, compact ? GameMapSize.Compact : GameMapSize.Normal);
  const gameID = `ofml-${(simpleHash(seed) >>> 0).toString(36)}-${seed.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 32)}`;
  const gameStart: GameStartInfo = {
    gameID: gameID as GameID,
    lobbyCreatedAt: 0,
    listed: false,
    config: {
      gameMap: mapFiles.map,
      gameMapSize: mapFiles.mapSize,
      difficulty,
      gameType: GameType.Singleplayer,
      gameMode: GameMode.FFA,
      nations: players ?? "default",
      bots: botsTribes,
      donateGold: false,
      donateTroops: false,
      infiniteGold: false,
      infiniteTroops: false,
      instantBuild: false,
      randomSpawn: false,
      // --overtime: the public FFA playlist default (MapPlaylist: overtime
      // enabled from 25 min). The win bar (80% of non-fallout land) then
      // drops 2 points/min, so a smaller leader can win late. Opt-in so
      // existing evals keep the engine default (bar never drops).
      ...(has("overtime") ? { overtime: { enabled: true, startMinutes: Number(arg("overtimeStart", "25")) } } : {}),
    },
    players: botParamSets.map((_, i) => ({
      username: `OFML-${i + 1}`,
      clientID: `ofml-client-${i + 1}` as ClientID,
      clanTag: null,
      isLobbyCreator: i === 0,
    })),
  } as GameStartInfo;

  const runner = fromSnap
    ? await createGameRunnerFromSnapshot(gameStart, new Uint8Array(fs.readFileSync(fromSnap)), undefined, mapFiles, () => {})
    : await createGameRunner(gameStart, undefined, mapFiles, () => {});
  const game = runner.game;

  // players() is alive-only; seat bots from allPlayers() (pre-spawn humans included).
  const humans = game.allPlayers().filter((p: any) => p.type() === PlayerType.Human);
  if (humans.length < botParamSets.length) {
    throw new Error(`expected ${botParamSets.length} human slots, engine created ${humans.length}`);
  }

  if (recordViewsPath) {
    try { fs.mkdirSync(path.dirname(path.resolve(recordViewsPath)), { recursive: true }); } catch { /* optional instrumentation */ }
  }
  const eventLogEnabled = !has("noEventLog") && process.env.OFML_EVENT_LOG !== "0";
  const logsDir = path.resolve(arg("logDir", path.join(engineRoot, "..", "results", "logs")));
  const stem = gameLogStem(seed);
  const sinks: FileEventSink[] = [];
  const botExecs: BotExecution[] = [];

  if (fromSnap) {
    // Restored bot slots come back as plain NationExecutions; swap in
    // fresh BotExecutions with this run's params (see header).
    for (const exec of [...game.executions()]) {
      const pid = (exec as unknown as { playerID?: () => string }).playerID?.();
      if (pid && humans.some((h: any) => h.id() === pid)) {
        try { game.removeExecution(exec); } catch { /* already gone */ }
      }
    }
  }
  botParamSets.forEach((params, i) => {
    const actor = isLeague ? `league-${i}` : "us";
    let sink: FileEventSink | undefined;
    if (eventLogEnabled) {
      sink = new FileEventSink(path.join(logsDir, isLeague ? `${stem}-bot${i}.events.jsonl` : `${stem}.events.jsonl`));
      sinks.push(sink);
    }
    const exec = new BotExecution(`${gameID}:bot${i}`, new Nation(undefined, humans[i].info()), params, {
      events: sink, actor, nationFallback: !isLeague && has("nationFallback"),
      // --recordViews: sampled features -> JSONL ({seed, engine, actor, ...})
      recordView: recordViewsPath
        ? (f: ViewFeatures) => { try { fs.appendFileSync(recordViewsPath, JSON.stringify({ seed, engine: "real-v0.38.2", actor, ...f }) + "\n"); } catch { /* optional instrumentation */ } }
        : undefined,
      recordEveryTicks: Math.max(1, Math.round(recordEveryMin * 600)),
    });
    botExecs.push(exec);
    game.addExecution(exec);
  });

  const track = botParamSets.map(() => ({ maxShare: 0, deathMin: null as number | null, rank: 0 }));
  const totalLand = Math.max(1, game.totalLandTiles());
  const shareOf = (idx: number) => Math.min(1, (humans[idx]?.numTilesOwned() ?? 0) / totalLand);
  for (const s of sinks) {
    try { s.record({ minute: 0, tick: 0, type: "game.start", actor: "system", details: { seed, map: mapName, difficulty: difficultyName, engine: "real-v0.38.2", league: isLeague } }); } catch { /* optional */ }
  }

  blog.info(`real engine start seed=${seed} map=${mapName} size=${compact ? "Compact" : "Normal"} diff=${difficultyName} bots=${botParamSets.length}${isLeague ? " (league)" : ""} nations=${players ?? "default"} maxMin=${maxMin} overtime=${has("overtime") ? `on@${arg("overtimeStart", "25")}` : "off"}`);

  const maxTicks = Math.floor(maxMin * 600);
  const checkpoints: MockResult["checkpoints"] = {};
  let outcome: MockResult["outcome"] = "timeout";
  let hopelessAt: number | null = null;
  let ticks = 0;
  let winnerId: string | null = null;

  for (; ticks < maxTicks; ticks++) {
    game.executeNextTick();
    const t = game.ticks();
    if (digestEvery > 0 && t % digestEvery === 0) {
      const line = JSON.stringify({ tick: t, sha: stateDigest(game as unknown as DigestSource) });
      if (digestOut) fs.appendFileSync(digestOut, line + "\n");
    }
    const minute = t / 600;
    let allBotsDead = true;
    for (let i = 0; i < humans.length; i++) {
      const h = humans[i];
      track[i].maxShare = Math.max(track[i].maxShare, shareOf(i));
      if (h.hasSpawned() && !h.isAlive()) {
        if (track[i].deathMin === null) track[i].deathMin = minute;
      } else {
        allBotsDead = false;
      }
    }
    for (const cp of [5, 10, 15, 20, 30]) {
      const key = `${cp}m`;
      if (minute >= cp && !checkpoints[key]) {
        // One players() pass for (leader tiles, bot0 rank) — was two
        // passes plus a division per player for the leader share.
        // (Max share == maxTiles/totalLand: same denominator preserves max.)
        const myTiles = humans[0]?.numTilesOwned() ?? 0;
        let leadTiles = 0;
        let rank = 1;
        for (const p of game.players()) {
          const tiles = p.numTilesOwned();
          if (tiles > leadTiles) leadTiles = tiles;
          if (tiles > myTiles) rank++;
        }
        checkpoints[key] = { share: Math.min(1, myTiles / totalLand), rank, L: leadTiles / totalLand };
      }
    }
    const winner = game.getWinner();
    if (winner) {
      winnerId = (winner as unknown as { id?: () => string }).id?.() ?? null;
      outcome = winnerId === humans[0].id() ? "win" : humans[0].isAlive() ? "lost" : "dead";
      ticks++;
      break;
    }
    if (snapAt > 0 && minute >= snapAt) {
      outcome = "snap";
      ticks++;
      break;
    }
    if (hopeless && earlyMin > 0 && minute >= earlyMin && shareOf(0) < earlyShare) {
      hopelessAt = minute;
      outcome = "lost";
      ticks++;
      break;
    }
    if (!isLeague && humans[0].hasSpawned() && !humans[0].isAlive()) {
      outcome = "dead";
      ticks++;
      break;
    }
    if (isLeague && allBotsDead && humans.every((h: any) => h.hasSpawned())) {
      outcome = "dead";
      ticks++;
      break;
    }
    if (t % 3000 === 0 && t > 0) blog.debug(`tick=${t} minute=${minute.toFixed(1)} bot0Share=${shareOf(0).toFixed(3)}`);
  }

  const minutes = ticks / 600;
  if (outcome === "snap" && snapOut) {
    fs.writeFileSync(snapOut, runner.snapshot("ofml-real-v0.38.2"));
    blog.info(`snapshot written: ${snapOut} (${minutes.toFixed(1)} min)`);
  }
  {
    // Final ranks for all bots in one players() pass (was one full
    // players() scan per bot via rankOf).
    const botTiles = humans.map((h: any) => h.numTilesOwned() ?? 0);
    const ranks = botTiles.map(() => 1);
    for (const p of game.players()) {
      const tiles = p.numTilesOwned();
      for (let i = 0; i < botTiles.length; i++) if (tiles > botTiles[i]) ranks[i]++;
    }
    for (let i = 0; i < humans.length; i++) track[i].rank = ranks[i];
  }

  const placements: Placement[] = botParamSets.map((_, i) => ({
    index: i,
    actor: isLeague ? `league-${i}` : "us",
    outcome: winnerId ? (winnerId === humans[i].id() ? "win" : humans[i].isAlive() ? "lost" : "dead") : track[i].deathMin !== null ? "dead" : "timeout",
    finalShare: shareOf(i),
    maxShare: track[i].maxShare,
    finalRank: track[i].rank,
    deathMin: track[i].deathMin,
  }));

  for (const s of sinks) {
    try { s.record({ minute: minutes, tick: ticks, type: "game.end", actor: "system", details: { outcome, winnerId } }); } catch { /* optional */ }
  }

  const result: MockResult & { engine: string } = {
    seed,
    outcome,
    finalShare: shareOf(0),
    maxShare: track[0].maxShare,
    finalRank: track[0].rank,
    minutes,
    deathMin: track[0].deathMin,
    hopelessAt,
    checkpoints,
    lobby: { players: game.allPlayers().length, map: mapName, difficulty: difficultyName },
    nations: game.nations().length,
    params: botParamSets[0],
    engine: "real-v0.38.2",
    ...(isLeague ? { placements } : {}),
  };

  if (sinks[0]) {
    try {
      writeGameSummary(logsDir, stem, result, sinks[0]);
    } catch (e) {
      blog.warn(`summary write failed: ${(e as Error).message}`);
    }
  }
  if (useNative) process.stderr.write(`[RealBotGame] native floodComponent calls=${nativeCalls}\n`);
  process.stdout.write(JSON.stringify(result) + "\n");
}

main().catch((e) => {
  blog.error(`real game failed: ${(e as Error).message}`);
  try {
    process.stdout.write(JSON.stringify(errorResult((e as Error).message)) + "\n");
  } catch { /* stdout gone */ }
  process.exit(1);
});
