// SPDX-License-Identifier: AGPL-3.0-only
// Sampled-view recording (roadmap #6 increment): feature extraction is
// pure/finite, and recording must never perturb a game (paired purity).
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { sampleViewFeatures, type ViewFeatures } from "../src/bot/recordViews.js";
import { runMockGame, runMockLeague } from "../src/harness/mockEngine.js";
import { AUTOPLAY_PARAMS } from "../src/bot/params.js";
import type { GameView } from "../src/bot/types.js";

const fakeView = (): GameView =>
  ({
    tick: 1800,
    minute: 3,
    share: undefined, // me.share below wins; view-level fields unused by extractor
    playerCount: 50,
    totalLandTiles: 100000,
    winShare: 0.8,
    me: {
      id: "me", tiles: 4000, troops: 9000, maxTroops: 20000, gold: 1234,
      share: 0.04, cities: 2, ports: 1, factories: 0, silos: 1, sams: 1,
      warships: 3, defensePosts: 0, cityLevels: 2, troopsOut: 500, troopsHome: 8500,
    },
    players: [
      { id: "a", share: 0.2, alive: true },
      { id: "b", share: 0.4, alive: true },
      { id: "c", share: 0.1, alive: false },
    ],
    freeLandBorderTiles: 17,
    leader: { id: "b", share: 0.4, tiles: 40000 },
    incomingNukes: [
      { ownerId: "a", secondsToImpact: 12 },
      { ownerId: "b", secondsToImpact: 3 },
    ],
    doomsdaySeconds: Infinity,
    goldIncomePerSecond: NaN,
    allianceCap: { used: 2, max: 5 },
  }) as unknown as GameView;

describe("recordViews", () => {
  test("sampleViewFeatures extracts finite flat features", () => {
    const f = sampleViewFeatures(fakeView());
    assert.equal(f.tick, 1800);
    assert.equal(f.minute, 3);
    assert.equal(f.share, 0.04);
    assert.equal(f.rankByShare, 3); // a and b alive ahead; dead c excluded despite share 0.1
    assert.equal(f.aliveOpponents, 2);
    assert.equal(f.leaderShare, 0.4);
    assert.ok(Math.abs(f.shareOfLeader - 0.1) < 1e-9);
    assert.equal(f.incomingNukeCount, 2);
    assert.equal(f.minSecondsToImpact, 3);
    assert.equal(f.doomsdaySeconds, -1); // Infinity -> -1 sentinel
    assert.equal(f.goldIncomePerSecond, 0); // NaN -> 0
    assert.equal(f.cities, 2);
    assert.equal(f.allianceUsed, 2);
    assert.equal(f.allianceMax, 5);
    for (const [k, v] of Object.entries(f)) assert.ok(Number.isFinite(v as number), `${k} finite`);
  });

  test("mock recording samples per minute and does not perturb the game", () => {
    const rows: ViewFeatures[] = [];
    const withRec = runMockGame("rec1", { ...AUTOPLAY_PARAMS }, 4, {
      difficulty: "Medium",
      recordView: (f) => rows.push(f),
      recordEveryTicks: 600,
    });
    const without = runMockGame("rec1", { ...AUTOPLAY_PARAMS }, 4, { difficulty: "Medium" });
    assert.equal(withRec.outcome, without.outcome);
    assert.equal(withRec.finalShare, without.finalShare);
    assert.ok(rows.length >= 2, `expected >=2 samples in 4 min, got ${rows.length}`);
    for (let i = 1; i < rows.length; i++) assert.ok(rows[i].minute >= rows[i - 1].minute);
    for (const r of rows) for (const v of Object.values(r)) assert.ok(Number.isFinite(v));
  });

  test("mock league recording tags bot indexes", () => {
    const bots = new Set<number | undefined>();
    runMockLeague("rec-lg", [{ ...AUTOPLAY_PARAMS }, { ...AUTOPLAY_PARAMS, trigger: 0.5 }], 2, {
      recordView: (_f, botIndex) => bots.add(botIndex),
      recordEveryTicks: 600,
    });
    assert.ok(bots.has(0) && bots.has(1), `expected bots 0 and 1, got ${[...bots]}`);
  });
});
