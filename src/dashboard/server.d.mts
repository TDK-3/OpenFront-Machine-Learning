// SPDX-License-Identifier: AGPL-3.0-only
// Type declarations for server.mjs (tracking dashboard server).
import type { Server } from "node:http";
import type { Logger } from "../harness/log.mjs";

export interface DashboardControlOptions {
  /** Per-process CSRF/drive-by token (loopback-only enforcement in main()). */
  token?: string;
  /** Injection seam for tests: spawn one run child from argv. */
  spawnRun?: (argv: string[]) => unknown;
}

export interface DashboardServer extends Server {
  /** Ends SSE streams + watchers so server.close() can complete. */
  ofmlDispose?: () => void;
}

export function createDashboardServer(opts?: {
  resultsDir?: string;
  logger?: Logger;
  control?: DashboardControlOptions | null;
}): DashboardServer;

export function isLoopbackHost(host: string): boolean;

export type RunValidation =
  | { tool: "eval" | "tune"; argv: string[]; label: string }
  | { error: string };

export function validateRunRequest(body: unknown): RunValidation;

export function parseArgs(argv: string[]): {
  port: number;
  host: string;
  resultsDir?: string;
  control: boolean;
  help?: boolean;
};

export function main(argv?: string[]): number | undefined;
