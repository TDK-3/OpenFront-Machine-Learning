#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Training-run driver (cross-platform core; wrapped by
 * run-local-training.ps1/.sh and run-online-ffa-training.ps1/.sh):
 *
 *   node scripts/run-training.mjs --mode local  [--seeds 64] [--maxMin 45]
 *   node scripts/run-training.mjs --mode online [--seeds 64] [--maxMin 75]
 *   node scripts/run-training.mjs --mode local 64 45        (positional compat)
 *
 * Runs the paired Eval for the mode, then summarizes with the Python
 * analysis tool when available. Parallel jobs are capped for this machine
 * via the platform layer (OFML_JOBS overrides) — a hardcoded `--jobs 16`
 * must not oversubscribe a small laptop.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { capJobs, childSpawnOptions, HOST, resolvePythonCommand } from "../src/platform/platform.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CANDIDATE = { trigger: 0.55, defK: 0.75, defMin: 0.15, counter: 1, dump: 1 };

const MODES = {
  local: {
    label: "local vs bots (Impossible, paired phaseFit)",
    difficulty: "Impossible", defaultMaxMin: 45, jobs: 14, tag: "local", metric: "phaseFit", extra: ["--roulette"],
  },
  online: {
    label: "online FFA mix (roulette stand-ins, fit)",
    difficulty: "Medium", defaultMaxMin: 75, jobs: 16, tag: "online", metric: "fit",
    extra: ["--roulette", "--bot", "us", "--autoplay"],
    hopeless: true,
  },
};

function parseArgs(argv) {
  const out = { mode: "local", seeds: 64, maxMin: undefined, positional: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--mode") out.mode = argv[++i] ?? "";
    else if (a === "--seeds") out.seeds = Number(argv[++i]);
    else if (a === "--maxMin") out.maxMin = Number(argv[++i]);
    else if (a === "--help" || a === "-h") out.help = true;
    else if (a.startsWith("-")) throw new Error(`unknown flag: ${a}`);
    else out.positional.push(a);
  }
  if (out.positional.length >= 1 && argv.every((a) => !a.startsWith("--seeds"))) out.seeds = Number(out.positional[0]);
  if (out.positional.length >= 2) out.maxMin = Number(out.positional[1]);
  return out;
}

export function main(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    console.error(`[train] ${e.message}`);
    return 2;
  }
  if (args.help) {
    console.log("usage: node scripts/run-training.mjs --mode local|online [--seeds N] [--maxMin M]");
    console.log("       node scripts/run-training.mjs --mode local [seeds] [maxMin]");
    console.log("env: OFML_JOBS caps parallel games (default: script default capped at CPU count)");
    return 0;
  }
  const cfg = MODES[args.mode];
  if (!cfg) {
    console.error(`[train] --mode must be one of: ${Object.keys(MODES).join(", ")} (got ${args.mode})`);
    return 2;
  }
  const seeds = args.seeds;
  const maxMin = args.maxMin ?? cfg.defaultMaxMin;
  if (!Number.isInteger(seeds) || seeds < 1) { console.error(`[train] seeds must be a positive integer, got ${args.seeds}`); return 2; }
  if (!Number.isFinite(maxMin) || maxMin <= 0 || maxMin > 1000) { console.error(`[train] maxMin must be in (0,1000], got ${maxMin}`); return 2; }

  const jobs = capJobs(cfg.jobs);
  console.log(`== Eval: ${cfg.label} ==`);
  console.log(`[train] platform=${HOST.name} seeds=${seeds} maxMin=${maxMin} jobs=${jobs}`);
  const sets = JSON.stringify([{}, CANDIDATE]);
  const evalArgs = [
    path.join(ROOT, "src/harness/Eval.mjs"),
    "--difficulty", cfg.difficulty, "--seeds", String(seeds), "--maxMin", String(maxMin),
    "--jobs", String(jobs), "--tag", cfg.tag, "--metric", cfg.metric,
    "--sets", sets,
    ...(cfg.hopeless ? ["--hopeless"] : []),
    ...(cfg.extra.length ? ["--extra", cfg.extra.join(" ")] : []),
  ];
  const r = spawnSync(process.execPath, evalArgs, childSpawnOptions({ cwd: ROOT }));
  if (r.error) { console.error(`[train] failed to launch Eval: ${r.error.message}`); return 1; }
  if (r.status !== 0) return r.status ?? 1;

  console.log("== Analyze ==");
  const resultsFile = path.join(ROOT, "results", `eval_${cfg.tag}.jsonl`);
  const py = resolvePythonCommand();
  if (!py) {
    console.log(`[train] no Python found on ${HOST.name} — skipping analysis (eval results are in results/eval_${cfg.tag}.jsonl).`);
    console.log(`[train] ${HOST.pythonHint}`);
    return 0;
  }
  if (!fs.existsSync(resultsFile)) {
    console.log(`[train] ${path.join("results", `eval_${cfg.tag}.jsonl`)} not found — skipping analysis.`);
    return 0;
  }
  const a = spawnSync(py.command, [...py.args, path.join(ROOT, "tools/analysis/analyze_runs.py"), resultsFile],
    childSpawnOptions({ cwd: ROOT }));
  if (a.error) { console.error(`[train] analysis failed to launch: ${a.error.message}`); return 1; }
  return a.status ?? 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main());
}
