// SPDX-License-Identifier: AGPL-3.0-only
// Type declarations for live.mjs (dashboard live-status files).

export interface LiveStatusPayload {
  tool?: string;
  updatedAt?: string;
  [key: string]: unknown;
}

export function writeLiveStatus(
  resultsDir: string,
  payload: LiveStatusPayload,
  opts?: { onError?: (e: Error) => void },
): string;
export function readLiveStatus(resultsDir: string): LiveStatusPayload | null;
