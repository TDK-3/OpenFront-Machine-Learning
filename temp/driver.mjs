// SPDX-License-Identifier: AGPL-3.0-only
/**
 * TEMP HAND-OFF KIT driver — run by the user on an unrestricted Windows
 * machine (see README.md in this folder), outputs pushed back to the
 * repo for analysis. Attacking the two known blockers:
 *
 *   1. Proxy refit blocked by roulette early deaths / no wins corpus
 *      -> survival-focused Tune cycle on real-engine roulette,
 *         adoption-check paired eval, long (30m) corpus evals with
 *         --recordViews (roulette + Oceania compact), then proxy refit
 *         (pastes new pwin15 weights into src/harness/stats.mjs ONLY
 *         when the sufficiency floors clear: alive@15m >= 10 and
 *         wins_alive >= 3).
 *   2. Browser items blocked by no browser in the sandbox
 *      -> installs Playwright Chromium, starts the local dev server
 *         (tools/game: Vite :9000 + server :3000), runs
 *         browser/probe.mjs (userscript injection, single-player flow,
 *         DOM/globals dumps, screenshots).
 *
 * Everything logs to temp/logs/<step>.log; artifacts land in
 * temp/results/ (plus the repo's tracked results/games_cache.jsonl
 * and possibly src/harness/stats.mjs). A human summary is written to
 * temp/results/SUMMARY.md + summary.json at every step.
 *
 * Usage:  node driver.mjs [--dry-run]
 * Env knobs: TEMP_SKIP_TUNE=1 TEMP_SKIP_CORPUS=1 TEMP_SKIP_BROWSER=1
 *   TEMP_SKIP_SETUP=1 TEMP_JOBS=8 TEMP_TUNE_GENS=5 TEMP_TUNE_POP=8
 *   TEMP_TUNE_SEEDS=3 TEMP_TUNE_MAXMIN=10 TEMP_ADOPT_SEEDS=16
 *   TEMP_CORPUS_OC_SEEDS=24 TEMP_CORPUS_ROU_SEEDS=16
 */
import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";

const TEMP = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(TEMP, "..");
const LOGS = path.join(TEMP, "logs");
const RESULTS = path.join(TEMP, "results");
fs.mkdirSync(LOGS, { recursive: true });
fs.mkdirSync(RESULTS, { recursive: true });

const DRY = process.argv.includes("--dry-run");
const BROWSER_ONLY = process.argv.includes("--browser-only");
const envInt = (name, def) => {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && v > 0 ? Math.floor(v) : def;
};
const CFG = {
  jobs: process.env.TEMP_JOBS || "",
  tuneName: process.env.TEMP_TUNE_NAME || "surv1",
  tuneGens: envInt("TEMP_TUNE_GENS", 5),
  tunePop: envInt("TEMP_TUNE_POP", 8),
  tuneSeeds: envInt("TEMP_TUNE_SEEDS", 3),
  tuneMaxMin: envInt("TEMP_TUNE_MAXMIN", 10),
  adoptSeeds: envInt("TEMP_ADOPT_SEEDS", 16),
  corpusOcSeeds: envInt("TEMP_CORPUS_OC_SEEDS", 24),
  corpusRouSeeds: envInt("TEMP_CORPUS_ROU_SEEDS", 16),
  skipSetup: process.env.TEMP_SKIP_SETUP === "1",
  skipTune: process.env.TEMP_SKIP_TUNE === "1" || BROWSER_ONLY,
  skipCorpus: process.env.TEMP_SKIP_CORPUS === "1" || BROWSER_ONLY,
  skipProxy: BROWSER_ONLY,
  skipBrowser: process.env.TEMP_SKIP_BROWSER === "1",
};

const summary = { startedAt: new Date().toISOString(), dryRun: DRY, config: { ...CFG, jobs: CFG.jobs || "(platform default)" }, steps: [], keyOutputs: {} };
function writeSummary() {
  if (DRY) return;
  fs.writeFileSync(path.join(RESULTS, "summary.json"), JSON.stringify(summary, null, 2) + "\n");
  const rows = summary.steps.map((s) => `| ${s.name} | ${s.status} | ${s.detail || ""} | ${s.seconds ?? ""}s |`).join("\n");
  const keys = Object.entries(summary.keyOutputs).map(([k, v]) => `- **${k}**: ${typeof v === "string" ? v : JSON.stringify(v)}`).join("\n");
  fs.writeFileSync(path.join(RESULTS, "SUMMARY.md"), `# Temp kit run — ${summary.startedAt}

## Steps

| Step | Status | Detail | Seconds |
|---|---|---|---|
${rows}

## Key outputs

${keys || "(none yet)"}

## Files to push back

- \`temp/results/\` and \`temp/logs/\` (whole folders)
- \`results/games_cache.jsonl\` (updated corpus)
- \`src/harness/stats.mjs\` IF proxy weights were applied (see above)
- anything under \`results/\` named in SUMMARY steps
`);
}
function recordStep(name, status, detail = "", seconds = null) {
  summary.steps.push({ name, status, detail: String(detail).slice(0, 500), seconds });
  console.log(`[driver] ${status} ${name}${detail ? ` — ${String(detail).slice(0, 300)}` : ""}`);
  writeSummary();
}
const MIN = (m) => m * 60 * 1000;

function killTree(child) {
  if (!child?.pid) return;
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/PID", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    try { process.kill(-child.pid, "SIGKILL"); } catch { try { child.kill("SIGKILL"); } catch { /* noop */ } }
  }
}

/** Spawn, stream to console + log file, capture stdout. Resolves {code, stdout}. */
function runLogged(name, cmd, args, opts = {}) {
  const { cwd = ROOT, timeoutMs = MIN(30), shell = false, env = {} } = opts;
  const logPath = path.join(LOGS, `${name}.log`);
  console.log(`[driver] ▶ ${name}: ${cmd} ${args.join(" ")}`);
  if (DRY) { recordStep(name, "dry-run", `${cmd} ${args.join(" ")}`); return Promise.resolve({ code: 0, stdout: "" }); }
  const t0 = Date.now();
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd, shell, windowsHide: true,
      env: { ...process.env, ...env },
      detached: process.platform !== "win32" && !shell,
    });
    const log = fs.createWriteStream(logPath, { flags: "a" });
    let stdout = "";
    const timer = timeoutMs > 0 ? setTimeout(() => { console.log(`[driver] ⏱ ${name} timed out after ${timeoutMs / 60000}m — killing`); killTree(child); }, timeoutMs) : null;
    const onData = (stream) => (d) => {
      const s = d.toString();
      log.write(s);
      if (stream === "out" && stdout.length < 32 * 1024 * 1024) stdout += s;
      (stream === "out" ? process.stdout : process.stderr).write(s);
    };
    child.stdout?.on("data", onData("out"));
    child.stderr?.on("data", onData("err"));
    child.on("error", (e) => {
      if (timer) clearTimeout(timer);
      log.write(`\n[driver] spawn error: ${e.message}\n`); log.end();
      resolve({ code: -1, stdout });
    });
    child.on("close", (code) => {
      if (timer) clearTimeout(timer);
      log.end();
      const secs = Math.round((Date.now() - t0) / 1000);
      console.log(`[driver] ■ ${name} exit=${code} (${secs}s)`);
      resolve({ code: code ?? -1, stdout });
    });
  });
}

function copyIfExists(src, destName) {
  const dest = path.join(RESULTS, destName);
  if (fs.existsSync(src)) { fs.copyFileSync(src, dest); return dest; }
  return null;
}
const parseJsonLines = (text) => text.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("{")).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);

async function step(name, fn) {
  const t0 = Date.now();
  try {
    const detail = await fn();
    recordStep(name, "ok", detail ?? "", Math.round((Date.now() - t0) / 1000));
    return true;
  } catch (e) {
    recordStep(name, "FAILED", e.message, Math.round((Date.now() - t0) / 1000));
    return false;
  }
}
const must = (cond, msg) => { if (!cond) throw new Error(msg); };

async function main() {
  console.log(`[driver] temp kit ${DRY ? "(DRY RUN) " : ""}— repo: ${ROOT}`);
  writeSummary();

  // 0) Environment fingerprint (everything the analyst needs later).
  await step("env", async () => {
    const grab = (cmd, args) => { try { return spawnSync(cmd, args, { encoding: "utf8", shell: process.platform === "win32" }).stdout?.trim().split("\n")[0]; } catch { return "?"; } };
    const info = {
      node: grab("node", ["--version"]), npm: grab("npm", ["--version"]), git: grab("git", ["--version"]),
      platform: `${process.platform} ${process.arch} cpus=${(await import("node:os")).cpus().length}`,
    };
    summary.keyOutputs.environment = info;
    fs.writeFileSync(path.join(RESULTS, "environment.json"), JSON.stringify(info, null, 2) + "\n");
    return JSON.stringify(info);
  });

  // 1) Root deps (tsx for the harness) + engine checkout.
  if (!CFG.skipSetup) {
    await step("root-deps", async () => {
      if (fs.existsSync(path.join(ROOT, "node_modules", "tsx"))) return "tsx present";
      const r = await runLogged("root-deps", "npm", ["install"], { cwd: ROOT, shell: process.platform === "win32", timeoutMs: MIN(20) });
      must(r.code === 0, `npm install exited ${r.code} (see logs/root-deps.log)`);
      return "installed";
    });
    await step("setup-engine", async () => {
      const r = await runLogged("setup-engine", process.execPath, [path.join(ROOT, "scripts", "setup-engine.mjs")], { timeoutMs: MIN(45) });
      must(r.code === 0, `setup-engine exited ${r.code} (see logs/setup-engine.log)`);
      return "engine ready";
    });
  } else {
    recordStep("setup-engine", "skipped", "TEMP_SKIP_SETUP=1");
  }

  // 2) Survival tune on real-engine roulette + adoption check.
  let candidate = null;
  if (!CFG.skipTune) {
    await step(`tune-${CFG.tuneName}`, async () => {
      const args = [
        path.join(ROOT, "src", "harness", "Tune.mjs"),
        "--name", CFG.tuneName, "--difficulty", "Medium",
        "--gens", String(CFG.tuneGens), "--pop", String(CFG.tunePop), "--seeds", String(CFG.tuneSeeds),
        "--maxMin", String(CFG.tuneMaxMin),
        "--extra", "--roulette --bot us --autoplay",
        "--base", "config/bot-params.autoplay.json",
        ...(CFG.jobs ? ["--jobs", CFG.jobs] : []),
      ];
      const r = await runLogged(`tune-${CFG.tuneName}`, process.execPath, args, { timeoutMs: MIN(60) });
      copyIfExists(path.join(ROOT, "results", `tune_${CFG.tuneName}_gens.jsonl`), `tune_${CFG.tuneName}_gens.jsonl`);
      copyIfExists(path.join(ROOT, "results", `tune_${CFG.tuneName}.jsonl`), `tune_${CFG.tuneName}.jsonl`);
      must(r.code === 0, `Tune exited ${r.code}`);
      if (DRY) return "dry-run";
      const gensPath = path.join(ROOT, "results", `tune_${CFG.tuneName}_gens.jsonl`);
      const lines = fs.readFileSync(gensPath, "utf8").trim().split("\n").filter(Boolean);
      const last = JSON.parse(lines[lines.length - 1]);
      candidate = last.best.p;
      fs.writeFileSync(path.join(RESULTS, `${CFG.tuneName}-candidate.json`), JSON.stringify(candidate, null, 2) + "\n");
      summary.keyOutputs.tuneCandidate = candidate;
      summary.keyOutputs.tuneBestFit = { gen: last.gen, fit: last.best.fit, wins: last.best.wins, deaths: last.best.deaths };
      return `gen ${last.gen} best fit=${last.best.fit.toFixed(3)} wins=${last.best.wins} deaths=${last.best.deaths}`;
    });

    if (candidate && !DRY) {
      await step("adoption-eval", async () => {
        const args = [
          path.join(ROOT, "src", "harness", "Eval.mjs"),
          "--tag", "survadopt", "--difficulty", "Medium",
          "--seeds", String(CFG.adoptSeeds), "--seedPrefix", "sa", "--maxMin", String(CFG.tuneMaxMin),
          "--extra", "--roulette --bot us --autoplay",
          "--sets", JSON.stringify([{}, candidate]),
          ...(CFG.jobs ? ["--jobs", CFG.jobs] : []),
        ];
        const r = await runLogged("adoption-eval", process.execPath, args, { timeoutMs: MIN(40) });
        copyIfExists(path.join(ROOT, "results", "eval_survadopt.jsonl"), "eval_survadopt.jsonl");
        const summaries = parseJsonLines(r.stdout).filter((j) => j.set !== undefined);
        const cand = summaries.find((j) => j.vsControl);
        fs.writeFileSync(path.join(RESULTS, "adoption.json"), JSON.stringify(summaries, null, 2) + "\n");
        must(r.code === 0 && cand, `adoption eval failed (exit ${r.code})`);
        summary.keyOutputs.adoptionVsControl = cand.vsControl;
        return `mean=${cand.vsControl.mean} CI=[${cand.vsControl.lo}, ${cand.vsControl.hi}] verdict=${cand.vsControl.verdict} W${cand.vsControl.W}/L${cand.vsControl.L}/T${cand.vsControl.T}`;
      });
    }
  } else {
    recordStep(`tune-${CFG.tuneName}`, "skipped", "TEMP_SKIP_TUNE=1");
  }

  // 3) Long corpus (wins + alive@15m + recorded views) for the refit.
  const viewsFiles = [];
  if (!CFG.skipCorpus) {
    const corpusRun = async (label, tag, seeds, prefix, extra) => {
      const args = [
        path.join(ROOT, "src", "harness", "Eval.mjs"),
        "--tag", tag, "--difficulty", "Medium",
        "--seeds", String(seeds), "--seedPrefix", prefix, "--maxMin", "30",
        "--extra", extra, "--sets", "[{}]",
        ...(CFG.jobs ? ["--jobs", CFG.jobs] : []),
      ];
      const r = await runLogged(`corpus-${label}`, process.execPath, args, { timeoutMs: MIN(60) });
      copyIfExists(path.join(ROOT, "results", `eval_${tag}.jsonl`), `eval_${tag}.jsonl`);
      const views = copyIfExists(path.join(ROOT, "results", `views-${tag}.jsonl`), `views-${tag}.jsonl`);
      if (views) viewsFiles.push(views);
      const s = parseJsonLines(r.stdout).find((j) => j.set !== undefined);
      if (s) summary.keyOutputs[`corpus_${label}`] = { win: s.win, dead: s.dead, timeout: s.timeout, lost: s.lost, phaseFit: s.phaseFit };
      must(r.code === 0, `corpus ${label} exited ${r.code}`);
      return s ? `win=${s.win} dead=${s.dead} timeout=${s.timeout} lost=${s.lost}` : "";
    };
    await step("corpus-oc30", () => corpusRun("oc30", "oc30", CFG.corpusOcSeeds, "oc3",
      `--map Oceania --compact --bot us --autoplay --recordViews results/views-oc30.jsonl --recordEveryMin 1`));
    await step("corpus-rou30", () => corpusRun("rou30", "rou30", CFG.corpusRouSeeds, "ro3",
      `--roulette --bot us --autoplay --recordViews results/views-rou30.jsonl --recordEveryMin 1`));
  } else {
    recordStep("corpus", "skipped", "TEMP_SKIP_CORPUS=1");
  }

  // 4) Proxy refit on the (grown) cache; apply weights only if floors clear.
  if (CFG.skipProxy) recordStep("proxy-refit", "skipped", "--browser-only");
  else await step("proxy-refit", async () => {
    if (DRY) { await runLogged("proxy15", process.execPath, [path.join(ROOT, "scripts", "run-python.mjs"), "tools/analysis/proxy_fit.py", "results/games_cache.jsonl", "15"], { timeoutMs: MIN(10) }); return "dry-run"; }
    const py = await runLogged("proxy15", process.execPath,
      [path.join(ROOT, "scripts", "run-python.mjs"), "tools/analysis/proxy_fit.py", "results/games_cache.jsonl", "15"],
      { timeoutMs: MIN(10) });
    fs.writeFileSync(path.join(RESULTS, "proxy15.txt"), py.stdout + "\n");
    const m = py.stdout.match(/alive@15m (\d+) wins_alive (\d+)/);
    must(m, "could not parse alive@15m from proxy_fit output (see proxy15.txt)");
    const alive = Number(m[1]), winsAlive = Number(m[2]);
    summary.keyOutputs.proxyFloors = { alive15m: alive, winsAlive, needed: "alive>=10 and wins_alive>=3" };
    if (alive >= 10 && winsAlive >= 3) {
      const wm = [...py.stdout.matchAll(/w = \[([^\]]+)\]/g)].pop();
      must(wm, "floors cleared but weights not found in output");
      const w = wm[1].split(",").map((s) => s.trim());
      must(w.length === 4, `expected 4 weights, got ${JSON.stringify(w)}`);
      const statsPath = path.join(ROOT, "src", "harness", "stats.mjs");
      const before = fs.readFileSync(statsPath, "utf8");
      const after = before.replace(/const z = [^;]+;/,
        `const z = ${w[0]} + ${w[1]} * Math.log(s) + ${w[2]} * Math.log(s / L) + ${w[3]} * Math.log((r.lobby?.players ?? 50) / 50);`);
      must(after !== before, "pwin15 z-line not found in stats.mjs");
      if (!DRY) fs.writeFileSync(statsPath, after);
      summary.keyOutputs.proxyWeightsApplied = { w, note: "patched into src/harness/stats.mjs pwin15 (review the diff before pushing)" };
      return `floors cleared (alive=${alive} wins_alive=${winsAlive}) — weights ${w.join(", ")} applied to stats.mjs`;
    }
    return `floors NOT cleared (alive@15m=${alive} wins_alive=${winsAlive}) — pwin15 unchanged`;
  });

  if (viewsFiles.length && !DRY) {
    await step("proxy-views", async () => {
      const combined = path.join(RESULTS, "views-combined.jsonl");
      fs.writeFileSync(combined, viewsFiles.map((f) => fs.readFileSync(f, "utf8")).join(""));
      const r = await runLogged("proxy-views", process.execPath,
        [path.join(ROOT, "scripts", "run-python.mjs"), "tools/analysis/proxy_fit.py", "--views", combined],
        { timeoutMs: MIN(10) });
      fs.writeFileSync(path.join(RESULTS, "proxy-views.txt"), r.stdout + "\n");
      return r.stdout.split("\n").slice(0, 3).join(" | ");
    });
  }

  // 5) Browser: install Chromium, start dev server, probe.
  if (!CFG.skipBrowser) {
    await step("browser-install", async () => {
      const inst = await runLogged("browser-npm-install", "npm", ["install"], { cwd: TEMP, shell: process.platform === "win32", timeoutMs: MIN(20) });
      must(inst.code === 0, `temp npm install exited ${inst.code}`);
      const pw = await runLogged("playwright-install", "npx", ["playwright", "install", "chromium"], { cwd: TEMP, shell: process.platform === "win32", timeoutMs: MIN(45) });
      must(pw.code === 0, `playwright install exited ${pw.code} (see logs/playwright-install.log)`);
      return "chromium installed";
    });

    let devChild = null;
    const stubPids = [];
    const stopDev = () => {
      if (devChild) { killTree(devChild); devChild = null; }
      for (const s of stubPids.splice(0)) killTree(s);
    };
    try {
      await step("dev-server", async () => {
        if (DRY) return "dry-run";
        const logPath = path.join(LOGS, "devserver.log");
        const out = fs.createWriteStream(logPath, { flags: "a" });
        devChild = spawn("npm", ["run", "dev"], {
          cwd: path.join(ROOT, "tools", "game"), shell: process.platform === "win32",
          windowsHide: true, detached: process.platform !== "win32",
        });
        devChild.stdout.pipe(out); devChild.stderr.pipe(out);
        // Best-effort stub API on :8787 (client fetches cluster/auth/
        // cosmetics there in dev; 404s are harmless, connection-refused
        // noise is not). Spawned alongside; killed with the dev server.
        try {
          const stubOut = fs.createWriteStream(path.join(LOGS, "stubapi.log"), { flags: "a" });
          const stub = spawn("npm", ["run", "replay:api"], {
            cwd: path.join(ROOT, "tools", "game"), shell: process.platform === "win32", windowsHide: true,
            detached: process.platform !== "win32",
          });
          stub.stdout.pipe(stubOut); stub.stderr.pipe(stubOut);
          stubPids.push(stub);
        } catch { /* best-effort */ }
        const deadline = Date.now() + MIN(4);
        while (Date.now() < deadline) {
          const ok = await new Promise((res) => {
            const req = http.get("http://localhost:9000/", (r2) => { r2.resume(); res(r2.statusCode < 500); });
            req.on("error", () => res(false)); req.setTimeout(3000, () => { req.destroy(); res(false); });
          });
          if (ok) return "client listening on :9000";
          if (devChild.exitCode !== null) throw new Error(`dev server exited early (code ${devChild.exitCode}) — see logs/devserver.log`);
          await new Promise((r2) => setTimeout(r2, 3000));
        }
        throw new Error("dev server did not answer on :9000 within 4 min — see logs/devserver.log");
      });

      if (devChild || DRY) {
        await step("browser-probe", async () => {
          const outJson = path.join(RESULTS, "browser", "probe.json");
          const r = await runLogged("browser-probe", process.execPath, [
            path.join(TEMP, "browser", "probe.mjs"),
            "--baseUrl", "http://localhost:9000",
            "--out", outJson,
            "--shots", path.join(RESULTS, "browser"),
            "--userscript", path.join(ROOT, "src", "browser", "userscript", "openfront-ml.user.js"),
            "--params", path.join(ROOT, "config", "bot-params.autoplay.json"),
          ], { timeoutMs: MIN(15) });
          must(r.code === 0, `probe exited ${r.code} (see results/browser/probe.json + logs/browser-probe.log)`);
          if (DRY) return "dry-run";
          const probe = JSON.parse(fs.readFileSync(outJson, "utf8"));
          const oks = probe.steps.filter((s) => s.ok).length;
          summary.keyOutputs.browserProbe = { ok: oks, total: probe.steps.length, userscript: probe.userscript ?? null, globals: probe.globals ?? null };
          return `${oks}/${probe.steps.length} probe steps ok`;
        });
      }
    } finally {
      stopDev();
      if (!DRY) console.log("[driver] dev server stopped");
    }
  } else {
    recordStep("browser", "skipped", "TEMP_SKIP_BROWSER=1");
  }

  // 6) Artifact manifest.
  await step("collect", async () => {
    const list = (dir, prefix = "") => fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
      e.isDirectory() ? list(path.join(dir, e.name), `${prefix}${e.name}/`) : [`${prefix}${e.name}`]);
    const manifest = { results: list(RESULTS), logs: list(LOGS) };
    fs.writeFileSync(path.join(RESULTS, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
    summary.keyOutputs.artifactCounts = { results: manifest.results.length, logs: manifest.logs.length };
    return `${manifest.results.length} result files, ${manifest.logs.length} log files`;
  });

  summary.finishedAt = new Date().toISOString();
  writeSummary();
  console.log(`\n[driver] DONE. Summary: ${path.join(RESULTS, "SUMMARY.md")}`);
  console.log("[driver] Push back: temp/results/ + temp/logs/ (+ results/games_cache.jsonl, + src/harness/stats.mjs if weights applied).");
  const failed = summary.steps.filter((s) => s.status === "FAILED");
  if (failed.length) console.log(`[driver] ${failed.length} step(s) FAILED — see SUMMARY.md (run continues past failures by design)`);
}

main().catch((e) => { console.error(`[driver] fatal: ${e.stack}`); writeSummary(); process.exit(1); });
