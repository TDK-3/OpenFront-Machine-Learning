// SPDX-License-Identifier: AGPL-3.0-only
// Type declarations for store.mjs (dashboard aggregation over results/).

export interface DashboardGameRow {
  seed: string;
  outcome: string;
  finalShare: number;
  finalRank: number | null;
  minutes: number | null;
  at: string | null;
  primaryReason: string | null;
  aggressionIndex: number | null;
  source: string;
  /** Summary basename for drill-down (summary-sourced games only). */
  file: string | null;
}

export interface DashboardStatus {
  generatedAt: string;
  resultsDir: string;
  live: Record<string, unknown> | null;
  totals: {
    games: number; wins: number; deaths: number; timeouts: number; lost: number; errors: number;
    winRate: number; avgFinalShare: number; avgAggression: number | null;
    summaries: number; evalRows: number;
  };
  recentGames: DashboardGameRow[];
  recentEvents: Record<string, unknown>[];
  tune: { file: string; generations: Record<string, unknown>[] } | null;
}

export function getDashboardStatus(
  resultsDir: string,
  opts?: { now?: Date },
): DashboardStatus;

export interface GameDetail {
  file: string;
  seed: string;
  outcome: string;
  generatedAt: string | null;
  result: Record<string, unknown>;
  analysis: Record<string, unknown> | null;
  events: Record<string, unknown>[];
  series: { minute: number; share: number }[];
  seriesTruncated: boolean;
}

/** Bounded per-game drill-down; null for invalid/missing summary files. */
export function readGameDetail(resultsDir: string, file: string): GameDetail | null;
