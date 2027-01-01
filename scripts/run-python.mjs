#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Cross-platform Python launcher.
 *
 *   node scripts/run-python.mjs <script.py> [args...]
 *   node scripts/run-python.mjs --list        (show resolution diagnostics)
 *
 * Resolves the right interpreter for this OS via src/platform/platform.mjs
 * (Windows: `py -3` → `python` → `python3`; Linux/macOS: `python3` →
 * `python`; OFML_PYTHON always first) and forwards the exit code. This is
 * what `npm run analyze` / `npm run proxy-fit` call, so no script or doc
 * needs to assume a `python3` binary exists (it often doesn't on Windows).
 */
import { spawnSync } from "node:child_process";
import { childSpawnOptions, HOST, pythonCandidates, resolvePythonCommand } from "../src/platform/platform.mjs";

const argv = process.argv.slice(2);

if (argv[0] === "--list") {
  console.log(`platform: ${HOST.name} (${HOST.nodePlatform}/${HOST.arch})`);
  for (const c of pythonCandidates()) console.log(`candidate: ${c.command} ${c.args.join(" ")}`.trimEnd());
  const found = resolvePythonCommand();
  console.log(found ? `resolved: ${found.command} ${found.args.join(" ")}`.trimEnd() : "resolved: (none found)");
  process.exit(found ? 0 : 2);
}

const script = argv[0];
if (!script || script.startsWith("-")) {
  console.error("usage: node scripts/run-python.mjs <script.py> [args...]  (or --list)");
  process.exit(2);
}

const py = resolvePythonCommand();
if (!py) {
  console.error(`[run-python] no working Python interpreter found on ${HOST.name}.`);
  console.error(`[run-python] ${HOST.pythonHint}`);
  console.error("[run-python] or set OFML_PYTHON to your python executable.");
  process.exit(2);
}

const r = spawnSync(py.command, [...py.args, script, ...argv.slice(1)], childSpawnOptions({ stdio: "inherit" }));
if (r.error) {
  console.error(`[run-python] failed to launch ${py.command}: ${r.error.message}`);
  process.exit(2);
}
process.exit(r.status ?? 1);
