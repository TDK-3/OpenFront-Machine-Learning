// SPDX-License-Identifier: AGPL-3.0-only
// Bit-exactness of native/flood_kernel.cc against a JS reference that is a
// line-for-line port of PlayerExecution.floodComponent (engine v0.38.2).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { buildFloodKernel } from "../native/build.mjs";

const OWNER_MASK = 0xfff; // GameMapImpl.PLAYER_ID_MASK
const FALLOUT_MASK = 1 << 13; // 1 << GameMapImpl.FALLOUT_BIT

interface Grid {
  w: number;
  h: number;
  state: Uint16Array;
  visited: Uint32Array;
}

// Verbatim logic of PlayerExecution.floodComponent / seedSpan, with the
// shared scratch stack as a local array.
function referenceFlood(g: Grid, start: number, tGen: number, areaGen: number, me: number): { size: number; met: boolean } {
  const { w, h, state, visited } = g;
  const owner = (t: number) => state[t] & OWNER_MASK;
  const fallout = (t: number) => (state[t] & FALLOUT_MASK) !== 0;
  const stack: number[] = [start];
  const seedSpan = (from: number, to: number): boolean => {
    let inRun = false;
    let met = false;
    for (let t = from; t <= to; t++) {
      if (visited[t] < areaGen && owner(t) === me) {
        if (!inRun) {
          stack.push(t);
          inRun = true;
        }
      } else {
        inRun = false;
        met ||= fallout(t);
      }
    }
    return met;
  };
  let met = false;
  let size = 0;
  const lastRow = (h - 1) * w;
  while (stack.length > 0) {
    const seed = stack.pop()!;
    if (visited[seed] >= areaGen) continue;
    const rowStart = seed - (seed % w);
    const rowEnd = rowStart + w - 1;
    let l = seed;
    while (l > rowStart && visited[l - 1] < areaGen && owner(l - 1) === me) l--;
    let r = seed;
    while (r < rowEnd && visited[r + 1] < areaGen && owner(r + 1) === me) r++;
    for (let t = l; t <= r; t++) visited[t] = tGen;
    size += r - l + 1;
    met ||= (l > rowStart && fallout(l - 1)) || (r < rowEnd && fallout(r + 1));
    if (rowStart > 0) met = seedSpan(l - w, r - w) || met;
    if (rowStart < lastRow) met = seedSpan(l + w, r + w) || met;
  }
  return { size, met };
}

function randomGrid(rng: () => number, w: number, h: number, players: number): Grid {
  const n = w * h;
  const state = new Uint16Array(n);
  for (let t = 0; t < n; t++) {
    const r = rng();
    const owner = r < 0.15 ? 0 : 1 + Math.floor(rng() * players);
    const fall = rng() < 0.05 ? FALLOUT_MASK : 0;
    state[t] = owner | fall;
  }
  return { w, h, state, visited: new Uint32Array(n) };
}

const addonPath = buildFloodKernel();
const native = createRequire(import.meta.url)(addonPath) as {
  floodComponent(state: Uint16Array, visited: Uint32Array, w: number, h: number, start: number,
    tGen: number, areaGen: number, me: number, ownerMask: number, falloutMask: number): number;
};

function seeded(seed: number): () => number {
  let s = seed >>> 0 || 1;
  return () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;
    return s / 4294967296;
  };
}

describe("native floodComponent (flood_kernel.cc)", () => {
  it("matches the engine reference on random grids, including stamps and fallout", () => {
    const rng = seeded(12345);
    let fallouts = 0;
    for (let trial = 0; trial < 300; trial++) {
      const w = 2 + Math.floor(rng() * 40);
      const h = 2 + Math.floor(rng() * 40);
      const players = 1 + Math.floor(rng() * 4);
      const base = randomGrid(rng, w, h, players);
      // Pre-stamp some tiles from earlier passes so the areaGen guard matters.
      const areaGen = 10 + Math.floor(rng() * 5);
      for (let t = 0; t < base.visited.length; t++) {
        if (rng() < 0.2) base.visited[t] = areaGen + Math.floor(rng() * 3) - 1;
        else if (rng() < 0.1) base.visited[t] = areaGen - 1;
      }
      const me = 1 + Math.floor(rng() * players);
      const owned: number[] = [];
      for (let t = 0; t < base.state.length; t++) if ((base.state[t] & OWNER_MASK) === me) owned.push(t);
      if (owned.length === 0) continue;
      const start = owned[Math.floor(rng() * owned.length)];
      if (base.visited[start] >= areaGen) continue;
      const tGen = areaGen + 1;

      const refGrid: Grid = { w, h, state: base.state.slice(), visited: base.visited.slice() };
      const natGrid: Grid = { w, h, state: base.state.slice(), visited: base.visited.slice() };
      const ref = referenceFlood(refGrid, start, tGen, areaGen, me);
      const packed = native.floodComponent(natGrid.state, natGrid.visited, w, h, start, tGen, areaGen, me,
        OWNER_MASK, FALLOUT_MASK);
      const size = Math.floor(packed / 2);
      const met = packed % 2 === 1;
      assert.equal(size, ref.size, `trial ${trial} size`);
      assert.equal(met, ref.met, `trial ${trial} fallout`);
      assert.deepEqual(natGrid.visited, refGrid.visited, `trial ${trial} visited stamps`);
      if (met) fallouts++;
    }
    assert.ok(fallouts > 0, "random grids should exercise the fallout path");
  });

  it("honours typed-array views with a byte offset", () => {
    const rng = seeded(777);
    const w = 17, h = 9, n = w * h;
    const base = randomGrid(rng, w, h, 2);
    const pad = 5;
    const stateBuf = new Uint16Array(n + pad);
    const visBuf = new Uint32Array(n + pad);
    stateBuf.set(base.state, pad);
    const state = stateBuf.subarray(pad);
    const visited = visBuf.subarray(pad);
    const areaGen = 3;
    const start = base.state.findIndex((v) => (v & OWNER_MASK) === 1);
    assert.ok(start >= 0);
    const refVisited = new Uint32Array(n);
    const ref = referenceFlood({ w, h, state: base.state.slice(), visited: refVisited }, start, 4, areaGen, 1);
    const packed = native.floodComponent(state, visited, w, h, start, 4, areaGen, 1, OWNER_MASK, FALLOUT_MASK);
    assert.equal(Math.floor(packed / 2), ref.size);
    assert.equal(packed % 2 === 1, ref.met);
    // The stamps must land in the offset view, not in the padding before it.
    assert.deepEqual(Array.from(visited), Array.from(refVisited));
    for (let t = 0; t < pad; t++) assert.equal(visBuf[t], 0);
  });
});
