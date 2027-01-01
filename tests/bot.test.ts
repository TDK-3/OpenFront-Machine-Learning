// SPDX-License-Identifier: AGPL-3.0-only
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { DEFAULT_PARAMS, mergeParams, validateParams } from "../src/bot/params.js";
import { chooseSpawn, chooseTeamSpawn, scoreSpawn } from "../src/bot/spawn.js";
import { defenseFloor, pickTarget, spareTroops } from "../src/bot/attack.js";
import { decideBuild } from "../src/bot/economy.js";
import { decideDiplomacy } from "../src/bot/diplomacy.js";
import { decideBoats } from "../src/bot/navy.js";
import { decideNukes } from "../src/bot/nukes.js";
import { BotPolicy } from "../src/bot/policy.js";
import type { GameView, PlayerView } from "../src/bot/types.js";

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

describe("params", () => {
  it("defaults validate", () => {
    assert.doesNotThrow(() => validateParams(DEFAULT_PARAMS));
  });
  it("rejects unknown keys", () => {
    assert.throws(() => mergeParams({ nope: 1 } as never), /unknown BotParams key/);
  });
  it("rejects bad trigger", () => {
    assert.throws(() => mergeParams({ trigger: 2 }), /trigger/);
  });
  it("allyMax must be an integer in [0,50] and defaults to 5", () => {
    assert.equal(mergeParams({}).allyMax, 5);
    assert.equal(mergeParams({ allyMax: 0 }).allyMax, 0);
    assert.throws(() => mergeParams({ allyMax: -1 }), /allyMax/);
    assert.throws(() => mergeParams({ allyMax: 51 }), /allyMax/);
    assert.throws(() => mergeParams({ allyMax: 2.5 }), /integer/);
  });
});

describe("spawn", () => {
  it("prefers far, land-rich, tribe-rich tiles", () => {
    const v = view({
      spawnCandidates: [
        { tile: 1, distanceToRival: 10, landDensity: 0.2, tribesNearby: 0, waterScore: 0, isFreeLand: true },
        { tile: 2, distanceToRival: 200, landDensity: 0.9, tribesNearby: 15, waterScore: 0.5, isFreeLand: true },
      ],
    });
    const p = mergeParams({ wDist: 1, wLand: 1, wTribe: 1, wWater: 1 });
    assert.equal(chooseSpawn(v, p)?.tile, 2);
  });
  it("scoreSpawn is monotone in distance up to distCap", () => {
    const p = mergeParams({ wDist: 1, wLand: 0, wTribe: 0, wWater: 0, distCap: 100 });
    const a = scoreSpawn({ tile: 1, distanceToRival: 50, landDensity: 0, tribesNearby: 0, waterScore: 0, isFreeLand: true }, p);
    const b = scoreSpawn({ tile: 2, distanceToRival: 500, landDensity: 0, tribesNearby: 0, waterScore: 0, isFreeLand: true }, p);
    assert.ok(b.score > a.score);
    assert.equal(b.score, 1); // capped
  });
});

describe("attack", () => {
  it("defense floor respects defK and defCap", () => {
    const v = view({ players: [player({ troops: 8000 })] });
    const p = mergeParams({ defK: 0.75, defMin: 0, defCap: 0.9 });
    assert.equal(defenseFloor(v, p), 6000);
    const capped = mergeParams({ defK: 2, defMin: 0, defCap: 0.5 });
    assert.equal(defenseFloor(v, capped), 10000); // 0.5 * 20000
  });
  it("spare troops never negative", () => {
    const v = view({ me: { ...view().me, troopsHome: 100, troops: 100 } });
    assert.equal(spareTroops(v, mergeParams({ defMin: 0.5 })), 0);
  });
  it("picks a weak bordering target, skips allies and strong targets", () => {
    const weak = player({ id: "weak", troops: 1000, effectiveTroops: 1000 });
    const strong = player({ id: "strong", troops: 50000, effectiveTroops: 50000 });
    const ally = player({ id: "ally", troops: 100, effectiveTroops: 100, isAlly: true });
    const v = view({ players: [weak, strong, ally] });
    const t = pickTarget(v, mergeParams({ trigger: 0.55 }));
    assert.equal(t?.target.id, "weak");
  });
  it("tribes are always food", () => {
    const tribe = player({ id: "tribe", type: "tribes", troops: 99999, effectiveTroops: 99999 });
    const v = view({ players: [tribe] });
    assert.equal(pickTarget(v, mergeParams({}))?.target.id, "tribe");
  });
});

describe("economy + diplomacy + policy", () => {
  it("builds a city when rich and no SAM due", () => {
    const v = view({ me: { ...view().me, gold: 500000 } });
    const b = decideBuild(v, mergeParams({}));
    assert.ok(b && (b.unit === "city" || b.unit === "port" || b.unit === "factory"));
  });
  it("SAM due beats cities", () => {
    const v = view({
      me: { ...view().me, gold: 600000, sams: 0 },
      players: [player({ silos: 1 })],
    });
    assert.equal(decideBuild(v, mergeParams({}))?.unit, "sam");
  });
  it("asks alliances with threats, not with food", () => {
    const threat = player({ id: "threat", troops: 50000 });
    const food = player({ id: "food", troops: 100 });
    const v = view({ players: [threat, food] });
    const acts = decideDiplomacy(v, mergeParams({ ally: 1, allySelect: 1, allyStrong: 0.8 }));
    assert.ok(acts.some((a) => "targetId" in a && a.targetId === "threat"));
    assert.ok(!acts.some((a) => "targetId" in a && a.targetId === "food" && a.type === "allyRequest"));
  });
  it("policy returns spawn during spawn phase, attacks later", () => {
    const policy = new BotPolicy(mergeParams({}));
    const spawnView = view({ spawnCandidates: [{ tile: 42, distanceToRival: 100, landDensity: 0.8, tribesNearby: 5, waterScore: 0, isFreeLand: true }] });
    assert.deepEqual(policy.decide(spawnView), [{ type: "spawn", tile: 42 }]);
    const gameView = view({ players: [player({ troops: 1000, effectiveTroops: 1000 })] });
    const acts = policy.decide(gameView);
    assert.ok(acts.some((a) => a.type === "attack"));
  });
  it("policy never attacks allies", () => {
    const policy = new BotPolicy(mergeParams({}));
    const ally = player({ troops: 100, effectiveTroops: 100, isAlly: true });
    const v = view({ players: [ally] });
    const acts = policy.decide(v);
    // The ally is never targeted; with no other target the policy may
    // still expand into free land (terra-nullius sentinel).
    assert.ok(!acts.some((a) => a.type === "attack" && a.targetId === ally.id));
  });

  it("policy expands into free land when no player target passes", () => {
    const policy = new BotPolicy(mergeParams({}));
    const acts = policy.decide(view({ players: [] }));
    assert.ok(acts.some((a) => a.type === "attack" && a.targetId === "terra-nullius" && a.troops > 0));
    const noLand = policy.decide(view({ players: [], freeLandBorderTiles: 0 }));
    assert.ok(!noLand.some((a) => a.type === "attack"));
  });
});

describe("team mode (kin / focus / ring spawn)", () => {
  it("kin are never land targets, even when weakest", () => {
    const kin = player({ id: "kin1", troops: 100, effectiveTroops: 100 });
    const foe = player({ id: "foe1", troops: 2000, effectiveTroops: 2000 });
    const v = view({ players: [kin, foe] });
    const t1 = pickTarget(v, mergeParams({ teamIds: "kin1" }));
    assert.equal(t1?.target.id, "foe1");
    const onlyKin = view({ players: [kin] });
    assert.equal(pickTarget(onlyKin, mergeParams({ teamIds: "kin1" })), null);
  });

  it("policy never counter-attacks kin, and handles kin-only views", () => {
    const kinAttacker = player({ id: "kin1", incomingTroops: 5000, troops: 9000, effectiveTroops: 9000 });
    const v = view({ players: [kinAttacker], freeLandBorderTiles: 10 });
    const actions = new BotPolicy(mergeParams({ teamIds: "kin1" })).decide(v);
    assert.ok(!actions.some((a) => a.type === "attack" && a.targetId === "kin1"));
  });

  it("diplomacy allies kin at spawn regardless of distance/threat", () => {
    const kinFar = player({ id: "kin1", borderTiles: 0, distance: 999, troops: 100, effectiveTroops: 100 });
    const v = view({ players: [kinFar] });
    const out = decideDiplomacy(v, mergeParams({ teamIds: "kin1", ally: 1, allyRange: 10 }));
    assert.ok(out.some((a) => a.type === "allyRequest" && a.targetId === "kin1"));
    // ally=0 disables outreach entirely (kin requests included)
    const off = decideDiplomacy(v, mergeParams({ teamIds: "kin1", ally: 0 }));
    assert.ok(!off.some((a) => a.type === "allyRequest" && a.targetId === "kin1"));
  });

  it("focus attacks the anchor over a better-scored target; kin anchor still protected", () => {
    const weak = player({ id: "weak", troops: 100, effectiveTroops: 100 });
    const anchor = player({ id: "anchor", troops: 4000, effectiveTroops: 4000 });
    const v = view({ players: [weak, anchor] });
    assert.equal(pickTarget(v, mergeParams({}))?.target.id, "weak");
    assert.equal(pickTarget(v, mergeParams({ focus: 1, teamAnchor: "anchor" }))?.target.id, "anchor");
    assert.equal(pickTarget(v, mergeParams({ focus: 1, teamAnchor: "anchor", teamIds: "anchor" }))?.target.id, "weak");
  });

  it("chooseTeamSpawn: candidates[0] with live anchor, teamHot wins, off without teamSpawn", () => {
    const anchor = player({ id: "anchor", alive: true });
    const cands = [{ tile: 42, distanceToRival: 0, landDensity: 0.5, tribesNearby: 0, waterScore: 0, isFreeLand: true }];
    const v = view({ players: [anchor], spawnCandidates: cands });
    assert.equal(chooseTeamSpawn(v, mergeParams({ teamSpawn: 1, teamAnchor: "anchor" })), 42);
    assert.equal(chooseTeamSpawn(v, mergeParams({ teamSpawn: 1, teamAnchor: "anchor", teamHot: 777 })), 777);
    assert.equal(chooseTeamSpawn(v, mergeParams({ teamSpawn: 0, teamAnchor: "anchor" })), null);
    const noAnchor = view({ players: [player({ id: "anchor", alive: false })], spawnCandidates: cands });
    assert.equal(chooseTeamSpawn(noAnchor, mergeParams({ teamSpawn: 1, teamAnchor: "anchor" })), null);
  });
});

describe("commitment / chain cadence / no-attack-ally gates", () => {
  it("commit gate: no undercommitted attacks on nations, tribes unaffected", () => {
    // spare = troopsHome (defense floor 0 with defaults) = 1000 < 1.2 x 1000
    const v = view({
      me: { ...view().me, troops: 10000, troopsHome: 1000 },
      players: [player({ id: "weak", troops: 1000, effectiveTroops: 1000 })],
    });
    assert.equal(pickTarget(v, mergeParams({ trigger: 0.55 })), null);
    // commit 0 disables the gate (legacy behavior: attack fires)
    const legacy = mergeParams({ trigger: 0.55, commit: 0 });
    assert.equal(pickTarget(v, legacy)?.target.id, "weak");
  });
  it("commit gate relaxes x0.6 when others already hit the target", () => {
    // need = 0.6 x 1.2 x 1000 = 720 <= spare 1000 -> attack fires
    const v = view({
      me: { ...view().me, troops: 10000, troopsHome: 1000 },
      players: [player({ id: "busy", troops: 1000, effectiveTroops: 1000, underAttackByOthers: true })],
    });
    assert.equal(pickTarget(v, mergeParams({ trigger: 0.55 }))?.target.id, "busy");
  });
  it("boatChain cadence: chainEvery>0 caps launches and outstanding waves", () => {
    const coast = player({ id: "coast", troops: 1000, effectiveTroops: 1000, borderTiles: 5, boatReachable: true });
    const v = view({ me: { ...view().me, troops: 100000, troopsOut: 20000 }, players: [coast] });
    // due window (600 % 100 = 0 < rate 40): wave launches
    const due = decideBoats(v, mergeParams({ boatChain: 1, chainEvery: 100 }));
    assert.ok(due.some((b) => b.kind === "chain"));
    // same tick, but the target already receives a comparable wave -> none
    const stacked = view({
      me: { ...view().me, troops: 100000, troopsOut: 20000 },
      players: [player({ id: "coast", troops: 1000, effectiveTroops: 1000, borderTiles: 5, boatReachable: true, incomingBoatTroops: 20000 })],
    });
    assert.ok(!decideBoats(stacked, mergeParams({ boatChain: 1, chainEvery: 100 })).some((b) => b.kind === "chain"));
    // legacy (chainEvery 0): launches regardless of the outstanding wave
    assert.ok(decideBoats(stacked, mergeParams({ boatChain: 1, chainEvery: 0 })).some((b) => b.kind === "chain"));
    // cadence: outside the due window no launch either
    const late = view({ tick: 670, me: { ...view().me, troops: 100000, troopsOut: 20000 }, players: [coast] });
    assert.ok(!decideBoats(late, mergeParams({ boatChain: 1, chainEvery: 100, rate: 30 })).some((b) => b.kind === "chain"));
  });
  it("allyNoAttack: no alliance requests to nations we are attacking", () => {
    const fighting = player({ id: "fighting", troops: 50000, outgoingTroops: 4000 });
    const v = view({ players: [fighting] });
    assert.ok(!decideDiplomacy(v, mergeParams({ ally: 1 })).some((a) => a.type === "allyRequest" && a.targetId === "fighting"));
    assert.ok(decideDiplomacy(v, mergeParams({ ally: 1, allyNoAttack: 0 })).some((a) => a.type === "allyRequest" && a.targetId === "fighting"));
  });
});

describe("grab + navyFreeze (wired knobs)", () => {
  it("grab: early structure grabs bypass trigger/commit, sized grabK x troops (spare-capped)", () => {
    const v = view({
      minute: 3,
      me: { ...view().me, troops: 10000, troopsHome: 1000 },
      players: [player({ id: "coast", troops: 4000, effectiveTroops: 4000, structuresNearBorder: 2 })],
    });
    const p = mergeParams({ grab: 1, grabUntil: 10, grabRel: 0.8, grabK: 1, trigger: 0.55 });
    const t = pickTarget(v, p);
    assert.equal(t?.target.id, "coast");
    assert.deepEqual(t?.reasons, ["grab"]);
    assert.equal(t?.troops, 1000); // min(spare 1000, grabK x 4000)
    // window closed: the commit gate blocks the plain attack (spare 1000 < 1.2 x 4000)
    assert.equal(pickTarget(v, mergeParams({ grab: 1, grabUntil: 2, trigger: 0.55 })), null);
    // grab 0: same blocked outcome
    assert.equal(pickTarget(v, mergeParams({ grab: 0, trigger: 0.55 })), null);
  });
  it("navyFreeze: 1-troop pin on the boat-richest bordering Nation; off by default", () => {
    const coast = player({ id: "coasty", troops: 20000, effectiveTroops: 20000, coastalStructures: 2, borderTiles: 4 });
    const small = player({ id: "smallcoast", troops: 5000, effectiveTroops: 5000, coastalStructures: 1, borderTiles: 4 });
    const v = view({ players: [coast, small] });
    // coasty is too strong for the main attack (ratio 0.5 < trigger; commit 24000 > spare)
    const acts = new BotPolicy(mergeParams({ navyFreeze: 1 })).decide(v);
    assert.ok(acts.some((a) => a.type === "attack" && a.targetId === "coasty" && a.troops === 1));
    const off = new BotPolicy(mergeParams({ navyFreeze: 0 })).decide(v);
    assert.ok(!off.some((a) => a.type === "attack" && a.targetId === "coasty"));
  });
  it("navyFreeze: no pin on inland nations or non-Nations", () => {
    const inland = player({ id: "inland", troops: 20000, effectiveTroops: 20000, coastalStructures: 0, borderTiles: 4 });
    const tribe = player({ id: "tribe", type: "tribes", troops: 20000, effectiveTroops: 20000, coastalStructures: 3, borderTiles: 4 });
    const acts = new BotPolicy(mergeParams({ navyFreeze: 1 })).decide(view({ players: [inland, tribe] }));
    assert.ok(!acts.some((a) => a.type === "attack" && (a.targetId === "inland" || a.targetId === "tribe") && a.troops === 1));
  });
});

describe("atomPush (offensive atoms when stalled)", () => {
  const siloed = (gold: number, free = 0) =>
    view({
      me: { ...view().me, gold, silos: 2 },
      freeLandBorderTiles: free,
      players: [
        player({ id: "big", tiles: 9000, troops: 30000, effectiveTroops: 30000, borderTiles: 6 }),
        player({ id: "allybig", tiles: 9500, troops: 30000, effectiveTroops: 30000, borderTiles: 6, isAlly: true }),
      ],
    });
  it("fires at the biggest bordering non-ally when stalled and flush", () => {
    const out = decideNukes(siloed(500_000), mergeParams({ atomPush: 2 }));
    assert.equal(out.length, 1);
    assert.equal(out[0].kind, "atom");
    assert.equal(out[0].targetId, "big"); // allybig excluded
    assert.equal(out[0].reason, "atomPush");
  });
  it("stays home when gold is short or the knob is off; fires even with free land", () => {
    assert.equal(decideNukes(siloed(300_000), mergeParams({ atomPush: 2 })).length, 0); // < 2x cost
    assert.equal(decideNukes(siloed(500_000), mergeParams({ atomPush: 0 })).length, 0); // off
    // no free-land gate: flush gold fires regardless (the gate variant tied all 16 seeds)
    assert.equal(decideNukes(siloed(500_000, 40), mergeParams({ atomPush: 2 })).length, 1);
    assert.equal(decideNukes(siloed(500_000), mergeParams({ atomPush: 2 })).length, 1);
  });
  it("no silo, no atoms (existing gate unchanged)", () => {
    const v = siloed(500_000);
    v.me.silos = 0;
    assert.equal(decideNukes(v, mergeParams({ atomPush: 2 })).length, 0);
  });
});

describe("freeStall and frontCap (overtime failure modes)", () => {
  const actionsFor = (v: GameView, over: Partial<Parameters<typeof mergeParams>[0]>) =>
    new BotPolicy(mergeParams(over as never)).decide(v);
  const freeAttacks = (out: ReturnType<BotPolicy["decide"]>) =>
    out.filter((a) => a.type === "attack" && a.targetId === "terra-nullius");

  it("freeStall skips free-land attacks while recent gain is flat", () => {
    const v = view({ minute: 20, players: [], freeLandBorderTiles: 10, recentGainShare: 0 });
    assert.ok(freeAttacks(actionsFor(v, {})).length > 0, "default (off): free-land still sent");
    assert.equal(freeAttacks(actionsFor(v, { freeStall: 1 })).length, 0, "flat gain: stalled");
  });

  it("freeStall keeps free-land when gain is healthy or history is missing", () => {
    const grow = view({ minute: 20, players: [], freeLandBorderTiles: 10, recentGainShare: 0.01 });
    const young = view({ minute: 2, players: [], freeLandBorderTiles: 10 }); // recentGainShare undefined
    assert.ok(freeAttacks(actionsFor(grow, { freeStall: 1 })).length > 0);
    assert.ok(freeAttacks(actionsFor(young, { freeStall: 1 })).length > 0);
  });

  it("frontCap limits the main attack to in-flight fronts from frontMin", () => {
    const A = player({ id: "A", tiles: 900, troops: 5000, effectiveTroops: 5000, borderTiles: 6, outgoingTroops: 500 });
    const B = player({ id: "B", tiles: 50, troops: 100, effectiveTroops: 100, borderTiles: 6 });
    const C = player({ id: "C", tiles: 60, troops: 100, effectiveTroops: 100, borderTiles: 6 });
    const late = view({ minute: 12, players: [A, B, C], freeLandBorderTiles: 0 });
    const mainTargets = (v: GameView, over: Record<string, number>) =>
      actionsFor(v, over).filter((a) => a.type === "attack").map((a) => (a as { targetId: string }).targetId);
    // Cap of 1 with A in flight: no new front (B or C) may be opened.
    const capped = mainTargets(late, { frontCap: 1, frontMin: 10 });
    assert.ok(capped.every((t) => t === "A"), `capped targets: ${capped.join(",")}`);
    // Before frontMin the cap is inert.
    const early = view({ ...late, minute: 5 });
    assert.ok(mainTargets(early, { frontCap: 1, frontMin: 10 }).some((t) => t !== "A") || mainTargets(early, {}).some((t) => t !== "A"));
    // Cap off: unchanged (no scoping).
    assert.deepEqual(mainTargets(late, {}), mainTargets(late, { frontCap: 0 }));
  });

  it("frontCap is inert while fewer fronts than the cap are open", () => {
    const A = player({ id: "A", tiles: 900, troops: 5000, effectiveTroops: 5000, borderTiles: 6, outgoingTroops: 500 });
    const B = player({ id: "B", tiles: 50, troops: 100, effectiveTroops: 100, borderTiles: 6 });
    const v = view({ minute: 12, players: [A, B], freeLandBorderTiles: 0 });
    const base = actionsFor(v, {}).filter((a) => a.type === "attack");
    const capped = actionsFor(v, { frontCap: 2, frontMin: 10 }).filter((a) => a.type === "attack");
    assert.deepEqual(capped, base);
  });

  it("validates the new keys", () => {
    assert.throws(() => mergeParams({ frontCap: 2.5 }), /integer/);
    assert.equal(mergeParams({}).frontCap, 0);
  });
});

describe("holdMin (no new early fights unless attacked)", () => {
  it("before holdMin only retaliates; after it, attacks freely", () => {
    const calm = player({ id: "calm", tiles: 50, troops: 100, effectiveTroops: 100, borderTiles: 6 });
    const hit = player({ id: "hit", tiles: 50, troops: 100, effectiveTroops: 100, borderTiles: 6, incomingTroops: 900 });
    const targets = (v: GameView, over: Record<string, number>) =>
      new BotPolicy(mergeParams(over as never)).decide(v)
        .filter((a) => a.type === "attack").map((a) => (a as { targetId: string }).targetId);
    const early = view({ minute: 2, players: [calm, hit], freeLandBorderTiles: 0 });
    assert.ok(targets(early, { holdMin: 4 }).every((t) => t === "hit"), "early: only the attacker");
    const late = view({ minute: 6, players: [calm, hit], freeLandBorderTiles: 0 });
    assert.ok(targets(late, { holdMin: 4 }).length > 0);
    assert.deepEqual(targets(early, {}), targets(early, { holdMin: 0 }));
  });
});
