// SPDX-License-Identifier: AGPL-3.0-only
// Type declarations for log.mjs (host-side leveled logging).

export type LogLevelName = "error" | "warn" | "info" | "debug" | "trace" | "off";
export const LOG_LEVELS: Readonly<Record<string, number>>;
export const LEVEL_NAMES: readonly string[];
export function parseLevel(value: unknown, fallback?: string): string;
export interface Logger {
  readonly level: string;
  error(msg: string, meta?: unknown): void;
  warn(msg: string, meta?: unknown): void;
  info(msg: string, meta?: unknown): void;
  debug(msg: string, meta?: unknown): void;
  trace(msg: string, meta?: unknown): void;
  child(scope: string): Logger;
  enabled(name: string): boolean;
}
export function createLogger(opts?: {
  level?: string;
  prefix?: string;
  namespace?: string;
  stream?: { write: (s: string) => void; isTTY?: boolean };
  env?: Record<string, string | undefined>;
  format?: string;
}): Logger;
export const log: Logger;
