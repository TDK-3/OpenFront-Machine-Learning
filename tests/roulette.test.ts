// SPDX-License-Identifier: AGPL-3.0-only
// Roulette lobby draw (roadmap #3): config/ffa_cells.json synthetic mix
// + inline fallback. Seeds must draw deterministically and identically
// for the mock and real runners (both import src/harness/roulette.ts).
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import {
  drawFromCells,
  inlineRouletteLobby,
  loadFfaCells,
  resetFfaCellsCache,
  rouletteLobby,
  type FfaCell,
} from "../src/harness/roulette.js";

describe("roulette lobby draw", () => {
  test("inline fallback draws the legacy 8-map table (mixed hash)", () => {
    // hash("s1") = 3614; mix32(3614) = 3734903491; % 8 = 3 -> "Africa";
    // floor(mix/8) % 5 = 1 -> 50 players. (mix32 decorrelates sequential
    // seeds; the raw polynomial hash clustered lg0..lg23 onto 5 maps.)
    assert.deepEqual(inlineRouletteLobby("s1"), { map: "Africa", players: 50, compact: false });
  });

  test("drawFromCells is deterministic and seed-sensitive", () => {
    const cells: FfaCell[] = [
      { map: "World", players: 100, compact: false },
      { map: "Oceania", players: 50, compact: true },
      { map: "Europe", players: 200, compact: false },
    ];
    assert.deepEqual(drawFromCells("s1", cells), cells[1]); // mix32(3614) % 3 = 1
    assert.deepEqual(drawFromCells("s1", cells), drawFromCells("s1", cells));
    const seen = new Set<string>();
    for (let i = 0; i < 60; i++) seen.add(drawFromCells(`seed-${i}`, cells).map);
    assert.equal(seen.size, 3);
    assert.throws(() => drawFromCells("s1", []));
  });

  test("config/ffa_cells.json loads: synthetic engine-map mix", () => {
    resetFfaCellsCache();
    delete process.env.OFML_FFA_CELLS;
    const cells = loadFfaCells();
    assert.ok(cells, "ffa_cells.json should be found from src/harness/");
    assert.ok(cells!.length >= 1000, `expected >=1000 cells, got ${cells!.length}`);
    const maps = new Set(cells!.map((c) => c.map));
    assert.ok(maps.has("World") && maps.has("Oceania") && maps.has("Europe"));
    assert.ok(!maps.has("Tutorial"));
    assert.ok(![...maps].some((m) => m.startsWith("Tourney")), "tournament maps excluded");
    for (const c of cells!) {
      assert.equal(typeof c.map, "string");
      assert.ok(c.map.length > 0);
      assert.ok(Number.isInteger(c.players) && c.players >= 30 && c.players <= 500);
      assert.equal(typeof c.compact, "boolean");
    }
    assert.ok(cells!.some((c) => c.compact), "mix should include compact cells");
    // Sequential eval seeds must spread across the mix (regression:
    // unmixed hash drew only 5 distinct maps for lg0..lg23).
    const spread = new Set<string>();
    for (let i = 0; i < 24; i++) spread.add(drawFromCells(`lg${i}`, cells!).map);
    assert.ok(spread.size >= 15, `expected >=15 distinct maps for lg0..23, got ${spread.size}`);
    // The public draw uses the file and is stable per seed.
    const a = rouletteLobby("shadow-seed-1");
    assert.deepEqual(a, rouletteLobby("shadow-seed-1"));
    assert.ok(maps.has(a.map));
  });

  test("missing cell file falls back to the inline table", () => {
    const prev = process.env.OFML_FFA_CELLS;
    process.env.OFML_FFA_CELLS = "/nonexistent/ffa_cells.json";
    resetFfaCellsCache();
    try {
      assert.equal(loadFfaCells(), null);
      assert.deepEqual(rouletteLobby("s1"), inlineRouletteLobby("s1"));
    } finally {
      if (prev === undefined) delete process.env.OFML_FFA_CELLS; else process.env.OFML_FFA_CELLS = prev;
      resetFfaCellsCache();
    }
  });
});
