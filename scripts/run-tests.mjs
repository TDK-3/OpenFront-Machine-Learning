#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Test runner with a wall-clock budget.
 *
 * `npm test` runs the node:test suite through this wrapper, which:
 *  - forwards the suite's exit code (0 = pass, non-zero = fail),
 *  - measures wall time and FAILS if it exceeds the budget
 *    (env OFML_TEST_BUDGET_MS, default 10000 ms),
 *  - kills the suite if it overruns (a hung test must fail fast, not
 *    hang CI forever).
 *
 * Baseline on the dev machine is ~1 s; 10 s is >10x headroom for slow CI
 * while still catching pathological slowdowns (accidental full-game
 * simulations in unit tests, unbounded loops, network waits). Raise the
 * budget only with a note in docs/10-pr-standard.md explaining why.
 * See docs/10-pr-standard.md § Tests must be fast.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { childSpawnOptions, killChild } from "../src/platform/platform.mjs";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");
const NO_BUDGET = process.argv.includes("--no-budget");
const BUDGET_MS = NO_BUDGET ? Number.POSITIVE_INFINITY : Number(process.env.OFML_TEST_BUDGET_MS ?? 10000);
if (!Number.isFinite(BUDGET_MS) || BUDGET_MS < 1000) {
  console.error(`[test] OFML_TEST_BUDGET_MS must be a number >= 1000, got ${process.env.OFML_TEST_BUDGET_MS}`);
  process.exit(2);
}

const testDir = path.join(ROOT, "tests");
const files = fs.readdirSync(testDir)
  .filter((f) => f.endsWith(".test.ts"))
  .sort()
  .map((f) => path.join(testDir, f));
if (!files.length) {
  console.error("[test] no tests/*.test.ts files found");
  process.exit(2);
}

const t0 = Date.now();
const child = spawn(process.execPath, ["--import", "tsx", "--test", ...files],
  childSpawnOptions({ stdio: "inherit", cwd: ROOT }));

let overran = false;
const killer = NO_BUDGET ? null : setTimeout(() => {
  overran = true;
  console.error(`[test] FAIL: suite exceeded ${BUDGET_MS} ms budget — killing it. Tests must be fast (docs/10-pr-standard.md).`);
  killChild(child);
}, BUDGET_MS);

child.on("error", (e) => {
  clearTimeout(killer);
  console.error(`[test] failed to start test runner: ${e}`);
  process.exit(1);
});

child.on("close", (code) => {
  clearTimeout(killer);
  const ms = Date.now() - t0;
  if (overran) {
    console.error(`[test] FAIL: ${ms} ms > ${BUDGET_MS} ms budget (killed)`);
    process.exit(1);
  }
  if (code !== 0) {
    console.error(`[test] FAIL: suite exited ${code} after ${ms} ms (budget ${BUDGET_MS} ms)`);
    process.exit(code ?? 1);
  }
  if (ms > BUDGET_MS) {
    console.error(`[test] FAIL: ${ms} ms > ${BUDGET_MS} ms budget`);
    process.exit(1);
  }
  console.log(NO_BUDGET ? `[test] PASS in ${ms} ms (budget disabled)` : `[test] PASS in ${ms} ms (budget ${BUDGET_MS} ms)`);
  process.exit(0);
});
