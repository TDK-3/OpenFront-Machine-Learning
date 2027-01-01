// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Minimal type stubs for the OpenFront engine modules, so this repo
 * type-checks WITHOUT a tools/game checkout. When BotExecution.ts /
 * RealBotGame.ts are copied into the real engine by
 * scripts/setup-engine.mjs, the engine's own modules provide the real
 * types and this file is not present. Member sets mirror the v0.38.2
 * API surface BotExecution.ts touches (Game/Player interfaces in
 * packages/engine/src/game/Game.ts, executions in ExecutionManager.ts);
 * return types are loose (`any`) where the exact shape doesn't affect
 * the adapter's logic.
 */
declare module "@openfront/engine-api/game/GameMap" {
  export type TileRef = number;
}

declare module "@openfront/engine-api/game/GameTypes" {
  export enum PlayerType {
    Bot = "BOT",
    Human = "HUMAN",
    Nation = "NATION",
  }
  export enum UnitType {
    TransportShip = "Transport",
    Warship = "Warship",
    Shell = "Shell",
    SAMMissile = "SAMMissile",
    Port = "Port",
    AtomBomb = "Atom Bomb",
    HydrogenBomb = "Hydrogen Bomb",
    TradeShip = "Trade Ship",
    MissileSilo = "Missile Silo",
    DefensePost = "Defense Post",
    SAMLauncher = "SAM Launcher",
    City = "City",
    MIRV = "MIRV",
    MIRVWarhead = "MIRV Warhead",
    Train = "Train",
    Factory = "Factory",
  }
  export enum TerrainType {
    Plains,
    Highland,
    Mountain,
    Ocean,
    Impassable,
  }
  export enum Difficulty {
    Easy = "Easy",
    Medium = "Medium",
    Hard = "Hard",
    Impossible = "Impossible",
  }
  export enum GameType {
    Singleplayer = "Singleplayer",
    Public = "Public",
    Private = "Private",
  }
  export enum GameMode {
    FFA = "Free For All",
    Team = "Team",
  }
  export enum GameMapSize {
    Compact = "Compact",
    Normal = "Normal",
  }
  export type PlayerID = string;
  export type Gold = bigint;
  export interface PlayerInfo {
    id: string;
    name: string;
    playerType: PlayerType;
    [key: string]: unknown;
  }
  export class Nation {
    playerInfo: PlayerInfo;
    spawnCell?: { x: number; y: number } | undefined;
    constructor(a?: unknown, b?: unknown);
  }
}

declare module "@openfront/engine-api/Schemas" {
  export type GameID = string;
  export type ClientID = string;
  // Full GameStartInfo/GameConfig types come from the engine's zod schemas;
  // the runner builds plain literals and casts at the boundary.
  export type GameStartInfo = any;
  export type GameConfig = any;
}

declare module "@openfront/engine-api/game/MapFiles" {
  import type { GameMapSize } from "@openfront/engine-api/game/GameTypes";
  export interface MapManifest {
    [key: string]: unknown;
  }
  export interface MapFiles {
    map: any;
    mapSize: GameMapSize;
    manifest: MapManifest;
    mapBin?: Uint8Array;
    map4xBin?: Uint8Array;
    map16xBin?: Uint8Array;
  }
}

declare module "@openfront/engine/game/Game" {
  export interface Game {
    config(): any;
    players(): any[];
    allPlayers(): any[];
    player(id: string): any;
    hasPlayer(id: string): boolean;
    addPlayer(info: any): any;
    terraNullius(): any;
    owner(ref: number): any;
    ticks(): number;
    totalLandTiles(): number;
    numLandTiles(): number;
    width(): number;
    height(): number;
    x(ref: number): number;
    y(ref: number): number;
    ref(x: number, y: number): number;
    isValidCoord(x: number, y: number): boolean;
    isValidRef(ref: number): boolean;
    isLand(ref: number): boolean;
    hasOwner(ref: number): boolean;
    isImpassable(ref: number): boolean;
    terrainType(ref: number): number;
    forEachNeighbor(ref: number, cb: (n: number) => void): void;
    nations(): any[];
    units(...args: any[]): any[];
    unitInfo(type: any): any;
    inSpawnPhase(): boolean;
    getWinner(): any;
    addExecution(...execs: any[]): void;
    removeExecution(exec: any): void;
    executions(): any[];
    executeNextTick(): any;
    elapsedGameSeconds(): number;
  }
  export interface Player {
    id(): string;
    smallID(): number;
    name(): string;
    displayName(): string;
    type(): string;
    info(): any;
    isAlive(): boolean;
    isPlayer(): boolean;
    hasSpawned(): boolean;
    spawnTile(): number | undefined;
    numTilesOwned(): number;
    tiles(): any;
    borderTiles(): any;
    troops(): number;
    gold(): bigint;
    goldEarned(): bigint;
    unitCount(type: any): number;
    units(type?: any, type2?: any, type3?: any): any[];
    canBuild(type: any, tile: number): number | false;
    canUpgradeUnit(unit: any): boolean;
    findUnitToUpgrade(type: any, tile: number): any;
    sharesBorderWith(other: any): boolean;
    isAlliedWith(other: any): boolean;
    isFriendly(other: any): boolean;
    isOnSameTeam(other: any): boolean;
    team(): string | null;
    allianceWith(other: any): any;
    alliances(): any[];
    incomingAllianceRequests(): any[];
    outgoingAllianceRequests(): any[];
    canSendAllianceRequest(other: any): boolean;
    incomingAttacks(): any[];
    outgoingAttacks(): any[];
    canAttackPlayer(p: any): boolean;
    isTraitor(): boolean;
    isDisconnected(): boolean;
    inDoomsdayClock(): boolean;
    doomsdayClockTicks(): number;
    lastTileChange(): number;
    largestClusterBoundingBox: { min: { x: number; y: number }; max: { x: number; y: number } } | null;
  }
}

declare module "@openfront/engine/execution/AttackExecution" {
  export class AttackExecution {
    constructor(...args: any[]);
  }
}
declare module "@openfront/engine/execution/ConstructionExecution" {
  export class ConstructionExecution {
    constructor(...args: any[]);
  }
}
declare module "@openfront/engine/execution/SpawnExecution" {
  export class SpawnExecution {
    constructor(...args: any[]);
  }
}
declare module "@openfront/engine/execution/TransportShipExecution" {
  export class TransportShipExecution {
    constructor(...args: any[]);
  }
}
declare module "@openfront/engine/execution/RetreatExecution" {
  export class RetreatExecution {
    constructor(...args: any[]);
  }
}
declare module "@openfront/engine/execution/DonateTroopExecution" {
  export class DonateTroopsExecution {
    constructor(...args: any[]);
  }
}
declare module "@openfront/engine/execution/DonateGoldExecution" {
  export class DonateGoldExecution {
    constructor(...args: any[]);
  }
}
declare module "@openfront/engine/execution/UpgradeStructureExecution" {
  export class UpgradeStructureExecution {
    constructor(...args: any[]);
  }
}
declare module "@openfront/engine/execution/alliance/AllianceRequestExecution" {
  export class AllianceRequestExecution {
    constructor(...args: any[]);
  }
}
declare module "@openfront/engine/execution/alliance/AllianceExtensionExecution" {
  export class AllianceExtensionExecution {
    constructor(...args: any[]);
  }
}
declare module "@openfront/engine/execution/alliance/BreakAllianceExecution" {
  export class BreakAllianceExecution {
    constructor(...args: any[]);
  }
}
declare module "@openfront/engine/execution/bot/BotExecution" {
  import type { BotParams } from "./params.js";
  import type { Nation } from "@openfront/engine-api/game/GameTypes";
  import type { EventSink } from "./events.js";
  import type { ViewRecorder } from "./recordViews.js";
  export class BotExecution {
    constructor(gameID: string, nation: Nation, params?: BotParams, opts?: { events?: EventSink; actor?: string; nationFallback?: boolean; recordView?: ViewRecorder; recordEveryTicks?: number });
    setEventSink(sink: EventSink, actor?: string): void;
    getParams(): BotParams;
  }
  export const AUTOPLAY_PARAMS: BotParams;
  export const DEFAULT_PARAMS: BotParams;
}
declare module "@openfront/engine/GameRunner" {
  export function createGameRunner(...args: any[]): Promise<any>;
  export function createGameRunnerFromSnapshot(...args: any[]): Promise<any>;
}
declare module "@openfront/engine-lib/PseudoRandom" {
  export class PseudoRandom {
    constructor(seed: number);
    nextInt(min: number, max: number): number;
    next(): number;
    chance(n: number): boolean;
  }
}
declare module "@openfront/engine-lib/Util" {
  export function simpleHash(s: string): number;
}
