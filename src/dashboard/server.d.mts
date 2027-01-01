// SPDX-License-Identifier: AGPL-3.0-only
// Type declarations for server.mjs (read-only tracking dashboard server).
import type { Server } from "node:http";
import type { Logger } from "../harness/log.mjs";

export function createDashboardServer(opts?: {
  resultsDir?: string;
  logger?: Logger;
}): Server;

export function parseArgs(argv: string[]): {
  port: number;
  host: string;
  resultsDir?: string;
  help?: boolean;
};

export function main(argv?: string[]): number | undefined;
