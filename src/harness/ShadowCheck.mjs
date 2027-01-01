// SPDX-License-Identifier: AGPL-3.0-only
/**
 * ShadowCheck — headless determinism core for the browser shadow engine
 * (roadmap #2, TODO item 3).
 *
 * Runs the same seed/params three ways on the real engine:
 *   1. uninterrupted to --maxMin,
 *   2. stopped at --snapAt with a GameRunner snapshot written,
 *   3. restored from that snapshot (fresh BotExecution, same params)
 *      and continued to the same total minute.
 * Then diffs checkpoints/outcome/final share between (1) and (3).
 *
 * What this measures: how much divergence the snapshot/restore round
 * trip itself introduces. The engine state is restored from the
 * snapshot, but the bot execution is rebuilt fresh (engine snapshots
 * store bot slots as plain NationExecutions — see BotExecution.ts),
 * so adapter-ephemeral state (seen opponents, alliance cooldowns,
 * pending-episode stamps) legitimately resets. A browser shadow
 * engine faces exactly the same reset because it re-simulates with
 * its own fresh bot instance; this harness quantifies that floor.
 *
 * Usage:
 *   node src/harness/ShadowCheck.mjs [--name shadow1] [--seed s1]
 *     [--map Oceania] [--compact] [--difficulty Medium]
 *     [--snapAt 1] [--maxMin 6] [--params {...}] [--strict]
 *
 * Writes results/shadow-<name>.json (and the .snap next to it, both
 * gitignored) and prints a one-line verdict. Exit 0 unless a run
 * errors; with --strict, exit 1 unless the resumed run is EXACT.
 * Requires the real engine checkout (scripts/setup-engine.mjs) —
 * mock-engine snapshots are not a thing.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const BOTGAME = path.join(HERE, "BotGame.ts");
const RESULTS = path.join(ROOT, "results");

const arg = (name, def = "") => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 && i + 1 < process.argv.length ? process.argv[i + 1] : def;
};
const has = (name) => process.argv.includes(`--${name}`);
const fail = (m) => { console.error(`[ShadowCheck] ${m}`); process.exit(2); };

const NAME = arg("name", "shadow1");
if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(NAME) || NAME.includes("..")) fail(`--name must be a safe file-name stem, got ${NAME}`);
const SEED = arg("seed", "shadow1");
const MAP = arg("map", "Oceania");
const DIFF = arg("difficulty", "Medium");
const SNAP_AT = Number(arg("snapAt", "1"));
const MAX_MIN = Number(arg("maxMin", "6"));
const PARAMS = arg("params", "");
const TIMEOUT_MS = Math.max(10, Number(arg("timeoutSec", "600")) || 600) * 1000;
if (!Number.isFinite(SNAP_AT) || SNAP_AT <= 0) fail(`--snapAt must be > 0 minutes, got ${arg("snapAt", "1")}`);
if (!Number.isFinite(MAX_MIN) || MAX_MIN <= SNAP_AT) fail(`--maxMin must exceed --snapAt, got ${arg("maxMin", "6")}`);
if (PARAMS) { try { JSON.parse(PARAMS); } catch (e) { fail(`--params is not valid JSON: ${e.message}`); } }

const snapPath = path.join(RESULTS, `shadow-${NAME}.snap`);
const outPath = path.join(RESULTS, `shadow-${NAME}.json`);

function run(label, extra) {
  const args = [
    "--import", "tsx", BOTGAME,
    "--seed", SEED, "--difficulty", DIFF, "--map", MAP,
    "--bot", "us", "--autoplay", "--fast", "--noEventLog",
    ...(has("compact") ? ["--compact"] : []),
    ...(PARAMS ? ["--params", PARAMS] : []),
    ...extra,
  ];
  const started = Date.now();
  const r = spawnSync(process.execPath, args, { cwd: ROOT, encoding: "utf8", timeout: TIMEOUT_MS, maxBuffer: 16 * 1024 * 1024 });
  const line = (r.stdout ?? "").trim().split("\n").filter((l) => l.startsWith("{")).pop();
  let parsed = null;
  try { parsed = JSON.parse(line); } catch { /* handled below */ }
  if (r.error) fail(`${label} run failed to spawn: ${r.error.message}`);
  if (!parsed || parsed.outcome === "error") {
    fail(`${label} run errored (status=${r.status}): ${(r.stderr ?? "").trim().split("\n").slice(-3).join(" | ")}`);
  }
  console.error(`[ShadowCheck] ${label}: outcome=${parsed.outcome} finalShare=${(parsed.finalShare ?? 0).toFixed(4)} minutes=${parsed.minutes} (${((Date.now() - started) / 1000).toFixed(0)}s)`);
  return parsed;
}

const base = ["--maxMin", String(MAX_MIN)];
const uninterrupted = run("uninterrupted", [...base]);
const snapped = run("snap", [...base, "--snapAt", String(SNAP_AT), "--snapOut", snapPath]);
if (!fs.existsSync(snapPath)) fail(`snapshot was not written to ${snapPath} (snap run outcome=${snapped.outcome})`);
const resumed = run("resumed", ["--maxMin", String(MAX_MIN - SNAP_AT), "--fromSnap", snapPath]);

// Diff uninterrupted vs resumed on post-snap checkpoints.
const cpRows = [];
for (const key of ["5m", "10m", "15m", "20m", "30m"]) {
  const a = uninterrupted.checkpoints?.[key];
  const b = resumed.checkpoints?.[key];
  if (!a && !b) continue;
  cpRows.push({
    checkpoint: key,
    uninterrupted: a ?? null,
    resumed: b ?? null,
    shareDiff: a && b ? Math.abs(a.share - b.share) : null,
    rankDiff: a && b ? Math.abs(a.rank - b.rank) : null,
  });
}
const maxShareDiff = cpRows.reduce((m, r) => Math.max(m, r.shareDiff ?? 0), 0);
const finalShareDiff = Math.abs((uninterrupted.finalShare ?? 0) - (resumed.finalShare ?? 0));
const outcomeMatch = uninterrupted.outcome === resumed.outcome;
const allRanksMatch = cpRows.every((r) => r.rankDiff === 0);
const verdict =
  outcomeMatch && finalShareDiff < 1e-9 && maxShareDiff < 1e-9 && allRanksMatch ? "EXACT" :
  outcomeMatch && finalShareDiff < 0.002 && maxShareDiff < 0.002 ? "CLOSE" : "DIVERGED";

const report = {
  name: NAME, seed: SEED, map: MAP, difficulty: DIFF,
  compact: has("compact"), snapAtMin: SNAP_AT, maxMin: MAX_MIN,
  params: PARAMS ? JSON.parse(PARAMS) : null,
  snapBytes: fs.statSync(snapPath).size,
  snapShare: snapped.finalShare ?? null,
  verdict, outcomeMatch, maxShareDiff, finalShareDiff,
  checkpoints: cpRows,
  uninterrupted: { outcome: uninterrupted.outcome, finalShare: uninterrupted.finalShare, finalRank: uninterrupted.finalRank, minutes: uninterrupted.minutes, deathMin: uninterrupted.deathMin },
  resumed: { outcome: resumed.outcome, finalShare: resumed.finalShare, finalRank: resumed.finalRank, minutes: resumed.minutes, deathMin: resumed.deathMin },
};
fs.mkdirSync(RESULTS, { recursive: true });
fs.writeFileSync(outPath, JSON.stringify(report, null, 2) + "\n");
console.log(`[ShadowCheck] verdict=${verdict} outcomeMatch=${outcomeMatch} maxShareDiff=${maxShareDiff.toFixed(6)} finalShareDiff=${finalShareDiff.toFixed(6)} -> ${path.relative(ROOT, outPath)}`);
if (has("strict") && verdict !== "EXACT") process.exit(1);
