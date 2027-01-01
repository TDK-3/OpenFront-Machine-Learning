// SPDX-License-Identifier: AGPL-3.0-only
/**
 * Page-interaction snippets for openfront.io (adapted patterns).
 *
 * These are small DOM helpers for driving the site's UI from a
 * userscript or a Playwright test against a LOCAL dev server.
 * They are intentionally minimal — the real bot drives the engine
 * directly (see userscript/), it does not click. Use these for:
 *  - opening the single-player modal and enabling autoplay,
 *  - starting a game and waiting for the spawn phase,
 *  - exporting the per-game log after a game ends.
 *
 * Selectors follow the v0.38 client (SinglePlayerModal toggles are
 * `labelKey`-driven; see engine-patch/autoplay.patch). If the site
 * changes its DOM, these break first — that is expected and contained.
 *
 * The `page` objects are structural subsets of Playwright's Page
 * (`:has-text` selectors are Playwright syntax). Helpers return whether
 * the action actually happened instead of swallowing failures, so
 * callers can assert on it.
 */

export const SEL = {
  // Probe-verified 2027-01-01 (temp/ run against the v0.38.2 dev
  // client): the home screen has a big "SOLO" button (no "Single
  // Player" text, no data-testid); the top-nav "PLAY" instead opens
  // the multiplayer lobby browser. :text-is is exact-match.
  singlePlayerButton: 'button:text-is("SOLO")',
  // From engine-patch/autoplay.patch (labelKey game_settings.bot_autoplay);
  // the rendered DOM attribute is NOT yet probe-verified (the first
  // probe never opened the modal) — temp probe v2 dumps it.
  autoplayToggle: '[data-label-key="game_settings.bot_autoplay"]',
  // Modal start-button label likewise pending probe v2.
  startButton: 'button:has-text("Start"), button:has-text("Play")',
  gameCanvas: "canvas",
} as const;

export interface PageLike {
  click: (s: string) => Promise<void>;
  waitForSelector: (s: string, o?: object) => Promise<unknown>;
}

/** Wait for the game canvas to exist (game started). Rejects on timeout. */
export async function waitForGame(page: PageLike, timeoutMs = 30_000) {
  await page.waitForSelector(SEL.gameCanvas, { timeout: timeoutMs });
}

/** Open single-player modal (local dev server / test harness). */
export async function openSinglePlayer(page: PageLike) {
  await page.click(SEL.singlePlayerButton);
}

/**
 * Enable the autoplay toggle if present (requires engine-patch applied).
 * Returns true only if the toggle was found AND clicked.
 */
export async function enableAutoplay(page: PageLike): Promise<boolean> {
  const found = await page.waitForSelector(SEL.autoplayToggle, { timeout: 5_000 })
    .then(() => true).catch(() => false);
  if (!found) return false;
  await page.click(SEL.autoplayToggle);
  return true;
}

/** Click Start/Play and wait for the game to boot. */
export async function startGame(page: PageLike) {
  await page.click(SEL.startButton);
  await waitForGame(page);
}

/**
 * Export the per-game log (userscript stores it under a known key;
 * this snippet triggers the download via the panel button).
 * Returns true only if the export button was clicked.
 */
export async function exportGameLog(page: PageLike): Promise<boolean> {
  try {
    await page.click('[data-action="export-log"]');
    return true;
  } catch {
    return false;
  }
}
