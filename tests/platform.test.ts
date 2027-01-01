// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Platform-layer tests (docs/11-platforms.md).
 *
 * The project is Windows-first with Linux/macOS support. These tests pin:
 *  - the pure platform table (Windows candidates/simulated-OS logic runs
 *    on any host via injected platform/env values),
 *  - the Python/npm resolution rules (no literal `python3`/`npm` assumptions),
 *  - the job-capping rules (OFML_JOBS wins, never oversubscribe),
 *  - that the Windows wrappers exist and stay thin (logic in Node cores),
 *  - that package.json entry points are OS-agnostic (no bash/python3),
 *  - that the bot core in src/bot/ stays platform-free (purity guard).
 */
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  capJobs, defaultJobs, HOST, hostPlatform, npmSpawnSpec, npxSpawnSpec,
  platformFor, pythonCandidates, resolvePythonCommand, wrapperInvocation,
} from "../src/platform/platform.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8");

describe("platform table", () => {
  it("maps Node platform keys to display names", () => {
    assert.equal(platformFor("win32").name, "windows");
    assert.equal(platformFor("linux").name, "linux");
    assert.equal(platformFor("darwin").name, "macos");
    assert.ok(platformFor("win32").isWindows);
    assert.ok(platformFor("linux").isPOSIX);
  });

  it("OFML_PLATFORM forces detection (per-machine switch, testable anywhere)", () => {
    assert.equal(hostPlatform({ OFML_PLATFORM: "windows" }).name, "windows");
    assert.equal(hostPlatform({ OFML_PLATFORM: "linux" }).name, "linux");
    assert.equal(hostPlatform({ OFML_PLATFORM: "bogus" }).name, platformFor().name);
  });

  it("HOST matches this machine", () => {
    assert.equal(HOST.nodePlatform, process.platform);
    assert.equal(HOST.name, platformFor(process.platform).name);
  });

  it("wrapper invocation is PowerShell on Windows, bash on POSIX", () => {
    assert.match(wrapperInvocation("smoke", "", platformFor("win32")), /smoke\.ps1/);
    assert.match(wrapperInvocation("smoke", "", platformFor("linux")), /smoke\.sh/);
  });
});

describe("python resolution (no literal python3 assumption)", () => {
  it("Windows prefers the py launcher, POSIX prefers python3", () => {
    const win = pythonCandidates(platformFor("win32"), {});
    assert.equal(win[0].command, "py");
    assert.deepEqual(win[0].args, ["-3"]);
    const lin = pythonCandidates(platformFor("linux"), {});
    assert.equal(lin[0].command, "python3");
  });

  it("OFML_PYTHON always wins and is deduplicated", () => {
    const c = pythonCandidates(platformFor("linux"), { OFML_PYTHON: "/opt/py/bin/python3.12" });
    assert.equal(c[0].command, "/opt/py/bin/python3.12");
    const dup = pythonCandidates(platformFor("linux"), { OFML_PYTHON: "python3" });
    assert.equal(dup.filter((x) => x.command === "python3").length, 1);
  });

  it("resolver picks the first candidate whose probe succeeds", () => {
    const seen: string[] = [];
    const found = resolvePythonCommand({
      platform: platformFor("win32"), env: {},
      probe: (c) => { seen.push(c.command); return c.command === "python"; },
    });
    assert.equal(found?.command, "python");
    assert.deepEqual(seen, ["py", "python"]);
    assert.equal(resolvePythonCommand({ platform: platformFor("linux"), env: {}, probe: () => false }), null);
  });
});

describe("job capping", () => {
  it("caps script defaults at the CPU count (small-laptop safety)", () => {
    assert.equal(capJobs(16, { env: {}, cpus: 4 }), 4);
    assert.equal(capJobs(16, { env: {}, cpus: 32 }), 16);
    assert.equal(capJobs(0, { env: {}, cpus: 8 }), 1);
  });

  it("OFML_JOBS overrides everything, invalid values are ignored", () => {
    assert.equal(capJobs(16, { env: { OFML_JOBS: "3" }, cpus: 32 }), 3);
    assert.equal(capJobs(16, { env: { OFML_JOBS: "0" }, cpus: 8 }), 8);
    assert.equal(capJobs(16, { env: { OFML_JOBS: "many" }, cpus: 8 }), 8);
  });

  it("defaultJobs reserves cores for the OS", () => {
    assert.equal(defaultJobs({ env: {}, cpus: 8 }), 6);
    assert.equal(defaultJobs({ env: {}, cpus: 1 }), 1);
    assert.equal(defaultJobs({ env: { OFML_JOBS: "2" }, cpus: 16 }), 2);
  });
});

describe("npm/npx invocation (Windows .cmd shim rules)", () => {
  it("uses node + npm-cli.js when present (no shell on any OS)", () => {
    const win = platformFor("win32");
    const spec = npmSpawnSpec({
      platform: win, execPath: "C:\\Program Files\\nodejs\\node.exe",
      exists: (p) => p.endsWith("npm-cli.js"),
    });
    assert.equal(spec.needsShell, false);
    assert.match(spec.command, /node\.exe$/);
    assert.match(spec.args[0], /npm-cli\.js$/);
    const npx = npxSpawnSpec({
      platform: win, execPath: "C:\\Program Files\\nodejs\\node.exe",
      exists: (p) => p.endsWith("npm-cli.js"),
    });
    assert.match(npx.args[0], /npx-cli\.js$/);
  });

  it("falls back to the platform shim (shell-required) when no CLI exists", () => {
    const win = npmSpawnSpec({ platform: platformFor("win32"), execPath: "C:\\node\\node.exe", exists: () => false });
    assert.deepEqual(win, { command: "npm.cmd", args: [], needsShell: true });
    const lin = npmSpawnSpec({ platform: platformFor("linux"), execPath: "/usr/bin/node", exists: () => false });
    assert.deepEqual(lin, { command: "npm", args: [], needsShell: false });
  });
});

describe("wrappers + npm entry points", () => {
  // task wrapper -> shared Node core (trainings share run-training.mjs --mode)
  const core: Record<string, string> = {
    "setup-engine": "setup-engine.mjs",
    smoke: "smoke.mjs",
    "run-local-training": "run-training.mjs",
    "run-online-ffa-training": "run-training.mjs",
  };

  it("every task has .ps1 (Windows), .cmd (double-click), .sh (POSIX) and a Node core", () => {
    for (const [task, coreFile] of Object.entries(core)) {
      assert.ok(fs.existsSync(path.join(ROOT, "scripts", coreFile)), `scripts/${coreFile} missing`);
      for (const ext of [".ps1", ".cmd", ".sh"]) {
        assert.ok(fs.existsSync(path.join(ROOT, "scripts", task + ext)), `scripts/${task}${ext} missing`);
      }
    }
  });

  it("PowerShell wrappers are thin: node preflight + delegate to the .mjs core", () => {
    for (const [task, coreFile] of Object.entries(core)) {
      const ps = read(`scripts/${task}.ps1`);
      assert.match(ps, /ErrorActionPreference/, task);
      assert.ok(ps.includes(coreFile), `${task}.ps1 must delegate to ${coreFile}`);
      assert.ok(!/git clone|npm ci|Eval\.mjs/.test(ps), `${task}.ps1 must stay thin`);
    }
  });

  it("sh wrappers exec the same Node core (no duplicated logic)", () => {
    for (const [task, coreFile] of Object.entries(core)) {
      const sh = read(`scripts/${task}.sh`);
      assert.ok(sh.includes(coreFile), `${task}.sh must delegate to ${coreFile}`);
      assert.ok(!/git clone|npm ci/.test(sh), `${task}.sh must stay thin`);
    }
  });

  it("package.json scripts are OS-agnostic (no bash, no literal python3)", () => {
    const pkg = JSON.parse(read("package.json")) as { scripts: Record<string, string> };
    for (const [name, cmd] of Object.entries(pkg.scripts)) {
      assert.ok(!/\bbash\b/.test(cmd), `${name}: ${cmd}`);
      assert.ok(!/\bpython3\b/.test(cmd), `${name}: ${cmd}`);
    }
    assert.match(pkg.scripts["smoke"], /smoke\.mjs/);
    assert.match(pkg.scripts["analyze"], /run-python\.mjs/);
  });

  it("setup-engine --dry-run prints a platform-aware plan without side effects", () => {
    const r = spawnSync(process.execPath, ["scripts/setup-engine.mjs", "--dry-run"],
      { cwd: ROOT, encoding: "utf8", timeout: 30_000 });
    assert.equal(r.status, 0, r.stderr);
    assert.match(r.stdout, /v0\.38\.2/);
    assert.match(r.stdout, /npm invocation/);
  });

  it("run-python --list reports resolution diagnostics", () => {
    const r = spawnSync(process.execPath, ["scripts/run-python.mjs", "--list"],
      { cwd: ROOT, encoding: "utf8", timeout: 30_000 });
    // exit 2 only when no Python is installed (valid diagnostic outcome)
    assert.ok(r.status === 0 || r.status === 2, `exit ${r.status}`);
    assert.match(r.stdout, /platform:/);
  });
});

describe("core purity (bot brain stays platform-free)", () => {
  it("src/bot/*.ts never imports the platform layer or host OS APIs", () => {
    const botDir = path.join(ROOT, "src", "bot");
    for (const f of fs.readdirSync(botDir).filter((x) => x.endsWith(".ts"))) {
      const src = fs.readFileSync(path.join(botDir, f), "utf8");
      assert.ok(!/platform\.mjs|node:os|process\.platform/.test(src), `${f} must stay platform-agnostic`);
    }
  });

  it("the platform module itself is plain JS with no repo-local imports", () => {
    const src = read("src/platform/platform.mjs");
    assert.ok(!/from "\.\./.test(src), "platform.mjs must only depend on node: builtins");
  });
});
