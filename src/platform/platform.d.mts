// SPDX-License-Identifier: AGPL-3.0-only
// Type declarations for platform.mjs (plain-JS host layer; see platform.mjs).

export interface PlatformEntry {
  key: string;
  name: string;
  isWindows: boolean;
  isPOSIX: boolean;
  python: readonly { command: string; args: readonly string[] }[];
  npm: string;
  npx: string;
  scriptExt: string;
  shellName: string;
  pythonHint: string;
}

export interface HostPlatform extends PlatformEntry {
  nodePlatform: string;
  arch: string;
}

export const HOST: HostPlatform;
export const PLATFORMS: Record<string, PlatformEntry>;

export function platformFor(nodePlatform?: string): PlatformEntry;
export function hostPlatform(env?: Record<string, string | undefined>): PlatformEntry;
export function cpuCount(): number;
export function capJobs(
  desired: number,
  opts?: { env?: Record<string, string | undefined>; cpus?: number },
): number;
export function defaultJobs(opts?: {
  env?: Record<string, string | undefined>;
  cpus?: number;
  reserve?: number;
}): number;
export function pythonCandidates(
  platform?: PlatformEntry | string,
  env?: Record<string, string | undefined>,
): { command: string; args: string[] }[];
export function resolvePythonCommand(opts?: {
  platform?: PlatformEntry | string;
  env?: Record<string, string | undefined>;
  probe?: (cand: { command: string; args: string[] }) => boolean;
}): { command: string; args: string[] } | null;
export function npmSpawnSpec(opts?: {
  platform?: PlatformEntry;
  execPath?: string;
  exists?: (p: string) => boolean;
}): { command: string; args: string[]; needsShell: boolean };
export function npxSpawnSpec(opts?: {
  platform?: PlatformEntry;
  execPath?: string;
  exists?: (p: string) => boolean;
}): { command: string; args: string[]; needsShell: boolean };
export function childSpawnOptions<T extends object>(extra?: T): T & { windowsHide: true };
export function killChild(child: { kill: (signal?: string) => void }, signal?: string): void;
export function spawnStatus(command: string, args?: string[], opts?: object): import("node:child_process").SpawnSyncReturns<Buffer>;
export function runChecked(command: string, args?: string[], opts?: { hint?: string } & object): import("node:child_process").SpawnSyncReturns<Buffer>;
export function gitHint(platform?: PlatformEntry): string;
export function displayPath(p: string, cwd?: string): string;
export function wrapperScript(task: string, platform?: PlatformEntry): string;
export function wrapperInvocation(task: string, args?: string, platform?: PlatformEntry): string;
