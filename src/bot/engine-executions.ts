// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Engine-execution shim — the ONE runtime seam between the bot brain
 * and the real engine's Execution classes + enums.
 *
 * Why: BotExecution.ts must be importable in this repo's unit tests
 * (no tools/game checkout, no @openfront/* packages installed), so it
 * cannot value-import from engine packages. Instead it imports from
 * "./engine-executions.js":
 *
 *  - In this repo, THIS file provides faithful stubs: enum values are
 *    the real v0.38.2 strings, execution classes record their
 *    constructor args so tests can assert what the adapter queued.
 *  - scripts/setup-engine.mjs copies the bot brain into
 *    tools/game/packages/engine/src/execution/bot/ and then OVERWRITES
 *    engine-executions.ts there with re-exports of the real engine
 *    classes (../AttackExecution etc.). Same import path, real types.
 *
 * Keep the export list in sync with the generator template in
 * scripts/setup-engine.mjs. See docs/03-architecture.md.
 */

export const PlayerType = {
  Bot: "BOT",
  Human: "HUMAN",
  Nation: "NATION",
} as const;
export type PlayerType = (typeof PlayerType)[keyof typeof PlayerType];

export const UnitType = {
  TransportShip: "Transport",
  Warship: "Warship",
  Shell: "Shell",
  SAMMissile: "SAMMissile",
  Port: "Port",
  AtomBomb: "Atom Bomb",
  HydrogenBomb: "Hydrogen Bomb",
  TradeShip: "Trade Ship",
  MissileSilo: "Missile Silo",
  DefensePost: "Defense Post",
  SAMLauncher: "SAM Launcher",
  City: "City",
  MIRV: "MIRV",
  MIRVWarhead: "MIRV Warhead",
  Train: "Train",
  Factory: "Factory",
} as const;
export type UnitType = (typeof UnitType)[keyof typeof UnitType];

export const TerrainType = {
  Plains: 0,
  Highland: 1,
  Mountain: 2,
  Ocean: 3,
  Impassable: 4,
} as const;
export type TerrainType = (typeof TerrainType)[keyof typeof TerrainType];

export const Difficulty = {
  Easy: "Easy",
  Medium: "Medium",
  Hard: "Hard",
  Impossible: "Impossible",
} as const;
export type Difficulty = (typeof Difficulty)[keyof typeof Difficulty];

/** Deterministic FNV-1a hash (stub for the engine's simpleHash). */
export function simpleHash(s: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Mulberry32 PRNG (stub for the engine's PseudoRandom; same call semantics). */
export class PseudoRandom {
  private state: number;
  constructor(seed: number) {
    this.state = (seed >>> 0) || 1;
  }
  private next01(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  next(): number {
    return this.next01();
  }
  /** Integer in [min, max] inclusive, matching engine PseudoRandom. */
  nextInt(min: number, max: number): number {
    return min + Math.floor(this.next01() * (max - min + 1));
  }
  /** True with probability 1/n, matching engine PseudoRandom.chance. */
  chance(n: number): boolean {
    return this.next01() * n < 1;
  }
}

/** Stub for the engine's nation structure placement scorer. */
export class NationStructurePlacement {
  constructor(..._args: any[]) {}
  startRound(): void {}
  hasCoastalTiles(): boolean { return false; }
  spawnTile(..._args: any[]): null { return null; }
}

// Execution stubs: record constructor args for test assertions. In the
// engine these are replaced by the real classes (see header).
class StubExecution {
  constructor(public readonly args: unknown[]) {}
}
export class AttackExecution extends StubExecution { constructor(...args: any[]) { super(args); } }
export class ConstructionExecution extends StubExecution { constructor(...args: any[]) { super(args); } }
export class SpawnExecution extends StubExecution { constructor(...args: any[]) { super(args); } }
export class TransportShipExecution extends StubExecution { constructor(...args: any[]) { super(args); } }
export class RetreatExecution extends StubExecution { constructor(...args: any[]) { super(args); } }
export class DonateTroopsExecution extends StubExecution { constructor(...args: any[]) { super(args); } }
export class DonateGoldExecution extends StubExecution { constructor(...args: any[]) { super(args); } }
export class UpgradeStructureExecution extends StubExecution { constructor(...args: any[]) { super(args); } }
export class AllianceRequestExecution extends StubExecution { constructor(...args: any[]) { super(args); } }
export class AllianceExtensionExecution extends StubExecution { constructor(...args: any[]) { super(args); } }
export class BreakAllianceExecution extends StubExecution { constructor(...args: any[]) { super(args); } }

// Snapshot registration helpers (stub for the engine's execSnapshotType +
// zod's z). In-engine the setup generator re-exports the real ones.
export const z = {
  object: (_shape: Record<string, unknown>) => ({
    passthrough: () => ({}),
  }),
};
export function execSnapshotType(def: { name: string; version: number; schema: unknown; cls: () => unknown }) {
  return {
    name: def.name,
    version: def.version,
    write: (data: unknown) => ({ t: def.name, v: def.version, d: data }),
  };
}
