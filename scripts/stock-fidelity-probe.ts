// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Stock-fidelity probe (core-game 1:1 audit tool; see
 * docs/research/core-fidelity-audit-2027-01-01.md).
 *
 * This script imports ONLY stock engine APIs (createGameRunner /
 * createGameRunnerFromSnapshot) — never the bot. Copy the identical file
 * into a pristine v0.38.2 checkout and into tools/game (setup-applied),
 * then run the same args in each tree:
 *
 *   cp scripts/stock-fidelity-probe.ts <tree>/stockprobe.ts
 *   (cd <tree> && node --import tsx stockprobe.ts --seed stockA \
 *     --map Oceania --compact --players 100 --bots 25 \
 *     --difficulty Medium --maxMin 6)
 *
 * Output is one JSON line: per-minute SHA-256 fingerprints over every
 * player's id/smallID/type/tiles/troops/gold/alive/spawned/unit counts
 * plus the ordered execution-class list, and a final snapshot hash.
 * Identical hashes => identical stock trajectory. Supports --snapOut /
 * --fromSnap for cross-tree snapshot-compat checks.
 */
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { simpleHash } from "@openfront/engine-lib/Util";
import { createGameRunner, createGameRunnerFromSnapshot } from "@openfront/engine/GameRunner";
import { Difficulty, GameMapSize, GameMode, GameType, UnitType } from "@openfront/engine-api/game/GameTypes";
console.log = (...a: unknown[]) => console.error(...a);
const arg = (n: string, d = ""): string => { const i = process.argv.indexOf(`--${n}`); return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : d; };
const has = (n: string) => process.argv.includes(`--${n}`);
const seed = arg("seed", "stockA");
const mapName = arg("map", "Oceania");
const compact = has("compact");
const playersArg = arg("players");
const players = playersArg ? Number(playersArg) : undefined;
const botsTribes = Number(arg("bots", "25"));
const maxMin = Number(arg("maxMin", "6"));
const DIFF: Record<string, Difficulty> = { Easy: Difficulty.Easy, Medium: Difficulty.Medium, Hard: Difficulty.Hard, Impossible: Difficulty.Impossible };
const difficulty = DIFF[arg("difficulty", "Medium")] ?? Difficulty.Medium;
const engineRoot = process.cwd();
function loadMapFiles(name: string, size: GameMapSize): any {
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
const UNIT_TYPES: number[] = (Object.values(UnitType) as unknown[]).filter((v): v is number => typeof v === "number");
function fingerprint(game: any, label: string): string {
  const h = createHash("sha256");
  const execs = (game.executions() as any[]).map((e) => e.constructor.name);
  h.update(label + "|execs=" + JSON.stringify(execs) + "\n");
  for (const p of game.allPlayers() as any[]) {
    let uc = "";
    for (const ut of UNIT_TYPES) { try { uc += ":" + (p.units(ut)?.length ?? 0); } catch { uc += ":?"; } }
    h.update(JSON.stringify([p.id(), p.smallID(), p.type(), p.numTilesOwned(), p.troops(), p.gold(), p.isAlive(), p.hasSpawned(), uc], (_k, v) => typeof v === "bigint" ? v.toString() + "n" : v) + "\n");
  }
  return h.digest("hex");
}
async function main(): Promise<void> {
  const mapFiles = loadMapFiles(mapName, compact ? GameMapSize.Compact : GameMapSize.Normal);
  const gameID = `ofml-${(simpleHash(seed) >>> 0).toString(36)}-${seed.replace(/[^A-Za-z0-9_-]/g, "_").slice(0, 32)}`;
  const gameStart: any = {
    gameID, lobbyCreatedAt: 0, listed: false,
    config: {
      gameMap: mapFiles.map, gameMapSize: mapFiles.mapSize, difficulty,
      gameType: GameType.Singleplayer, gameMode: GameMode.FFA,
      nations: players ?? "default", bots: botsTribes,
      donateGold: false, donateTroops: false, infiniteGold: false,
      infiniteTroops: false, instantBuild: false, randomSpawn: false,
    },
    players: [{ username: "STOCK-1", clientID: "stock-client-1", clanTag: null, isLobbyCreator: true }],
  };
  const fromSnap = arg("fromSnap", "");
  const runner: any = fromSnap
    ? await createGameRunnerFromSnapshot(gameStart, new Uint8Array(fs.readFileSync(fromSnap)), undefined, mapFiles, () => {})
    : await createGameRunner(gameStart, undefined, mapFiles, () => {});
  const game: any = runner.game;
  const hashes: Record<string, string> = {};
  hashes["t0"] = fingerprint(game, "t0");
  const maxTicks = Math.floor(maxMin * 600);
  let ticks = 0; let winnerId: string | null = null;
  for (; ticks < maxTicks; ticks++) {
    game.executeNextTick();
    const t = game.ticks();
    if (t % 600 === 0) hashes[`${t / 600}m`] = fingerprint(game, `${t / 600}m`);
    const w = game.getWinner?.();
    if (w) { winnerId = w.id?.() ?? null; ticks++; break; }
  }
  const snapBytes: Uint8Array = runner.snapshot();
  const snapOut = arg("snapOut", "");
  if (snapOut) fs.writeFileSync(snapOut, snapBytes);
  const snapshotHash = createHash("sha256").update(snapBytes).digest("hex");
  const playersArr = game.allPlayers() as any[];
  const result = {
    seed, map: mapName, compact, players: players ?? "default", botsTribes, difficulty: arg("difficulty", "Medium"),
    ticks, minutes: ticks / 600, winnerId,
    counts: { all: playersArr.length, alive: playersArr.filter((p) => p.isAlive()).length, nations: (game.nations() as any[]).length },
    snapshotHash, snapshotLen: snapBytes.length,
    execNamesAtEnd: (game.executions() as any[]).map((e) => e.constructor.name),
    hashes,
  };
  process.stdout.write(JSON.stringify(result) + "\n");
}
main().catch((e) => { console.error(`stockprobe failed: ${(e as Error).message}`); process.exit(1); });
