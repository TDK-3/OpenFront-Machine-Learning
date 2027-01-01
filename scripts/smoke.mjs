#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Smoke test (cross-platform core; wrapped by smoke.ps1 / smoke.cmd on
 * Windows and smoke.sh on Linux/macOS):
 *   1. one headless mock game (BotGame),
 *   2. a tiny paired eval (Eval.mjs, 6 seeds × 2 sets),
 *   3. analysis of the eval output (platform-resolved Python; skipped
 *      with a warning when no interpreter is installed).
 * No engine checkout or network needed. Exits non-zero on any failure —
 * the Node equivalent of the old `set -e` + `pipefail` shell version.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { childSpawnOptions, HOST, resolvePythonCommand } from "../src/platform/platform.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const MAX_BUFFER = 8 * 1024 * 1024;

function run(args, opts = {}) {
  return spawnSync(process.execPath, args, childSpawnOptions({ cwd: ROOT, ...opts }));
}

function fail(step, detail) {
  console.error(`[smoke] FAIL at ${step}${detail ? `: ${detail}` : ""}`);
  process.exit(1);
}

function main() {
  console.log("== BotGame (mock engine) ==");
  const game = run(
    ["--import", "tsx", path.join(ROOT, "src/harness/BotGame.ts"),
      "--seed", "s1", "--difficulty", "Impossible", "--maxMin", "5", "--fast"],
    { encoding: "utf8", maxBuffer: MAX_BUFFER },
  );
  if (game.stderr) process.stderr.write(game.stderr);
  const line = (game.stdout ?? "").trim().split(/\r?\n/).filter((l) => l.startsWith("{")).pop();
  let d;
  try {
    d = line ? JSON.parse(line) : null;
  } catch {
    d = null;
  }
  if (game.status !== 0 || !d) fail("BotGame", game.error ? game.error.message : `exit ${game.status}`);
  console.log(`outcome ${d.outcome} share ${Number(d.finalShare ?? 0).toFixed(3)} rank ${d.finalRank}`);

  console.log("== Eval (6 seeds, 2 sets) ==");
  const evalRun = run([
    path.join(ROOT, "src/harness/Eval.mjs"),
    "--seeds", "6", "--maxMin", "8", "--jobs", "2", "--tag", "smoke",
    "--sets", '[{},{"trigger":0.7}]',
  ]);
  if (evalRun.error) fail("Eval", evalRun.error.message);
  if (evalRun.status !== 0) fail("Eval", `exit ${evalRun.status}`);

  console.log("== Analyze ==");
  const resultsFile = path.join(ROOT, "results", "eval_smoke.jsonl");
  const py = resolvePythonCommand();
  if (!py) {
    console.log(`[smoke] no Python found on ${HOST.name} — skipping analysis step (BotGame + Eval passed).`);
    console.log(`[smoke] ${HOST.pythonHint}`);
  } else if (!fs.existsSync(resultsFile)) {
    console.log("[smoke] results/eval_smoke.jsonl missing — skipping analysis step.");
  } else {
    const a = spawnSync(py.command, [...py.args, path.join(ROOT, "tools/analysis/analyze_runs.py"), resultsFile],
      childSpawnOptions({ cwd: ROOT }));
    if (a.error) fail("Analyze", a.error.message);
    if (a.status !== 0) fail("Analyze", `exit ${a.status}`);
  }

  console.log("smoke OK");
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exit(main());
