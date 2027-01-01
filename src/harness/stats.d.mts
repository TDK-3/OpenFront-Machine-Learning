// SPDX-License-Identifier: AGPL-3.0-only
// Type declarations for stats.mjs (plain JS harness module).
export const majors: (r: any) => number;
export const METRICS: Record<string, (r: any) => number>;
export function pairedStats(d: number[]): {
  n: number; mean: number; lo: number; hi: number; W: number; L: number; T: number; p: number;
} | null;
