// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Platform layer — THE seam between this repo and the host machine.
 *
 * The project is developed **Windows-first** (PowerShell wrappers, Windows
 * CI) with Linux/macOS support. The bot core (`src/bot/`) and the game
 * logic are platform-agnostic and must NEVER import this module: they run
 * identically in the browser, in the real engine, and headless. Only
 * host-side code (harness CLI runners, `scripts/*.mjs`, tests) touches
 * the system: processes, interpreters, job counts, wrapper scripts.
 *
 * Everything OS-specific lives here, in one table (`PLATFORMS`) plus a
 * handful of small helpers. To support a new OS:
 *   1. add/adjust its row below (python candidates, npm shim, script ext),
 *   2. add thin wrappers `scripts/<name>.ps1` / `.sh` delegating to the
 *      shared Node core `scripts/<name>.mjs`,
 *   3. add the OS to the CI matrix in `.github/workflows/ci.yml`.
 * No other file should branch on `process.platform`.
 *
 * Runtime overrides (for odd machines and for tests that simulate another
 * OS on any host):
 *   OFML_PLATFORM   windows | win32 | linux | darwin | macos (force detection)
 *   OFML_PYTHON     full path/name of a Python executable to prefer
 *   OFML_JOBS       cap parallel game jobs (overrides CPU-based default)
 *
 * See docs/11-platforms.md.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const py3 = (extra = []) => ({ command: "python3", args: extra });
const py = (extra = []) => ({ command: "python", args: extra });

/**
 * Per-OS command/script conventions. `python` candidates are tried in
 * order; on Windows the `py -3` launcher is first because bare `python3`
 * is commonly the Microsoft Store stub that opens the Store instead of
 * running anything (the probe in resolvePythonCommand rejects it).
 */
export const PLATFORMS = Object.freeze({
  win32: Object.freeze({
    key: "win32", name: "windows", isWindows: true, isPOSIX: false,
    python: Object.freeze([Object.freeze({ command: "py", args: Object.freeze(["-3"]) }), py(), py3()]),
    npm: "npm.cmd", npx: "npx.cmd",
    scriptExt: ".ps1", shellName: "PowerShell",
    pythonHint: "Install Python from https://www.python.org/downloads/ (tick \"Add python.exe to PATH\"; the `py` launcher is included). Avoid the Microsoft Store `python3` stub.",
  }),
  linux: Object.freeze({
    key: "linux", name: "linux", isWindows: false, isPOSIX: true,
    python: Object.freeze([py3(), py()]),
    npm: "npm", npx: "npx",
    scriptExt: ".sh", shellName: "bash",
    pythonHint: "Install Python 3 with your package manager (e.g. `sudo apt install python3` / `sudo dnf install python3`).",
  }),
  darwin: Object.freeze({
    key: "darwin", name: "macos", isWindows: false, isPOSIX: true,
    python: Object.freeze([py3(), py()]),
    npm: "npm", npx: "npx",
    scriptExt: ".sh", shellName: "bash",
    pythonHint: "Install Python 3 via https://www.python.org/downloads/ or Homebrew (`brew install python`).",
  }),
});

const POSIX_FALLBACK = PLATFORMS.linux;
const NAME_ALIASES = { windows: "win32", win32: "win32", linux: "linux", darwin: "darwin", macos: "darwin", mac: "darwin", osx: "darwin" };

/** Platform entry for a Node `process.platform` value (unknown → POSIX-ish). */
export function platformFor(nodePlatform = process.platform) {
  return PLATFORMS[nodePlatform] ?? { ...POSIX_FALLBACK, key: String(nodePlatform) };
}

/** Platform entry after applying the OFML_PLATFORM override, if any. */
export function hostPlatform(env = process.env) {
  const forced = NAME_ALIASES[String(env.OFML_PLATFORM ?? "").toLowerCase()];
  return forced ? PLATFORMS[forced] : platformFor();
}

/** The detected host platform (with OFML_PLATFORM applied). */
export const HOST = Object.freeze({
  ...hostPlatform(),
  nodePlatform: process.platform,
  arch: process.arch,
});

/** Usable logical CPUs (respects cgroup/affinity limits where Node knows them). */
export function cpuCount() {
  try {
    const n = typeof os.availableParallelism === "function" ? os.availableParallelism() : 0;
    if (Number.isInteger(n) && n > 0) return n;
  } catch { /* fall through */ }
  return Math.max(1, os.cpus().length || 1);
}

/**
 * Cap a desired parallel-jobs count for this machine.
 * OFML_JOBS (valid positive integer) always wins — that is the documented
 * knob for tuning Eval/Tune/scripts on a specific machine. Otherwise the
 * request is capped at the CPU count so a 16-job script default cannot
 * oversubscribe a 4-core Windows laptop.
 */
export function capJobs(desired, { env = process.env, cpus = cpuCount() } = {}) {
  const fromEnv = Number.parseInt(env.OFML_JOBS ?? "", 10);
  if (Number.isInteger(fromEnv) && fromEnv >= 1) return fromEnv;
  const want = Number.isFinite(desired) ? Math.floor(desired) : 1;
  return Math.max(1, Math.min(Math.max(1, want), Math.max(1, cpus)));
}

/** Default jobs for Eval/Tune: all CPUs minus a reserve for the OS/UI. */
export function defaultJobs({ env = process.env, cpus = cpuCount(), reserve = 2 } = {}) {
  return capJobs(Math.max(1, cpus - reserve), { env, cpus });
}

/** Python candidates for a platform, with OFML_PYTHON preferred. Pure. */
export function pythonCandidates(platform = HOST, env = process.env) {
  const entry = typeof platform === "string" ? platformFor(NAME_ALIASES[String(platform).toLowerCase()] ?? platform) : platform;
  const out = [];
  const override = String(env.OFML_PYTHON ?? "").trim();
  if (override) out.push({ command: override, args: [] });
  for (const cand of entry.python) {
    if (!out.some((c) => c.command === cand.command && c.args.join(" ") === cand.args.join(" "))) {
      out.push({ command: cand.command, args: [...cand.args] });
    }
  }
  return out;
}

function probeDefault(cand) {
  try {
    const r = spawnSync(cand.command, [...cand.args, "--version"], {
      encoding: "utf8", timeout: 5000, windowsHide: true,
    });
    return r.status === 0 && /Python \d/.test(`${r.stdout ?? ""}${r.stderr ?? ""}`);
  } catch {
    return false;
  }
}

/**
 * First Python candidate that actually runs (probe-injectable for tests).
 * Returns { command, args } or null when no Python is installed.
 */
export function resolvePythonCommand({ platform = HOST, env = process.env, probe = probeDefault } = {}) {
  for (const cand of pythonCandidates(platform, env)) {
    if (probe(cand)) return cand;
  }
  return null;
}

/**
 * How to run npm/npx without a shell. On Windows `npm` is a `.cmd` shim,
 * and spawning `.cmd`/`.bat` without a shell is rejected by modern Node
 * (and shell:true would invite injection). Instead we invoke the same
 * Node binary on npm's own CLI script — identical on every OS.
 * Falls back to the platform shim name (needsShell) if no CLI is found.
 */
export function npmSpawnSpec({ platform = HOST, execPath = process.execPath, exists = (p) => fs.existsSync(p) } = {}) {
  const dir = path.dirname(execPath);
  const layouts = platform.isWindows
    ? [path.join(dir, "node_modules", "npm", "bin", "npm-cli.js")]
    : [
        path.join(dir, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"),
        path.join(dir, "node_modules", "npm", "bin", "npm-cli.js"),
      ];
  for (const cli of layouts) {
    if (exists(cli)) return { command: execPath, args: [path.normalize(cli)], needsShell: false };
  }
  return { command: platform.npm, args: [], needsShell: platform.isWindows };
}

export function npxSpawnSpec(opts = {}) {
  const spec = npmSpawnSpec(opts);
  if (!spec.needsShell && spec.args[0]?.endsWith("npm-cli.js")) {
    return { ...spec, args: [spec.args[0].replace(/npm-cli\.js$/, "npx-cli.js")] };
  }
  const platform = opts.platform ?? HOST;
  return { command: platform.npx, args: [], needsShell: platform.isWindows };
}

/** Spawn options that behave the same everywhere (no console flash on Windows GUI parents). */
export function childSpawnOptions(extra = {}) {
  return { windowsHide: true, ...extra };
}

/** Kill a child the platform-correct way (SIGKILL = TerminateProcess on Windows). */
export function killChild(child, signal = "SIGKILL") {
  try {
    child.kill(signal);
  } catch { /* already gone — fine */ }
}

/** Run a command, inheriting stdio; returns the spawn result (never throws). */
export function spawnStatus(command, args = [], opts = {}) {
  return spawnSync(command, args, childSpawnOptions({ stdio: "inherit", ...opts }));
}

/**
 * Run a command and require success. Throws an Error with a platform-aware
 * hint when the executable is missing or exits non-zero — setup scripts
 * turn that into a clean `exit 1` instead of a raw stack trace.
 */
export function runChecked(command, args = [], opts = {}) {
  const { hint, ...spawnOpts } = opts;
  const r = spawnStatus(command, args, spawnOpts);
  if (r.error) {
    const why = r.error.code === "ENOENT" ? `executable not found: ${command}` : r.error.message;
    throw new Error(`${why}${hint ? ` — ${hint}` : ""}`);
  }
  if (r.status !== 0) throw new Error(`command failed (${command} ${args.join(" ")}): exit ${r.status}`);
  return r;
}

/** `git` presence check with the install hint for this platform. */
export function gitHint(platform = HOST) {
  return platform.isWindows
    ? "Install Git for Windows (https://git-scm.com/download/win) and reopen the terminal"
    : "Install Git with your package manager (e.g. `sudo apt install git`)";
}

/** Path displayed with forward slashes so logs look identical on every OS. */
export function displayPath(p, cwd = process.cwd()) {
  return path.relative(cwd, path.resolve(cwd, p)).split(path.sep).join("/") || ".";
}

/** Primary wrapper script for a task on this platform: setup-engine → .ps1 (Windows) / .sh (POSIX). */
export function wrapperScript(task, platform = HOST) {
  return `scripts/${task}${platform.scriptExt}`;
}

/** Copy-pasteable invocation of a task wrapper on this platform. */
export function wrapperInvocation(task, args = "", platform = HOST) {
  const script = wrapperScript(task, platform);
  return platform.isWindows ? `.\\${script.split("/").join("\\")}${args ? ` ${args}` : ""}` : `./${script}${args ? ` ${args}` : ""}`;
}
