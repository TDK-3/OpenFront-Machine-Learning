// SPDX-License-Identifier: AGPL-3.0-only
/**
 * STUB — only for type-checking this repo without a tools/game checkout.
 * The real NationExecution lives in the OpenFront engine
 * (packages/engine/src/execution/NationExecution.ts) and is provided
 * by scripts/setup-engine.mjs. Signatures mirror the real Execution
 * interface (init/tick/isActive/activeDuringSpawnPhase/playerID).
 * Do not copy this file into the engine.
 */
export class NationExecution {
  constructor(_gameID: string, _nation: unknown) {}
  init(_mg: unknown): void {}
  tick(_ticks: number): void {}
  restoreSnapshot(_state: unknown, _reader: unknown): void {}
  playerID(): string {
    return "";
  }
  isInitialized(): boolean {
    return false;
  }
  isActive(): boolean {
    return true;
  }
  activeDuringSpawnPhase(): boolean {
    return true;
  }
}
