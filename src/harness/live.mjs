// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Live-status files for the tracking dashboard (docs/12-logging-dashboard.md).
 *
 * Eval/Tune atomically rewrite `results/live/status.json` as games finish
 * (write tmp + rename, so the dashboard never reads a torn file — rename
 * over an existing file works on Windows in Node). The dashboard server
 * is read-only and simply serves whatever is here; no IPC, no sockets
 * between the trainers and the UI, so training cannot be slowed or
 * broken by the dashboard being closed.
 */
import fs from "node:fs";
import path from "node:path";

let counter = 0;

/** Write the live status payload; returns the file path. Never throws to callers that pass onError. */
export function writeLiveStatus(resultsDir, payload, { onError } = {}) {
  const dir = path.join(resultsDir, "live");
  const target = path.join(dir, "status.json");
  try {
    fs.mkdirSync(dir, { recursive: true });
    const tmp = path.join(dir, `.status.${process.pid}.${counter++}.tmp`);
    fs.writeFileSync(tmp, JSON.stringify({ ...payload, updatedAt: new Date().toISOString() }));
    fs.renameSync(tmp, target);
  } catch (e) {
    if (onError) onError(e);
    else throw e;
  }
  return target;
}

/** Read the live status file (null when absent/corrupt — e.g. mid-rename on odd filesystems). */
export function readLiveStatus(resultsDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(resultsDir, "live", "status.json"), "utf8"));
  } catch {
    return null;
  }
}
