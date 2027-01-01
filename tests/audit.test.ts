// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Regression tests for the functional/safety/efficiency audit
 * (docs/10-pr-standard.md). Each test pins a bug class that was found and
 * fixed: params validation holes, per-tick troop overspend, ignored
 * diplomacy flags, unreachable economy branches, tick-gating, adapter
 * crashes on dead targets, mock paired-comparison purity, stats
 * double-counting, and CLI boundary validation.
 *
 * Keep these fast: no full games over a few minutes, no network.
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { DEFAULT_PARAMS, mergeParams, paramsFromJSON } from "../src/bot/params.js";
import { decideDiplomacy, lapseStrikeTarget } from "../src/bot/diplomacy.js";
import { decideBuild } from "../src/bot/economy.js";
import { decideBoats, pirateDecision } from "../src/bot/navy.js";
import { decideNukes } from "../src/bot/nukes.js";
import { scoreTargets } from "../src/bot/attack.js";
import { chooseSpawn } from "../src/bot/spawn.js";
import { BotPolicy } from "../src/bot/policy.js";
import { buildGameView, BotExecution, resolveTeamRingTile } from "../src/bot/BotExecution.js";
import { MockEngine, MAX_MOCK_PLAYERS, runMockGame } from "../src/harness/mockEngine.js";
import { majors, METRICS } from "../src/harness/stats.mjs";
import { resolvePythonCommand } from "../src/platform/platform.mjs";
import type { GameView, PlayerView } from "../src/bot/types.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function player(over: Partial<PlayerView> = {}): PlayerView {
  return {
    id: "p1", name: "enemy", type: "nation", alive: true, tiles: 1000, troops: 5000,
    maxTroops: 20000, gold: 10000, share: 0.1, isAlly: false, isTraitor: false, isAFK: false,
    borderTiles: 5, distance: 0, incomingTroops: 0, outgoingTroops: 0, incomingBoatTroops: 0,
    structuresNearBorder: 0, coastalStructures: 0, silos: 0, sams: 0, warships: 0, tradeShips: 0,
    idleSeconds: 0, allianceSecondsLeft: 0, underAttackByOthers: false, boatReachable: false,
    boatTravelSeconds: 0, effectiveTroops: 5000, ...over,
  };
}

function view(over: Partial<GameView> = {}): GameView {
  return {
    tick: 600, minute: 1, second: 0, mapName: "World", difficulty: "Impossible",
    playerCount: 12, totalLandTiles: 10000, winShare: 0.8,
    me: {
      id: "me", tiles: 1000, troops: 10000, maxTroops: 20000, gold: 50000, share: 0.1,
      cities: 1, ports: 0, factories: 0, silos: 0, sams: 0, warships: 0, defensePosts: 0,
      cityLevels: 1, troopsOut: 0, troopsHome: 10000,
    },
    players: [player()], freeLandBorderTiles: 10,
    leader: { id: "p1", share: 0.1, tiles: 1000 },
    incomingNukes: [], spawnCandidates: [], doomsdaySeconds: Infinity,
    goldIncomePerSecond: 100,
    costs: { mirv: 5_000_000, atomBomb: 200_000, hydrogenBomb: 1_000_000, city: 100_000, port: 50_000, factory: 75_000, silo: 250_000, sam: 500_000, warship: 1_000_000, defensePost: 25_000 },
    allianceCap: { used: 0, max: 5 },
    ...over,
  };
}

describe("params validation (audit)", () => {
  it("rejects a string where a number belongs (was silently accepted)", () => {
    assert.throws(() => mergeParams({ trigger: "high" } as never), /finite number/);
    assert.throws(() => mergeParams({ teamAnchor: 42 } as never), /must be a string/);
  });
  it("accepts and strips _comment from config JSON", () => {
    const p = mergeParams({ _comment: "docs", trigger: 0.6 } as never);
    assert.equal(p.trigger, 0.6);
    assert.ok(!("_comment" in p));
  });
  it("rejects fractional tick counts and out-of-range fractions", () => {
    assert.throws(() => mergeParams({ rate: 40.5 }), /rate must be an integer/);
    assert.throws(() => mergeParams({ dumpAt: 1.5 }), /dumpAt/);
    assert.throws(() => mergeParams({ spawnSamples: 0 }), /spawnSamples/);
  });
  it("rejects non-object JSON", () => {
    assert.throws(() => paramsFromJSON("[1,2]"), /must be an object/);
    assert.throws(() => paramsFromJSON('"x"'), /must be an object/);
  });
});

describe("policy troop budget (audit)", () => {
  it("counters + main attack + dump never exceed troopsHome in one tick", () => {
    const v = view({
      me: { ...view().me, troops: 10000, troopsHome: 3000, maxTroops: 20000 },
      players: [
        player({ id: "a", troops: 8000, effectiveTroops: 8000, incomingTroops: 9000 }),
        player({ id: "b", troops: 9000, effectiveTroops: 9000, incomingTroops: 9000 }),
        player({ id: "weak", troops: 100, effectiveTroops: 100 }),
      ],
    });
    const policy = new BotPolicy(mergeParams({ counter: 1, cExtra: 5, counterMax: 1, dump: 1, dumpAt: 0.4 }));
    const acts = policy.decide(v);
    const sent = acts.reduce((s, a) => s + (a.type === "attack" ? a.troops : 0), 0);
    assert.ok(sent <= 3000, `sent ${sent} > troopsHome 3000`);
    for (const a of acts) {
      if (a.type === "attack") assert.ok(a.ratio >= 0 && a.ratio <= 1, `ratio ${a.ratio}`);
    }
  });
  it("params are frozen inside the policy (no mid-game mutation)", () => {
    const policy = new BotPolicy(mergeParams({}));
    assert.ok(Object.isFrozen(policy.getParams()));
  });
  it("NaN troop state yields no attacks instead of NaN ratios", () => {
    const v = view({
      me: { ...view().me, troops: NaN, troopsHome: NaN },
      players: [player({ troops: 100, effectiveTroops: 100 })],
    });
    const acts = new BotPolicy(mergeParams({})).decide(v);
    assert.ok(!acts.some((a) => a.type === "attack"));
  });
});

describe("diplomacy (audit)", () => {
  it("legacy betray=1 fires in decideDiplomacy (was ignored there)", () => {
    const ally = player({ id: "ally", isAlly: true, troops: 100, tiles: 100 });
    const v = view({ minute: 15, players: [ally] });
    const acts = decideDiplomacy(v, mergeParams({ betray: 1, betrayOk: 0 }));
    assert.ok(acts.some((a) => a.type === "breakAlliance" && a.targetId === "ally"));
  });
  it("never renews an alliance it is betraying this tick", () => {
    const ally = player({ id: "ally", isAlly: true, troops: 100, tiles: 100, allianceSecondsLeft: 10 });
    const v = view({ minute: 15, players: [ally] });
    const acts = decideDiplomacy(v, mergeParams({ betray: 1, betrayOk: 0 }));
    assert.ok(!acts.some((a) => a.type === "allyRenew"));
  });
  it("allyHumans=0 blocks outreach to humans but not threat acceptance", () => {
    const human = player({ id: "h", type: "human", troops: 50000 });
    const v = view({ players: [human] });
    const acts = decideDiplomacy(v, mergeParams({ ally: 1, allyHumans: 0 }));
    assert.ok(!acts.some((a) => a.type === "allyRequest"));
  });
  it("alliance cap is decremented within a tick (no over-requesting)", () => {
    const t1 = player({ id: "t1", troops: 50000, distance: 10 });
    const t2 = player({ id: "t2", troops: 60000, distance: 10 });
    const v = view({ players: [t1, t2], allianceCap: { used: 4, max: 5 } });
    const acts = decideDiplomacy(v, mergeParams({ ally: 1, allyRange: 250 }));
    const outreach = acts.filter((a) => a.type === "allyRequest" || a.type === "allyAccept");
    assert.equal(outreach.length, 1);
  });
  it("lapseStrikeTarget identifies idle weak ex-allies and boosts their score", () => {
    const idle = player({ id: "idle", troops: 1000, effectiveTroops: 1000, idleSeconds: 120 });
    const p = mergeParams({ lapseStrike: 1 });
    assert.ok(lapseStrikeTarget(view({ players: [idle] }), p, idle));
    const boosted = scoreTargets(view({ players: [idle] }), p)[0]?.score ?? 0;
    const plain = scoreTargets(view({ players: [player({ id: "idle", troops: 1000, effectiveTroops: 1000 })] }), p)[0]?.score ?? 0;
    assert.ok(boosted > plain);
  });
});

describe("economy (audit)", () => {
  it("upgradeCity is reachable when rich with ratios satisfied", () => {
    const v = view({
      me: { ...view().me, gold: 200_000, cities: 1, cityLevels: 1, ports: 1, factories: 1 },
    });
    assert.equal(decideBuild(v, mergeParams({}))?.unit, "upgradeCity");
  });
});

describe("navy + nukes (audit)", () => {
  const snipeView = (tick: number) => view({
    tick,
    me: { ...view().me, ports: 1, troops: 20000, troopsHome: 20000 },
    players: [player({
      id: "coast", coastalStructures: 2, boatReachable: true, troops: 100,
      effectiveTroops: 100, incomingTroops: 500, tiles: 1000,
    })],
  });
  it("snipeEvery gates snipe checks to one decision per interval", () => {
    const p = mergeParams({ snipe: 1, snipeEvery: 100, rate: 40 });
    assert.ok(decideBoats(snipeView(600), p).some((b) => b.kind === "snipe"), "tick 600 is due");
    assert.ok(!decideBoats(snipeView(640), p).some((b) => b.kind === "snipe"), "tick 640 is not due");
  });
  it("pirateDecision is gated by pirateEvery and needs warships", () => {
    const v = view({
      tick: 1000,
      me: { ...view().me, warships: 1 },
      players: [player({ id: "trader", tradeShips: 10, distance: 5 })],
    });
    const p = mergeParams({ pirate: 1, pirateEvery: 100, rate: 40 });
    assert.equal(pirateDecision(v, p)?.targetId, "trader");
    assert.equal(pirateDecision({ ...v, tick: 1040 }, p), null);
    assert.equal(pirateDecision(view({ players: v.players }), p), null); // no warships
  });
  it("opportunistic hydrogen nuke keeps a gold reserve", () => {
    const mk = (gold: number) => view({
      minute: 20,
      me: { ...view().me, gold, sams: 1, silos: 1 },
      players: [player({ id: "big", tiles: 5000, troops: 9000, effectiveTroops: 9000 })],
    });
    const p = mergeParams({ mirvSave: 0 });
    assert.equal(decideNukes(mk(1_000_000), p).length, 0, "exactly 1x hydrogen cost is not enough");
    assert.ok(decideNukes(mk(2_000_000), p).some((n) => n.kind === "hydrogen"));
  });
});

describe("spawn (audit)", () => {
  it("skips NaN candidates; all-NaN yields null", () => {
    const nan = { tile: 1, distanceToRival: NaN, landDensity: 0.9, tribesNearby: 9, waterScore: 0.9, isFreeLand: true };
    const ok = { tile: 2, distanceToRival: 10, landDensity: 0.1, tribesNearby: 0, waterScore: 0, isFreeLand: true };
    assert.equal(chooseSpawn(view({ spawnCandidates: [nan, ok] }), mergeParams({}))?.tile, 2);
    assert.equal(chooseSpawn(view({ spawnCandidates: [nan] }), mergeParams({})), null);
  });
});

describe("BotExecution adapter (audit)", () => {
  // Fakes mirror the REAL v0.38.2 engine surface (Game/Player in
  // packages/engine/src/game/Game.ts): troops()/gold()/unitCount(),
  // config().maxTroops(player), unitInfo(type).cost(), tile sets,
  // incoming/outgoing Attacks. The adapter must never call the old
  // stub-era methods (p.maxTroops(), game.borderSize(), mg.attack()).
  function fakePlayer(id: string, over: Record<string, unknown> = {}) {
    const tiles = [1, 2, 3];
    return {
      id: () => id, smallID: () => 1, name: () => id, displayName: () => id,
      type: () => "NATION", info: () => ({ id }),
      isAlive: () => true, isPlayer: () => true, hasSpawned: () => true,
      spawnTile: () => 1,
      numTilesOwned: () => 1000, troops: () => 10000, gold: () => 50000n,
      goldEarned: () => 100000n,
      unitCount: () => 0, units: () => [],
      tiles: () => new Set(tiles), borderTiles: () => new Set([1]),
      canBuild: () => 1, canUpgradeUnit: () => false,
      isAlliedWith: () => false, isFriendly: () => false, isOnSameTeam: () => false,
      team: () => null, allianceWith: () => null, alliances: () => [],
      incomingAllianceRequests: () => [], outgoingAllianceRequests: () => [],
      canSendAllianceRequest: () => true,
      incomingAttacks: () => [], outgoingAttacks: () => [],
      canAttackPlayer: () => true,
      isTraitor: () => false, isDisconnected: () => false,
      lastTileChange: () => 600, largestClusterBoundingBox: null,
      inDoomsdayClock: () => false, doomsdayClockTicks: () => 0,
      sharesBorderWith: () => true,
      ...over,
    };
  }
  function fakeGame(players: ReturnType<typeof fakePlayer>[], me: ReturnType<typeof fakePlayer>) {
    let playersCalls = 0;
    const added: unknown[] = [];
    const byId = new Map(players.map((player) => [player.id(), player]));
    const game = {
      config: () => ({
        gameConfig: () => ({ difficulty: "Impossible", gameMap: "World", winThresholdTenths: 800 }),
        maxTroops: () => 20000,
        unitInfo: (type: string) => ({
          cost: () => {
            if (type === "MIRV") return 9_000_000n;
            throw new Error("no cost");
          },
        }),
        doomsdayClockConfig: () => ({ enabled: false, warnSeconds: 30 }),
      }),
      players: () => { playersCalls++; return players; },
      allPlayers: () => players,
      player: (id: string) => byId.get(id),
      hasPlayer: (id: string) => byId.has(id),
      ticks: () => 600,
      totalLandTiles: () => 10000,
      numLandTiles: () => 10000,
      owner: (ref: number) => (ref === 2 ? other : me),
      forEachNeighbor: (_t: number, cb: (n: number) => void) => cb(2),
      nations: () => [],
      unitInfo: (type: string) => ({
        cost: () => {
          if (type === "MIRV") return 9_000_000n;
          throw new Error("no cost");
        },
      }),
      units: () => [],
      inSpawnPhase: () => false,
      terrainType: () => 0,
      isLand: () => true,
      hasOwner: () => true,
      isImpassable: () => false,
      isValidCoord: () => true,
      width: () => 100, height: () => 100,
      x: (r: number) => r, y: () => 0, ref: (x: number) => x,
      addExecution: (...execs: unknown[]) => { added.push(...execs); },
      getWinner: () => null,
    };
    const other = players.find((player) => player.id() !== me.id()) ?? me;
    return { game: game as never, calls: () => playersCalls, added };
  }

  it("buildGameView derives troopsHome/troopsOut and config costs", () => {
    const other = fakePlayer("other");
    const me = fakePlayer("me", {
      outgoingAttacks: () => [{ troops: () => 300, target: () => other, sourceTile: () => null }],
    });
    const { game } = fakeGame([me, other], me);
    const v = buildGameView(game, me as never);
    assert.equal(v.me.troopsOut, 300);
    assert.equal(v.me.troopsHome, 9700);
    assert.equal(v.costs.mirv, 9_000_000); // engine unitInfo cost wins
    assert.equal(v.costs.city, 100_000); // fallback otherwise
  });

  it("buildGameView: allianceCap.max from allyMax; incoming-nuke ETA is distance/speed based", () => {
    const other = fakePlayer("other");
    const me = fakePlayer("me");
    const { game } = fakeGame([me, other], me);
    const g = game as unknown as {
      units: (type: string) => unknown[];
      config: () => Record<string, unknown>;
    };
    assert.equal(buildGameView(game, me as never).allianceCap.max, 5); // default
    assert.equal(buildGameView(game, me as never, { allianceMax: 2 }).allianceCap.max, 2);
    assert.equal(buildGameView(game, me as never, { allianceMax: 0 }).allianceCap.max, 0);
    // Enemy atom bomb inbound: owner=other, at tile 0, target tile 500
    // (fake world: x(ref)=ref, y=0). owner(500) is `me` (only ref 2 is other).
    // speed 10 tiles/tick → ETA = 500/10/10 = 5s (10 ticks per second).
    const nuke = {
      owner: () => ({ id: () => "other" }),
      tile: () => 0,
      targetTile: () => 500,
    };
    const origConfig = g.config.bind(g);
    g.units = (type: string) => (type === "Atom Bomb" ? [nuke] : []); // shim UnitType.AtomBomb value
    g.config = () => ({ ...origConfig(), nukeSpeed: () => 10 });
    const v = buildGameView(game, me as never);
    assert.equal(v.incomingNukes.length, 1);
    assert.equal(v.incomingNukes[0].ownerId, "other");
    assert.equal(v.incomingNukes[0].secondsToImpact, 5);
    // Without nukeSpeed the documented 15s fallback applies.
    g.config = () => origConfig();
    const v2 = buildGameView(game, me as never);
    assert.equal(v2.incomingNukes[0].secondsToImpact, 15);
  });

  it("tick(ticks) survives the decision path and is rate-gated", () => {
    const attacker = fakePlayer("attacker", { troops: () => 9000 });
    const me = fakePlayer("me", {
      // An incoming 5000-troop attack triggers a counter (params.counter=1).
      incomingAttacks: () => [{ troops: () => 5000, attacker: () => attacker, target: () => me, sourceTile: () => null }],
    });
    const { game, calls } = fakeGame([me, attacker], me);
    const exec = new BotExecution("g1", { playerInfo: { id: "me" } } as never, mergeParams({ counter: 1, rate: 40 }));
    exec.init(game);
    assert.doesNotThrow(() => exec.tick(600));
    assert.equal(calls(), 1);
    assert.doesNotThrow(() => exec.tick(600)); // same tick: gated by rate
    assert.equal(calls(), 1, "second tick at same game tick must be gated by rate");
  });
});

describe("mock engine paired purity (audit)", () => {
  it("spawn candidates and boat reachability do not depend on params.rate", () => {
    const a = new MockEngine("pair1", mergeParams({ rate: 5 }), {});
    const b = new MockEngine("pair1", mergeParams({ rate: 60 }), {});
    assert.deepEqual(a.view().spawnCandidates, b.view().spawnCandidates);
    const ra = a.run(2);
    const rb = b.run(2);
    assert.equal(ra.lobby.players, rb.lobby.players);
    assert.deepEqual(
      a.view().players.map((p) => p.boatReachable),
      b.view().players.map((p) => p.boatReachable),
    );
  });
  it("clamps oversized mock lobbies", () => {
    const r = runMockGame("big1", DEFAULT_PARAMS, 1, { players: 500 });
    assert.ok(r.lobby.players <= MAX_MOCK_PLAYERS);
  });
});

describe("stats (audit)", () => {
  it("majors does not double-count nations + lobby players", () => {
    assert.equal(majors({ lobby: { players: 12 }, nations: 11 }), 12);
    assert.equal(majors({ nations: 11 }), 12);
    assert.equal(majors({}), 1);
  });
  it("metrics stay finite for error-shaped results (no finalRank)", () => {
    const r = { outcome: "error", finalShare: 0 };
    assert.ok(Number.isFinite(METRICS.phaseFit(r as never)));
    assert.ok(Number.isFinite(METRICS.rankFit(r as never)));
  });
});

describe("CLI + python boundaries (audit)", () => {
  it("BotGame rejects a non-numeric --maxMin with exit 2", () => {
    const r = spawnSync(process.execPath,
      ["--import", "tsx", "src/harness/BotGame.ts", "--seed", "s1", "--maxMin", "abc", "--fast"],
      { cwd: ROOT, encoding: "utf8", timeout: 30_000 });
    assert.equal(r.status, 2);
    assert.match(r.stderr ?? "", /maxMin/);
  });

  it("analyze_runs.py and spawn_analysis.py run on tiny fixtures", () => {
    // Platform-resolved interpreter (py -3 / python on Windows, python3 on
    // Linux/macOS) — never assume a literal `python3` binary (docs/11).
    const py = resolvePythonCommand();
    assert.ok(py, "a working Python interpreter is required for the analysis tools");
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ofml-test-"));
    try {
      const evalFile = path.join(dir, "eval.jsonl");
      fs.writeFileSync(evalFile, [
        JSON.stringify({ seed: "s1", outcome: "timeout", finalShare: 0.2 }),
        JSON.stringify({ seed: "s2", outcome: "dead", finalShare: 0.05 }),
        "",
      ].join("\n"));
      const a = spawnSync(py.command, [...py.args, "tools/analysis/analyze_runs.py", evalFile],
        { cwd: ROOT, encoding: "utf8", timeout: 30_000 });
      assert.equal(a.status, 0, a.stderr);
      assert.match(a.stdout, /games: 2/);

      const candFile = path.join(dir, "cands.json");
      fs.writeFileSync(candFile, JSON.stringify([
        { tile: 1, distanceToRival: 10, landDensity: 0.2, tribesNearby: 0, waterScore: 0 },
        { tile: 2, distanceToRival: 200, landDensity: 0.9, tribesNearby: 5, waterScore: 0.5 },
      ]));
      const s = spawnSync(py.command, [...py.args, "tools/analysis/spawn_analysis.py", candFile],
        { cwd: ROOT, encoding: "utf8", timeout: 30_000 });
      assert.equal(s.status, 0, s.stderr);
      assert.match(s.stdout, /tile=2/);

      const cacheFile = path.join(dir, "cache.jsonl");
      const cacheRows = Array.from({ length: 24 }, (_, i) => {
        const share = 0.02 + (i % 12) * 0.04;
        return JSON.stringify({
          k: "c|{}|s|Impossible|75|",
          r: {
            outcome: share > 0.25 ? "win" : "timeout", minutes: 75,
            lobby: { players: 50 },
            checkpoints: { "20m": { share, L: share * 1.5 } },
          },
        });
      });
      fs.writeFileSync(cacheFile, cacheRows.join("\n") + "\n");
      const pf = spawnSync(py.command, [...py.args, "tools/analysis/proxy_fit.py", cacheFile, "20"], {
        cwd: ROOT, encoding: "utf8", timeout: 30_000,
        env: { ...process.env, OFML_PROXY_ITERS: "300" },
      });
      assert.equal(pf.status, 0, pf.stderr);
      assert.match(pf.stdout, /cv AUC among alive/);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("team ring spawn (adapter)", () => {
  it("resolves the slot offset tile, skips occupied tiles, null without anchor/teamSpawn", () => {
    const W = 40;
    const ref = (x: number, y: number) => y * W + x;
    const occupied = new Set<number>([ref(20, 20), ref(27, 20)]); // anchor spawn + east ring point
    const fakeGame = {
      allPlayers: () => [{ id: () => "anchor", spawnTile: () => ref(20, 20) }],
      x: (tile: number) => tile % W,
      y: (tile: number) => Math.floor(tile / W),
      ref,
      isValidCoord: (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < W,
      isLand: () => true,
      hasOwner: (tile: number) => occupied.has(tile),
      isImpassable: () => false,
    };
    const base = { teamSpawn: 1, teamAnchor: "anchor" };
    // East slot free: exact ring point.
    const free = { ...fakeGame, hasOwner: (tile: number) => tile === ref(20, 20) };
    assert.equal(resolveTeamRingTile(free as never, mergeParams({ ...base, teamSlot: 1 })), ref(27, 20));
    // North slot: (20, 13).
    assert.equal(resolveTeamRingTile(free as never, mergeParams({ ...base, teamSlot: 0 })), ref(20, 13));
    // East point occupied: nearest legal neighbour by expanding search (27,19) wins the tie-break.
    assert.equal(resolveTeamRingTile(fakeGame as never, mergeParams({ ...base, teamSlot: 1 })), ref(27, 19));
    // No anchor / teamSpawn off → null (caller falls back to scoring).
    assert.equal(resolveTeamRingTile(free as never, mergeParams({ teamSpawn: 1, teamAnchor: "ghost" })), null);
    assert.equal(resolveTeamRingTile(free as never, mergeParams({ teamSpawn: 0, teamAnchor: "anchor" })), null);
  });
});
