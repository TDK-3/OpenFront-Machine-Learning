#!/usr/bin/env node
// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Engine setup (cross-platform core; wrapped by setup-engine.ps1/.cmd on
 * Windows — the primary platform — and setup-engine.sh on Linux/macOS).
 *
 *   node scripts/setup-engine.mjs [--commit v0.38.2] [--dry-run]
 *
 * Downloads OpenFrontIO at the pinned version into tools/game/, applies
 * engine-patch/autoplay.patch and native-flood.patch, copies the bot brain + harness + platform
 * layer in, and installs dependencies. Idempotent: re-running does not
 * fail on an already-applied patch, and refuses to continue if the patch
 * neither applies nor is already applied. `--dry-run` prints the plan
 * (resolved commands included) without touching the network or disk.
 *
 * Pattern adapted from the reference bot (Deeznull2/openfront-bot
 * setup.sh). The engine is AGPL-3.0 (openfrontio/OpenFrontIO); see NOTICE.
 * All OS differences (git/npm invocation, paths, hints) go through
 * src/platform/platform.mjs — this file contains no platform branches
 * beyond calling it. See docs/11-platforms.md.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import {
  childSpawnOptions, gitHint, HOST, npmSpawnSpec, runChecked, spawnStatus,
} from "../src/platform/platform.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_COMMIT = "v0.38.2";
const ENGINE_URL = "https://github.com/openfrontio/OpenFrontIO.git";
const BOT_FILES = ["BotExecution.ts", "engine-executions.ts", "params.ts", "policy.ts", "types.ts", "events.ts", "spawn.ts", "attack.ts", "economy.ts", "diplomacy.ts", "navy.ts", "nukes.ts", "recordViews.ts"];
const BRAIN_FILES = BOT_FILES.slice(1); // policy imports every concern file
const HARNESS_FILES = ["BotGame.ts", "RealBotGame.ts", "mockEngine.ts", "Eval.mjs", "Tune.mjs", "stats.mjs", "log.mjs", "log.d.mts", "live.mjs", "eventLog.ts", "roulette.ts"];

function parseArgs(argv) {
  const out = { commit: DEFAULT_COMMIT, dryRun: false, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--commit") out.commit = argv[++i] ?? "";
    else if (a === "--dry-run") out.dryRun = true;
    else if (a === "--help" || a === "-h") out.help = true;
    else throw new Error(`unknown flag: ${a}`);
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(out.commit) || out.commit.includes("..")) {
    throw new Error(`--commit must be a tag/branch name, got ${out.commit}`);
  }
  return out;
}

function printPlan(gameDir, commit, npmSpec) {
  console.log(`[setup] platform: ${HOST.name} (${HOST.nodePlatform}/${HOST.arch})`);
  console.log(`[setup] engine dir: ${gameDir}`);
  console.log(`[setup] commit/tag: ${commit}`);
  console.log(`[setup] npm invocation: ${npmSpec.command} ${npmSpec.args.join(" ")}`.trimEnd());
  console.log("[setup] steps: clone (if needed) → fetch tag → checkout → apply/verify autoplay.patch + native-flood.patch");
  console.log(`[setup]        → copy ${BOT_FILES.length} bot files to packages/engine/src/execution/bot/`);
  console.log(`[setup]        → copy harness (${HARNESS_FILES.join(", ")}) + platform layer to tests/`);
  console.log("[setup]        → npm ci (fallback: npm run inst)");
}

export function main(argv = process.argv.slice(2)) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    console.error(`[setup] ${e.message}`);
    return 2;
  }
  if (args.help) {
    console.log("usage: node scripts/setup-engine.mjs [--commit v0.38.2] [--dry-run]");
    return 0;
  }

  const gameDir = path.join(ROOT, "tools", "game");
  const npmSpec = npmSpawnSpec();
  if (args.dryRun) {
    console.log("[setup] dry run — no changes will be made:");
    printPlan(gameDir, args.commit, npmSpec);
    return 0;
  }

  const git = spawnStatus("git", ["--version"], { stdio: "pipe" });
  if (git.error || git.status !== 0) {
    console.error(`[setup] git is required but was not found. ${gitHint()}.`);
    return 2;
  }

  const gitIn = (a) => runChecked("git", a, { cwd: gameDir, hint: gitHint() });

  try {
    fs.mkdirSync(path.join(ROOT, "tools"), { recursive: true });
    if (!fs.existsSync(path.join(gameDir, ".git"))) {
      console.log(`[setup] cloning ${ENGINE_URL} → ${gameDir}`);
      runChecked("git", ["clone", ENGINE_URL, gameDir], { hint: gitHint() });
    }
    const fetched = spawnStatus("git", ["fetch", "--tags", "--depth", "1", "origin", args.commit], { cwd: gameDir, stdio: "pipe" });
    if (fetched.status !== 0) console.log(`[setup] warning: fetch of ${args.commit} failed — using the local ref if present`);
    gitIn(["checkout", args.commit]);

    // Engine patches apply in order. Each is idempotent: a re-run on an
    // already-patched tree skips it instead of failing.
    for (const name of ["autoplay.patch", "native-flood.patch"]) {
      const patch = path.join(ROOT, "engine-patch", name);
      const applies = spawnSync("git", ["apply", "--check", patch], { cwd: gameDir, ...childSpawnOptions({ stdio: "pipe" }) });
      if (applies.status === 0) {
        gitIn(["apply", patch]);
        console.log(`[setup] applied ${name}`);
        continue;
      }
      const reverse = spawnSync("git", ["apply", "--reverse", "--check", patch], { cwd: gameDir, ...childSpawnOptions({ stdio: "pipe" }) });
      if (reverse.status === 0) {
        console.log(`[setup] ${name} already applied — skipping`);
        continue;
      }
      console.error(`[setup] ERROR: ${name} neither applies cleanly nor is already applied.`);
      console.error("[setup] The engine tree may have local changes. See engine-patch/README.md.");
      return 1;
    }

    const copy = (src, destDir) => {
      fs.mkdirSync(destDir, { recursive: true });
      fs.copyFileSync(src, path.join(destDir, path.basename(src)));
    };
    const execBot = path.join(gameDir, "packages", "engine", "src", "execution", "bot");
    const testsBot = path.join(gameDir, "tests", "bot");
    for (const f of BOT_FILES) copy(path.join(ROOT, "src", "bot", f), execBot);
    // Harness copies: BotGame/Eval/Tune import ../bot/* and ../platform/*
    // relative to tests/bot/, so the brain + platform layer ride along.
    for (const f of BRAIN_FILES) copy(path.join(ROOT, "src", "bot", f), testsBot);
    for (const f of HARNESS_FILES) copy(path.join(ROOT, "src", "harness", f), testsBot);
    copy(path.join(ROOT, "src", "platform", "platform.mjs"), path.join(gameDir, "tests", "platform"));
    // StandIn imports ../bot/BotExecution.js — correct only from execution/bot/.
    copy(path.join(ROOT, "src", "harness", "StandIn.ts"), execBot);
    // Overwrite the shim copy in the engine with re-exports of the REAL
    // execution classes/enums, so BotExecution.ts (same "./engine-executions.js"
    // import) binds to the engine's implementations inside tools/game.
    // In this repo the stub file (src/bot/engine-executions.ts) is what
    // unit tests import. Keep the two export lists in sync.
    const shim = [
      "// GENERATED by scripts/setup-engine.mjs — do not edit in the engine checkout.",
      "// Re-exports the real engine executions/enums for BotExecution.ts.",
      'export { AttackExecution } from "../AttackExecution";',
      'export { ConstructionExecution } from "../ConstructionExecution";',
      'export { SpawnExecution } from "../SpawnExecution";',
      'export { TransportShipExecution } from "../TransportShipExecution";',
      'export { RetreatExecution } from "../RetreatExecution";',
      'export { DonateTroopsExecution } from "../DonateTroopExecution";',
      'export { DonateGoldExecution } from "../DonateGoldExecution";',
      'export { UpgradeStructureExecution } from "../UpgradeStructureExecution";',
      'export { AllianceRequestExecution } from "../alliance/AllianceRequestExecution";',
      'export { AllianceExtensionExecution } from "../alliance/AllianceExtensionExecution";',
      'export { BreakAllianceExecution } from "../alliance/BreakAllianceExecution";',
      'export { PlayerType, TerrainType, UnitType, Difficulty } from "@openfront/engine-api/game/GameTypes";',
      'export { NationStructurePlacement } from "../nation/NationStructurePlacement";',
      'export { PseudoRandom } from "@openfront/engine-lib/PseudoRandom";',
      'export { simpleHash } from "@openfront/engine-lib/Util";',
      'export { execSnapshotType } from "../../snapshot/ExecutionSnapshot";',
      'export { z } from "zod";',
      "",
    ].join("\n");
    fs.writeFileSync(path.join(execBot, "engine-executions.ts"), shim);
    // Install the REAL-engine runner as tests/bot/BotGame.ts (+ marker):
    // src/harness/BotGame.ts delegation keys on OFML_REAL_RUNNER, so the
    // mock copy above must not win. RealBotGame.ts imports engine packages
    // directly and plays singleplayer games through createGameRunner.
    fs.copyFileSync(path.join(ROOT, "src", "harness", "RealBotGame.ts"), path.join(testsBot, "BotGame.ts"));
    fs.writeFileSync(path.join(testsBot, "OFML_REAL_RUNNER"), "real-engine runner: src/harness/RealBotGame.ts (setup-engine.mjs)\n");
    console.log("[setup] copied bot brain + harness into tools/game");

    const shell = npmSpec.needsShell;
    const ci = spawnSync(npmSpec.command, [...npmSpec.args, "ci", "--ignore-scripts", "--engine-strict=false"],
      { cwd: gameDir, shell, ...childSpawnOptions() });
    if (ci.error) throw new Error(`npm ci failed to launch: ${ci.error.message}`);
    if (ci.status !== 0) {
      console.log("[setup] npm ci failed — falling back to `npm run inst`");
      const inst = spawnSync(npmSpec.command, [...npmSpec.args, "run", "inst"],
        { cwd: gameDir, shell, ...childSpawnOptions() });
      if (inst.error || inst.status !== 0) throw new Error("dependency install failed (npm ci and npm run inst both failed)");
    }
  } catch (e) {
    console.error(`[setup] ERROR: ${e.message}`);
    return 1;
  }

  const gameRel = path.join("tools", "game");
  console.log("Done. Mock-engine headless game from this repo (no engine needed):");
  console.log("  node --import tsx src/harness/BotGame.ts --seed s1 --maxMin 10 --fast");
  console.log(`Real-engine adapter installed at ${path.join(gameRel, "packages/engine/src/execution/bot/BotExecution.ts")}`);
  console.log(HOST.isWindows
    ? `  verify with:  cd ${gameRel}; npx tsc --noEmit`
    : `  verify with:  cd ${gameRel} && npx tsc --noEmit`);
  console.log(HOST.isWindows
    ? `Or run the local dev server:  cd ${gameRel}; npm run dev`
    : `Or run the local dev server:  cd ${gameRel} && npm run dev`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exit(main());
}
