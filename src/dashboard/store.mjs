// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Dashboard data aggregation (read-only over results/).
 *
 * Sources, in priority order:
 *   1. results/logs/*.summary.json — per-game records with aggression +
 *      win/loss analysis (written by BotGame when event logging is on).
 *   2. results/eval_*.jsonl / tune_*.jsonl game rows — fallback totals
 *      when summaries are absent (bulk Eval/Tune runs).
 *   3. results/live/status.json — the currently-running tool's status.
 * Torn/partial JSONL lines (a writer appending right now) are skipped.
 * Everything is bounded: newest files, capped tails, capped summaries.
 */
import fs from "node:fs";
import path from "node:path";
import { readLiveStatus } from "../harness/live.mjs";

const MAX_FILES = 6;
const MAX_TAIL_LINES = 400;
const MAX_SUMMARIES = 200;

function newestFiles(dir, suffix, limit = MAX_FILES) {
  try {
    return fs.readdirSync(dir)
      .filter((f) => f.endsWith(suffix))
      .map((f) => path.join(dir, f))
      .map((p) => ({ p, m: fs.statSync(p).mtimeMs }))
      .sort((a, b) => b.m - a.m)
      .slice(0, limit)
      .map((x) => x.p);
  } catch {
    return [];
  }
}

const TAIL_CHUNK_BYTES = 256 * 1024;

function tailJsonl(file, maxLines = MAX_TAIL_LINES) {
  let text;
  try {
    // Read only the last chunk: eval JSONL files can grow to hundreds of
    // MB during long tuning sessions, and the dashboard polls every 1s.
    const { size } = fs.statSync(file);
    if (size <= TAIL_CHUNK_BYTES) {
      text = fs.readFileSync(file, "utf8");
    } else {
      const buf = Buffer.alloc(TAIL_CHUNK_BYTES);
      const fd = fs.openSync(file, "r");
      try {
        fs.readSync(fd, buf, 0, TAIL_CHUNK_BYTES, size - TAIL_CHUNK_BYTES);
      } finally {
        fs.closeSync(fd);
      }
      text = buf.toString("utf8");
      const nl = text.indexOf("\n");
      if (nl >= 0) text = text.slice(nl + 1); // drop the partial first line
    }
  } catch {
    return [];
  }
  const lines = text.split("\n").filter((l) => l.trim());
  const out = [];
  for (const line of lines.slice(-maxLines)) {
    try { out.push(JSON.parse(line)); } catch { /* torn line from a concurrent append */ }
  }
  return out;
}

function readSummaries(logsDir) {
  const out = [];
  for (const file of newestFiles(logsDir, ".summary.json", MAX_SUMMARIES)) {
    try {
      const s = JSON.parse(fs.readFileSync(file, "utf8"));
      if (s && typeof s === "object" && s.result) out.push({ ...s, _file: path.basename(file) });
    } catch { /* skip unreadable */ }
  }
  return out.sort((a, b) => String(b.generatedAt ?? "").localeCompare(String(a.generatedAt ?? "")));
}

/** Read [start, start+len) bytes of a file as utf8 (partial line at either edge is caller's problem). */
function readRange(file, start, len) {
  const fd = fs.openSync(file, "r");
  try {
    const buf = Buffer.alloc(len);
    const n = fs.readSync(fd, buf, 0, len, start);
    return buf.toString("utf8", 0, n);
  } finally {
    fs.closeSync(fd);
  }
}

const DETAIL_HEAD_BYTES = 2 * 1024 * 1024;
const DETAIL_TAIL_BYTES = 2 * 1024 * 1024;
const DETAIL_MAX_EVENTS = 300;
const DETAIL_MAX_SERIES = 240;

function parseEventLines(text) {
  const out = [];
  for (const line of text.split("\n")) {
    if (!line.trim()) continue;
    try { const e = JSON.parse(line); if (e && typeof e === "object" && typeof e.minute === "number") out.push(e); } catch { /* torn edge line */ }
  }
  return out;
}

/**
 * Per-game drill-down: summary + bounded event timeline + share series.
 * The events file can be tens of MB; read only a head chunk (opening)
 * and a tail chunk (closing + timeline) — never the whole file.
 * `file` must be a plain `<stem>.summary.json` basename (no separators):
 * anything else returns null so the route can 400/404 without ever
 * constructing a user-controlled path.
 */
export function readGameDetail(resultsDir, file) {
  if (typeof file !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*\.summary\.json$/.test(file) || file.includes("..")) return null;
  const logsDir = path.join(resultsDir, "logs");
  let summary;
  try {
    summary = JSON.parse(fs.readFileSync(path.join(logsDir, file), "utf8"));
  } catch {
    return null;
  }
  if (!summary || typeof summary !== "object" || !summary.result) return null;
  const stem = file.slice(0, -".summary.json".length);
  const eventsFile = path.join(logsDir, `${stem}.events.jsonl`);
  let head = [];
  let tail = [];
  try {
    const { size } = fs.statSync(eventsFile);
    if (size > 0) {
      const headLen = Math.min(size, DETAIL_HEAD_BYTES);
      head = parseEventLines(readRange(eventsFile, 0, headLen));
      if (size > headLen) {
        const tailLen = Math.min(size, DETAIL_TAIL_BYTES);
        let tailText = readRange(eventsFile, size - tailLen, tailLen);
        const nl = tailText.indexOf("\n");
        if (nl >= 0) tailText = tailText.slice(nl + 1); // drop partial first line
        tail = parseEventLines(tailText);
      }
    }
  } catch { /* missing events file is fine — summary-only detail */ }
  // Share-over-time series from events carrying myShare, downsampled.
  const seriesRaw = [];
  for (const e of [...head, ...tail]) {
    if (typeof e.myShare === "number" && Number.isFinite(e.myShare)) seriesRaw.push({ minute: e.minute, share: e.myShare });
  }
  const stride = Math.max(1, Math.ceil(seriesRaw.length / DETAIL_MAX_SERIES));
  const series = seriesRaw.filter((_, i) => i % stride === 0).slice(0, DETAIL_MAX_SERIES);
  return {
    file,
    seed: summary.seed ?? stem,
    outcome: summary.outcome ?? summary.result.outcome ?? "unknown",
    generatedAt: summary.generatedAt ?? null,
    result: summary.result,
    analysis: summary.analysis ?? null,
    // Timeline comes from the tail chunk; small files fit entirely in the
    // head chunk (tail empty) — fall back to head so they still show.
    events: (tail.length ? tail : head).slice(-DETAIL_MAX_EVENTS),
    series,
    seriesTruncated: seriesRaw.length > series.length,
  };
}

function outcomeOf(row) {
  return row?.outcome ?? row?.result?.outcome ?? "unknown";
}

export function getDashboardStatus(resultsDir, { now = new Date() } = {}) {
  const summaries = readSummaries(path.join(resultsDir, "logs"));
  const evalRows = newestFiles(resultsDir, ".jsonl")
    .filter((f) => path.basename(f).startsWith("eval_"))
    .flatMap((f) => tailJsonl(f))
    .filter((r) => r && typeof r === "object" && "seed" in r);

  const useSummaries = summaries.length > 0;
  const games = useSummaries
    ? summaries.map((s) => ({
        seed: s.seed, outcome: s.outcome, finalShare: s.result.finalShare ?? 0,
        finalRank: s.result.finalRank ?? null, minutes: s.result.minutes ?? null,
        at: s.generatedAt, primaryReason: s.analysis?.primaryReason ?? null,
        aggressionIndex: s.analysis?.aggression?.index ?? null,
        source: "summary", file: s._file ?? null,
      }))
    : evalRows.map((r) => ({
        seed: r.seed, outcome: outcomeOf(r), finalShare: r.finalShare ?? 0,
        finalRank: r.finalRank ?? null, minutes: r.minutes ?? null,
        at: null, primaryReason: null, aggressionIndex: null, source: "eval", file: null,
      }));

  const count = (o) => games.filter((g) => g.outcome === o).length;
  const wins = count("win");
  const live = readLiveStatus(resultsDir);
  const recentEvents = summaries
    .flatMap((s) => (s.recentEvents ?? []).map((e) => ({ ...e, seed: s.seed })))
    .slice(0, 60);

  return {
    generatedAt: now.toISOString(),
    resultsDir,
    live,
    totals: {
      games: games.length,
      wins,
      deaths: count("dead"),
      timeouts: count("timeout"),
      lost: count("lost"),
      errors: count("error"),
      winRate: games.length ? +(wins / games.length).toFixed(3) : 0,
      avgFinalShare: games.length ? +(games.reduce((s, g) => s + g.finalShare, 0) / games.length).toFixed(3) : 0,
      avgAggression: useSummaries && games.some((g) => g.aggressionIndex !== null)
        ? +(games.filter((g) => g.aggressionIndex !== null).reduce((s, g) => s + g.aggressionIndex, 0) /
            Math.max(1, games.filter((g) => g.aggressionIndex !== null).length)).toFixed(3)
        : null,
      summaries: summaries.length,
      evalRows: evalRows.length,
    },
    recentGames: games.slice(0, 30),
    recentEvents,
    tune: (() => {
      const gensFile = newestFiles(resultsDir, "_gens.jsonl", 1)[0];
      if (!gensFile) return null;
      const rows = tailJsonl(gensFile, 50).filter((r) => r && "gen" in r && "best" in r);
      return rows.length ? { file: path.basename(gensFile), generations: rows.slice(-10) } : null;
    })(),
  };
}
