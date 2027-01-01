// SPDX-License-Identifier: AGPL-3.0-only
/**
 * QoL/debugging update tests (docs/12-logging-dashboard.md):
 * leveled logging, event recording + aggression/loss analysis, file
 * event sinks, dashboard store aggregation + read-only HTTP server.
 * All fast/local: temp dirs only, ephemeral ports, no network beyond
 * loopback, no long games.
 */
import { describe, it } from "node:test";
import { spawn } from "node:child_process";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createLogger, parseLevel } from "../src/harness/log.mjs";
import { analyzeGame, eventForAction, MemoryEventSink, summarizeAggression, type GameEvent } from "../src/bot/events.js";
import { FileEventSink, gameLogStem, writeGameSummary } from "../src/harness/eventLog.js";
import { runMockGame } from "../src/harness/mockEngine.js";
import { DEFAULT_PARAMS } from "../src/bot/params.js";
import { getDashboardStatus } from "../src/dashboard/store.mjs";
import { createDashboardServer } from "../src/dashboard/server.mjs";
import { writeLiveStatus } from "../src/harness/live.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fakeStream = () => ({ buf: "", isTTY: false, write(s: string) { this.buf += s; return true; } });
const tmpResults = () => fs.mkdtempSync(path.join(os.tmpdir(), "ofml-dash-"));

const attackEv = (minute: number, ratio = 0.4, troops = 1000): GameEvent =>
  ({ minute, tick: minute * 600, type: "action.attack", actor: "us", targetId: "p1", troops, ratio });

describe("leveled logging", () => {
  it("filters by level and formats text lines", () => {
    const s = fakeStream();
    const l = createLogger({ level: "warn", prefix: "t", stream: s as never, env: {} });
    l.info("hidden");
    l.debug("hidden too");
    l.warn("careful");
    l.error("boom");
    assert.ok(!s.buf.includes("hidden"));
    assert.match(s.buf, /WARN/);
    assert.match(s.buf, /\[t\]/);
    assert.match(s.buf, /ERROR/);
  });

  it("OFML_LOG_LEVEL is dynamic (CLI flags applied via env take effect)", () => {
    const s = fakeStream();
    const env: Record<string, string> = { OFML_LOG_LEVEL: "error" };
    const l = createLogger({ stream: s as never, env });
    l.warn("hidden at error level");
    env.OFML_LOG_LEVEL = "debug";
    l.debug("now visible");
    assert.ok(!s.buf.includes("hidden at error"));
    assert.match(s.buf, /now visible/);
    assert.equal(l.level, "debug");
  });

  it("json format emits machine-readable lines; parseLevel fallbacks", () => {
    const s = fakeStream();
    const l = createLogger({ level: "trace", stream: s as never, env: {}, format: "json", prefix: "x" });
    l.info("hello", { a: 1 });
    const parsed = JSON.parse(s.buf.trim());
    assert.equal(parsed.level, "info");
    assert.equal(parsed.msg, "hello");
    assert.equal(parsed.scope, "x");
    assert.equal(parseLevel("DEBUG"), "debug");
    assert.equal(parseLevel("bogus", "warn"), "warn");
    assert.equal(parseLevel("off"), "off");
  });

  it("child loggers add scope and inherit level", () => {
    const s = fakeStream();
    const l = createLogger({ level: "info", prefix: "eval", stream: s as never, env: {} }).child("race");
    l.info("batch done");
    assert.match(s.buf, /\[eval:race\]/);
  });
});

describe("events + aggression + loss analysis", () => {
  it("eventForAction maps every action kind", () => {
    const ctx = { minute: 1.5, tick: 900, myTroops: 5000, myShare: 0.1 };
    assert.equal(eventForAction({ type: "spawn", tile: 3 }, ctx).type, "action.spawn");
    const atk = eventForAction({ type: "attack", targetId: "p9", ratio: 0.3, troops: 1500 }, ctx);
    assert.equal(atk.type, "action.attack");
    assert.equal(atk.targetId, "p9");
    assert.equal(eventForAction({ type: "build", unit: "city" }, ctx).unit, "city");
    assert.equal(eventForAction({ type: "breakAlliance", targetId: "p2" }, ctx).type, "action.ally");
    assert.equal(eventForAction({ type: "nuke", targetId: "p3", kind: "mirv" }, ctx).kind, "mirv");
    assert.equal(eventForAction({ type: "none" }, ctx).type, "action.other");
  });

  it("aggression summary quantifies tempo/commitment/reach", () => {
    const events: GameEvent[] = [
      ...Array.from({ length: 10 }, (_, i) => attackEv(i + 1, 0.5)),
      { minute: 3, tick: 1800, type: "action.build", actor: "us", unit: "city" },
      { minute: 4, tick: 2400, type: "action.boat", actor: "us", targetId: "p2", troops: 200 },
      { minute: 5, tick: 3000, type: "opponent.attack", actor: "p1", targetId: "us", troops: 800 },
    ];
    const a = summarizeAggression(events, 10);
    assert.equal(a.attackCount, 10);
    assert.equal(a.attacksPerMin, 1);
    assert.equal(a.attackTroops, 10_000);
    assert.equal(a.firstAttackMin, 1);
    assert.equal(a.buildsByUnit["city"], 1);
    assert.equal(a.countersApprox, 1);
    assert.ok(a.index > 0 && a.index <= 1);
  });

  it("analyzeGame names why the bot lost, with evidence values", () => {
    const dead = analyzeGame(
      { outcome: "dead", finalShare: 0.01, maxShare: 0.04, deathMin: 6.5, minutes: 6.5 },
      [attackEv(1)],
    );
    assert.equal(dead.primaryReason, "eliminated");
    assert.ok(dead.reasons.some((r) => r.code === "never_expanded"));
    assert.match(dead.reasons[0].detail, /6\.5/);

    const passive = analyzeGame(
      { outcome: "dead", finalShare: 0.1, maxShare: 0.3, deathMin: 30, minutes: 30 },
      [attackEv(15)],
    );
    assert.ok(passive.reasons.some((r) => r.code === "passive_opening"));

    const win = analyzeGame({ outcome: "win", finalShare: 0.81, minutes: 40 }, [attackEv(2)]);
    assert.equal(win.primaryReason, "win");

    const timeout = analyzeGame({ outcome: "timeout", finalShare: 0.5, minutes: 45 }, []);
    assert.equal(timeout.primaryReason, "timeout_below_win_line");
    assert.ok(timeout.reasons.some((r) => r.code === "no_attacks"));
  });

  it("mock engine records events through a sink (actions + lifecycle)", () => {
    const sink = new MemoryEventSink();
    const r = runMockGame("ev1", DEFAULT_PARAMS, 2, { events: sink });
    assert.equal(sink.events[0].type, "game.start");
    assert.equal(sink.events[sink.events.length - 1].type, "game.end");
    const analysis = analyzeGame(r, sink.events);
    assert.ok(analysis.aggression.durationMin > 0);
    assert.ok(sink.count > 2);
  });

  it("FileEventSink appends JSONL and writeGameSummary persists analysis", () => {
    const dir = tmpResults();
    try {
      const stem = gameLogStem("s/1");
      assert.ok(!stem.includes("/"));
      const file = path.join(dir, "logs", `${stem}.events.jsonl`);
      const sink = new FileEventSink(file);
      sink.record(attackEv(1));
      sink.record({ minute: 2, tick: 1200, type: "action.build", actor: "us", unit: "port" });
      const result = runMockGame("ev2", DEFAULT_PARAMS, 1);
      const summary = writeGameSummary(path.join(dir, "logs"), stem, result, sink);
      const lines = fs.readFileSync(file, "utf8").trim().split("\n");
      assert.equal(lines.length, 2);
      assert.equal(JSON.parse(lines[0]).type, "action.attack");
      assert.ok(fs.existsSync(path.join(dir, "logs", `${stem}.summary.json`)));
      assert.equal(summary.eventCount, 2);
      assert.ok(summary.analysis.aggression.attackCount >= 1);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("dashboard store + server", () => {
  function seedResults(dir: string) {
    fs.mkdirSync(path.join(dir, "logs"), { recursive: true });
    const summary = {
      generatedAt: "2027-01-01T00:00:00.000Z", seed: "s1", outcome: "dead",
      result: { seed: "s1", outcome: "dead", finalShare: 0.02, finalRank: 5, minutes: 7 },
      analysis: { primaryReason: "eliminated", aggression: { index: 0.42 } },
      recentEvents: [{ minute: 1, tick: 600, type: "action.attack", actor: "us", targetId: "p2", troops: 900 }],
    };
    fs.writeFileSync(path.join(dir, "logs", "s1.summary.json"), JSON.stringify(summary));
    fs.writeFileSync(path.join(dir, "eval_x.jsonl"), [
      JSON.stringify({ seed: "e0", outcome: "timeout", finalShare: 0.2 }),
      "{torn line from a concurrent writer",
      JSON.stringify({ seed: "e1", outcome: "win", finalShare: 0.85 }),
      "",
    ].join("\n"));
    writeLiveStatus(dir, { tool: "eval", played: 3, wins: 1, deaths: 1, timeouts: 1, errors: 0, recent: [] });
  }

  it("aggregates totals, skips torn lines, prefers summaries", () => {
    const dir = tmpResults();
    try {
      seedResults(dir);
      const st = getDashboardStatus(dir);
      assert.equal(st.totals.games, 1); // summary wins over eval rows as canonical source
      assert.equal(st.totals.deaths, 1);
      assert.equal(st.totals.summaries, 1);
      assert.equal(st.live?.tool, "eval");
      assert.equal(st.recentEvents.length, 1);
      assert.equal(st.recentGames[0].primaryReason, "eliminated");
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("falls back to eval rows when no summaries exist", () => {
    const dir = tmpResults();
    try {
      fs.writeFileSync(path.join(dir, "eval_y.jsonl"), [
        JSON.stringify({ seed: "a", outcome: "win", finalShare: 0.9 }),
        "{broken",
        JSON.stringify({ seed: "b", outcome: "dead", finalShare: 0.1 }),
        "",
      ].join("\n"));
      const st = getDashboardStatus(dir);
      assert.equal(st.totals.games, 2);
      assert.equal(st.totals.wins, 1);
      assert.equal(st.totals.winRate, 0.5);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("serves UI + API read-only, 404s traversal, rejects POST", async () => {
    const dir = tmpResults();
    seedResults(dir);
    const server = createDashboardServer({ resultsDir: dir });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const port = (server.address() as { port: number }).port;
      const base = `http://127.0.0.1:${port}`;
      const health = (await (await fetch(`${base}/api/health`)).json()) as { ok: boolean };
      assert.equal(health.ok, true);
      const status = (await (await fetch(`${base}/api/status`)).json()) as { totals: { games: number } };
      assert.equal(status.totals.games, 1);
      const home = await (await fetch(`${base}/`)).text();
      assert.match(home, /Tracking Dashboard/);
      assert.match(home, /data-theme="dark"/);
      const css = await (await fetch(`${base}/styles.css`)).text();
      assert.match(css, /prefers-color-scheme|data-theme/);
      const js = await (await fetch(`${base}/app.js`)).text();
      assert.match(js, /api\/status/);
      assert.equal((await fetch(`${base}/../package.json`)).status, 404);
      assert.equal((await fetch(`${base}/api/status`, { method: "POST" })).status, 405);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("server CLI stays alive and serves (regression: exit-on-listen bug)", async () => {
    const child = spawn(process.execPath,
      ["src/dashboard/server.mjs", "--port", "0", "--host", "127.0.0.1"],
      { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"] });
    try {
      const port = await new Promise<number>((resolve, reject) => {
        const t = setTimeout(() => reject(new Error("dashboard did not start in 5s")), 5000);
        let buf = "";
        child.stderr.on("data", (d) => {
          buf += d;
          const m = buf.match(/127\.0\.0\.1:(\d+)\//);
          if (m) { clearTimeout(t); resolve(Number(m[1])); }
        });
        child.on("exit", (code) => { clearTimeout(t); reject(new Error(`dashboard exited early (${code}): ${buf}`)); });
      });
      const health = await (await fetch(`http://127.0.0.1:${port}/api/health`)).json() as { ok: boolean };
      assert.equal(health.ok, true);
    } finally {
      child.kill("SIGKILL");
    }
  });

  it("serves favicon + security headers and revalidates static assets with ETag/304", async () => {
    const dir = tmpResults();
    const server = createDashboardServer({ resultsDir: dir });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const port = (server.address() as { port: number }).port;
      const base = `http://127.0.0.1:${port}`;
      const fav = await fetch(`${base}/favicon.svg`);
      assert.equal(fav.status, 200);
      assert.match(fav.headers.get("content-type") ?? "", /image\/svg/);
      const first = await fetch(`${base}/app.js`);
      const etag = first.headers.get("etag");
      assert.ok(etag, "app.js should carry an ETag");
      assert.match(first.headers.get("content-security-policy") ?? "", /default-src 'self'/);
      assert.equal(first.headers.get("x-content-type-options"), "nosniff");
      await first.text();
      const second = await fetch(`${base}/app.js`, { headers: { "if-none-match": etag as string } });
      assert.equal(second.status, 304);
      assert.equal(await second.text(), "");
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("store reads large eval JSONL via chunked tail (last rows survive)", () => {
    const dir = tmpResults();
    try {
      const lines: string[] = [];
      for (let i = 0; i < 6000; i++) {
        lines.push(JSON.stringify({ seed: `bulk-${i}`, outcome: i === 5999 ? "win" : "dead", finalShare: 0.1, finalRank: 3, minutes: 5 }));
      }
      fs.writeFileSync(path.join(dir, "eval_bulk.jsonl"), lines.join("\n") + "\n");
      const st = getDashboardStatus(dir);
      assert.equal(st.totals.games, 400); // capped tail, not the whole 6000-row file
      // recentGames is the newest 30 of the capped tail (oldest-first within
      // the tail window): the file's last rows must dominate the window.
      const seeds = st.recentGames.map((g) => g.seed);
      assert.equal(seeds.at(-1), "bulk-5629");
      assert.equal(st.totals.wins, 1); // the file's final row (the lone win) is inside the tail window
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it("dashboard wrappers exist and delegate to the server core", () => {
    for (const ext of [".ps1", ".cmd", ".sh"]) {
      assert.ok(fs.existsSync(path.join(ROOT, "scripts", `dashboard${ext}`)), `scripts/dashboard${ext}`);
    }
    assert.match(fs.readFileSync(path.join(ROOT, "scripts/dashboard.ps1"), "utf8"), /server\.mjs/);
    assert.match(fs.readFileSync(path.join(ROOT, "scripts/dashboard.sh"), "utf8"), /server\.mjs/);
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")) as { scripts: Record<string, string> };
    assert.match(pkg.scripts["dashboard"], /server\.mjs/);
  });
});
