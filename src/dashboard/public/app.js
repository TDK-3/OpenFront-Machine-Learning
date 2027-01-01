// SPDX-License-Identifier: AGPL-3.0-only
/* Tracking dashboard client: polls /api/status every 1s while enabled.
   All server data is rendered via textContent (never innerHTML with game
   data) so log contents cannot inject markup into the page. */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  let enabled = true;
  let timer = null;

  const root = document.documentElement;
  const storedTheme = localStorage.getItem("ofml-theme");
  const prefersLight = window.matchMedia("(prefers-color-scheme: light)").matches;
  root.dataset.theme = storedTheme ?? (prefersLight ? "light" : "dark");
  const themeBtn = $("toggleTheme");
  const syncThemeBtn = () => { themeBtn.textContent = root.dataset.theme === "dark" ? "Light mode" : "Dark mode"; };
  syncThemeBtn();
  themeBtn.onclick = () => {
    root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
    localStorage.setItem("ofml-theme", root.dataset.theme);
    syncThemeBtn();
  };

  const toggleBtn = $("toggleLive");
  toggleBtn.onclick = () => {
    enabled = !enabled;
    toggleBtn.textContent = enabled ? "Pause updates" : "Resume updates";
    toggleBtn.setAttribute("aria-pressed", String(enabled));
    if (enabled) { refresh(); timer = setInterval(refresh, 1000); }
    else if (timer) { clearInterval(timer); timer = null; }
    renderPill();
  };

  function renderPill(state = "on") {
    const pill = $("livePill");
    if (!enabled) { pill.textContent = "updates paused"; pill.className = "pill"; return; }
    pill.textContent = state === "on" ? "● live" : "○ reconnecting…";
    pill.className = state === "on" ? "pill on" : "pill";
  }

  function el(tag, cls, text) {
    const n = document.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  }

  function card(label, value) {
    const c = el("div", "card");
    c.append(el("div", "k", label), el("div", "v", String(value)));
    return c;
  }

  function render(status) {
    $("updated").textContent = `updated ${new Date(status.generatedAt).toLocaleTimeString()} · ${status.resultsDir}`;
    const t = status.totals;
    const cards = $("cards");
    cards.replaceChildren(
      card("Games tracked", t.games),
      card("Wins", t.wins),
      card("Win rate", `${(t.winRate * 100).toFixed(1)}%`),
      card("Deaths", t.deaths),
      card("Timeouts", t.timeouts),
      card("Avg final share", t.avgFinalShare),
      card(t.avgAggression === null ? "Avg aggression" : "Avg aggression", t.avgAggression ?? "—"),
    );

    const livePanel = $("livePanel");
    if (status.live) {
      livePanel.hidden = false;
      const body = $("liveBody");
      body.replaceChildren();
      const L = status.live;
      body.append(el("p", null,
        `${L.tool}${L.tag ? ` (${L.tag})` : ""}${L.name ? ` (${L.name})` : ""} · played ${L.played ?? 0} · ` +
        `wins ${L.wins ?? 0} · deaths ${L.deaths ?? 0} · timeouts ${L.timeouts ?? 0} · errors ${L.errors ?? 0}` +
        `${L.done ? " · finished" : " · running…"}${L.updatedAt && !Number.isNaN(Date.parse(String(L.updatedAt))) ? ` · updated ${new Date(L.updatedAt).toLocaleTimeString()}` : ""}`));
      const recent = (L.recent ?? []).slice(-8).reverse();
      if (recent.length) {
        const ul = el("ul", "events");
        for (const g of recent) {
          const li = el("li");
          li.append(el("b", null, `${g.seed} `), document.createTextNode(
            `${g.outcome} · share ${(g.finalShare ?? 0).toFixed(3)}` +
            (g.finalRank !== null && g.finalRank !== undefined ? ` · rank ${g.finalRank}` : "")));
          ul.append(li);
        }
        body.append(ul);
      }
    } else {
      livePanel.hidden = true;
    }

    const gamesBody = $("gamesBody");
    gamesBody.replaceChildren();
    const games = status.recentGames ?? [];
    if (!games.length) {
      gamesBody.append(el("p", "dim", "No games yet — run a training/eval and results will appear here."));
    } else {
      const table = el("table");
      const head = el("tr");
      for (const h of ["Seed", "Outcome", "Share", "Rank", "Minutes", "Why (primary)", "Aggression", "Source"]) head.append(el("th", null, h));
      const thead = el("thead");
      thead.append(head);
      table.append(thead);
      const tbody = el("tbody");
      for (const g of games) {
        const tr = el("tr");
        const badge = el("span", `badge ${["win", "dead", "timeout", "lost"].includes(g.outcome) ? g.outcome : "other"}`, g.outcome);
        const cells = [
          ["Seed", g.seed], ["Outcome", badge], ["Share", (g.finalShare ?? 0).toFixed(3)],
          ["Rank", g.finalRank ?? "—"], ["Minutes", g.minutes !== null && g.minutes !== undefined ? Number(g.minutes).toFixed(1) : "—"],
          ["Why (primary)", g.primaryReason ?? "—"],
          ["Aggression", g.aggressionIndex !== null && g.aggressionIndex !== undefined ? Number(g.aggressionIndex).toFixed(2) : "—"],
          ["Source", g.source ?? "—"],
        ];
        for (const [k, v] of cells) {
          const td = el("td");
          td.dataset.k = k;
          if (typeof v === "string" || typeof v === "number") td.textContent = String(v);
          else td.append(v);
          tr.append(td);
        }
        tbody.append(tr);
      }
      table.append(tbody);
      gamesBody.append(table);
    }

    const eventsBody = $("eventsBody");
    eventsBody.replaceChildren();
    const events = status.recentEvents ?? [];
    if (!events.length) {
      eventsBody.append(el("p", "dim", "No events recorded yet — run a BotGame (event log on by default) or an Eval with --events."));
    } else {
      const ul = el("ul", "events");
      for (const e of events.slice(0, 30)) {
        const li = el("li");
        const bits = [`${Number(e.minute ?? 0).toFixed(1)}m`, e.type, e.actor].filter(Boolean).join(" · ");
        li.append(el("b", null, bits));
        const extra = [e.targetId ? `→${e.targetId}` : "", e.unit ?? e.kind ?? "", e.troops !== undefined ? `troops=${e.troops}` : ""].filter(Boolean).join(" ");
        if (extra) li.append(document.createTextNode(` ${extra}`));
        if (e.seed) li.append(document.createTextNode(` (${e.seed})`));
        ul.append(li);
      }
      eventsBody.append(ul);
    }

    const tunePanel = $("tunePanel");
    if (status.tune?.generations?.length) {
      tunePanel.hidden = false;
      const body = $("tuneBody");
      body.replaceChildren();
      const ul = el("ul", "events");
      for (const g of status.tune.generations) {
        const b = g.best ?? {};
        ul.append(el("li", null, `gen ${g.gen}: fit ${b.fit ?? "—"} · wins ${b.wins ?? "—"} · deaths ${b.deaths ?? "—"} · share ${b.share ?? "—"}`));
      }
      body.append(ul);
    } else {
      tunePanel.hidden = true;
    }
  }

  async function refresh() {
    try {
      const r = await fetch("/api/status", { cache: "no-store" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      render(await r.json());
      renderPill("on");
    } catch (_e) {
      renderPill("off");
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) { if (timer) clearInterval(timer); timer = null; }
    else if (enabled && !timer) { refresh(); timer = setInterval(refresh, 1000); }
  });

  renderPill("on");
  refresh();
  timer = setInterval(refresh, 1000);
})();
