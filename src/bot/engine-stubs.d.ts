// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Minimal type stubs for the OpenFront engine modules, so this repo
 * type-checks WITHOUT a tools/game checkout. When BotExecution.ts is
 * copied into the real engine by scripts/setup-engine.mjs, the engine's
 * own modules provide the real types and this file is not present.
 * These stubs intentionally declare only what BotExecution.ts touches.
 */
declare module "@openfront/engine/game/Game" {
  export interface Game {
    config(): any;
    players(): any[];
    player(id: string): any;
    ticks(): number;
    numLandTiles(): number;
    borderSize(a: any, b: any): number;
    distance(a: any, b: any): number;
    incomingTroops(p: any): number;
    outgoingTroops(a: any, b: any): number;
    freeLandBorderTiles(p: any): number;
    spawn(p: any, tile: number): void;
    attack(a: any, b: any, ratio: number): void;
    boat(a: any, b: any, troops: number): void;
    build(p: any, unit: string, tile?: number): void;
    requestAlliance(a: any, b: any): void;
    renewAlliance(a: any, b: any): void;
    breakAlliance(a: any, b: any): void;
    nuke(a: any, b: any, kind: string): void;
  }
  export interface Player {
    id(): string;
    name(): string;
    type(): string;
    isAlive(): boolean;
    numTilesOwned(): number;
    troops(): number;
    maxTroops(): number;
    gold(): number;
    isAlly(p: any): boolean;
    isTraitor(): boolean;
    isAFK(): boolean;
    numUnits(u: string): number;
    cityLevels(): number;
    goldIncome(): number;
  }
}
declare module "@openfront/engine-api/game/GameTypes" {
  export class Nation {
    playerInfo: { id: string };
    constructor(a?: any, b?: any);
  }
  export enum Difficulty {
    Easy = "Easy",
    Medium = "Medium",
    Hard = "Hard",
    Impossible = "Impossible",
  }
}
declare module "@openfront/engine-lib/PseudoRandom" {
  export class PseudoRandom {
    constructor(seed: number);
    nextInt(min: number, max: number): number;
    next(): number;
  }
}
declare module "@openfront/engine-lib/Util" {
  export function simpleHash(s: string): number;
}
