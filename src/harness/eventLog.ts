// SPDX-License-Identifier: AGPL-3.0-only
/**
 * File-backed event sink + per-game summary writer (host side, Node fs).
 *
 * For every finished game BotGame writes, under results/logs/:
 *   <seed>--<timestamp>.events.jsonl   one event per line (streamable)
 *   <seed>--<timestamp>.summary.json   result + aggression + loss/win
 *                                      analysis + recent events (dashboard)
 * The summary is what "log on winning or losing" means in practice: the
 * analysis (why/how the bot lost, with values) is computed at game end
 * from the recorded stream via src/bot/events.ts analyzeGame().
 */
import fs from "node:fs";
import path from "node:path";
import { analyzeGame, type EventSink, type GameEvent } from "../bot/events.js";
import { log } from "./log.mjs";
import type { MockResult } from "./mockEngine.js";

/** Flush the file sink when the buffered tail reaches this many chars (~32KB). */
const FLUSH_CHARS = 32_768;

export class FileEventSink implements EventSink {
  private ring: GameEvent[] = [];
  /** Full retained stream (capped) so end-of-game analysis is exact, not windowed. */
  readonly events: GameEvent[] = [];
  count = 0;
  private buffer = "";
  constructor(readonly filePath: string, private maxRetained = 200_000) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, ""); // truncate/create eagerly so failures surface early
  }
  record(event: GameEvent): void {
    this.count++;
    if (this.events.length < this.maxRetained) this.events.push(event);
    this.ring.push(event);
    if (this.ring.length > 50) this.ring.shift();
    // Buffered appends: one open/write/close per ~32KB instead of per
    // event (appendFileSync per record dominated sink cost in bulk
    // logging). writeGameSummary flushes, so completed games always
    // have full files; a hard-killed process loses at most the tail.
    this.buffer += JSON.stringify(event) + "\n";
    if (this.buffer.length >= FLUSH_CHARS) this.flush();
  }
  /** Write any buffered tail to disk. Also called by writeGameSummary. */
  flush(): void {
    if (!this.buffer) return;
    const data = this.buffer;
    this.buffer = "";
    try {
      fs.appendFileSync(this.filePath, data);
    } catch (e) {
      log.warn(`event log write failed (${this.filePath}): ${(e as Error).message}`);
    }
  }
  lastEvents(n = 50): GameEvent[] { return this.ring.slice(-n); }
}

/**
 * Routes events to per-actor sinks (league games: actor `league-<i>` →
 * sinks[i]; everything else → sinks[fallback]). Never throws.
 */
export class DemuxEventSink implements EventSink {
  constructor(private sinks: EventSink[], private fallback = 0) {}
  record(event: GameEvent): void {
    let idx = this.fallback;
    if (event.actor.startsWith("league-")) {
      const n = Number.parseInt(event.actor.slice("league-".length), 10);
      if (Number.isInteger(n) && n >= 0 && n < this.sinks.length) idx = n;
    }
    try { this.sinks[idx]?.record(event); } catch { /* sinks must not break the sim */ }
  }
}

/** Filesystem-safe stem for a seed + run timestamp. */
export function gameLogStem(seed: string, at = new Date()): string {
  const safeSeed = String(seed).replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 64) || "seed";
  return `${safeSeed}--${at.toISOString().replace(/[:.]/g, "-")}`;
}

export interface GameSummary {
  generatedAt: string;
  seed: string;
  outcome: string;
  result: MockResult;
  analysis: ReturnType<typeof analyzeGame>;
  eventsFile: string;
  eventCount: number;
  recentEvents: GameEvent[];
}

/** Compute analysis from the sink's retained recent events + in-memory count when full stream isn't kept. */
export function writeGameSummary(
  logsDir: string,
  stem: string,
  result: MockResult,
  sink: FileEventSink | { count: number; lastEvents(n?: number): GameEvent[]; filePath?: string },
  allEvents?: readonly GameEvent[],
): GameSummary {
  // Ensure the .events.jsonl on disk is complete (incl. the game.end
  // record the runner just wrote) before the summary points at it.
  (sink as { flush?: () => void }).flush?.();
  const retained = (sink as { events?: readonly GameEvent[] }).events;
  const events = allEvents ?? retained ?? sink.lastEvents(50);
  const analysis = analyzeGame(result, events);
  const summary: GameSummary = {
    generatedAt: new Date().toISOString(),
    seed: result.seed,
    outcome: result.outcome,
    result,
    analysis,
    eventsFile: sink.filePath ? path.relative(process.cwd(), sink.filePath) : "",
    eventCount: sink.count,
    recentEvents: sink.lastEvents(20),
  };
  fs.mkdirSync(logsDir, { recursive: true });
  fs.writeFileSync(path.join(logsDir, `${stem}.summary.json`), JSON.stringify(summary, null, 2));
  log.info(`game log: outcome=${result.outcome} primary=${analysis.primaryReason} events=${sink.count}`, { file: summary.eventsFile });
  return summary;
}
