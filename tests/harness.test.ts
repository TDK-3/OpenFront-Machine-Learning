// SPDX-License-Identifier: AGPL-3.0-only
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { runMockGame } from "../src/harness/mockEngine.js";
import { DEFAULT_PARAMS, mergeParams } from "../src/bot/params.js";
import { METRICS, pairedStats } from "../src/harness/stats.mjs";

describe("mock engine", () => {
  it("runs a full game deterministically (same seed => same result)", () => {
    const a = runMockGame("s1", DEFAULT_PARAMS, 5);
    const b = runMockGame("s1", DEFAULT_PARAMS, 5);
    assert.equal(a.outcome, b.outcome);
    assert.equal(a.finalShare, b.finalShare);
    assert.ok(a.finalShare >= 0 && a.finalShare <= 1);
    assert.ok(a.minutes > 0);
  });
  it("different seeds give different games", () => {
    const a = runMockGame("s1", DEFAULT_PARAMS, 5);
    const b = runMockGame("s2", DEFAULT_PARAMS, 5);
    assert.notEqual(a.finalShare, b.finalShare);
  });
  it("bot survives short games vs mock bots", () => {
    const r = runMockGame("s3", mergeParams({ defK: 0.75, defMin: 0.15 }), 8);
    assert.notEqual(r.outcome, "dead");
    assert.ok(r.finalShare > 0);
  });
  it("checkpoints are recorded", () => {
    const r = runMockGame("s4", DEFAULT_PARAMS, 12);
    assert.ok(r.checkpoints["5m"] || r.checkpoints["10m"]);
  });
});

describe("stats", () => {
  it("pairedStats: all-positive diffs give lo > 0", () => {
    const s = pairedStats([0.1, 0.2, 0.15, 0.05, 0.3, 0.1, 0.2, 0.1, 0.15, 0.05, 0.2, 0.1]);
    assert.ok(s && s.lo > 0 && s.W === 12 && s.L === 0);
  });
  it("pairedStats: mixed diffs are open", () => {
    const s = pairedStats([0.1, -0.1, 0.05, -0.05, 0, 0.02, -0.02, 0.01]);
    assert.ok(s && s.W === 4 && s.L === 3);
  });
  it("metrics: dead games score 0 phaseFit, wins score fit 1+", () => {
    assert.equal(METRICS.phaseFit({ outcome: "dead", finalShare: 0.5, finalRank: 0, nations: 10, lobby: { players: 10 } }), 0);
    assert.ok(METRICS.fit({ outcome: "win", finalShare: 0.81 }) >= 1);
  });
});
