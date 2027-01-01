// SPDX-License-Identifier: AGPL-3.0-only
/* Tracking dashboard client: live status pushes over SSE (/api/events)
   while enabled, with a 3s /api/status polling fallback if the stream
   drops. All server data is rendered via textContent (never innerHTML
   with game data) so log contents cannot inject markup into the page. */
(() => {
  "use strict";
  const $ = (id) => document.getElementById(id);
  let enabled = true;
  let es = null;        // EventSource (SSE push), null when stopped
  let pollTimer = null; // fallback polling interval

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
    if (enabled) startTransport();
    else stopTransport();
    renderPill();
  };

  function renderPill(state = "push") {
    const pill = $("livePill");
    if (!enabled) { pill.textContent = "updates paused"; pill.className = "pill"; return; }
    if (state === "push") { pill.textContent = "● live (push)"; pill.className = "pill on"; }
    else if (state === "poll") { pill.textContent = "● live (polling)"; pill.className = "pill on"; }
    else { pill.textContent = "○ reconnecting…"; pill.className = "pill"; }
  }

  function stopPoll() { if (pollTimer) { clearInterval(pollTimer); pollTimer = null; } }
  function startPollFallback() {
    if (!enabled || pollTimer) return;
    refresh();
    pollTimer = setInterval(refresh, 3000);
  }
  function startPush() {
    if (!enabled || es || typeof EventSource === "undefined") { if (enabled && !es) startPollFallback(); return; }
    try { es = new EventSource("/api/events"); } catch { startPollFallback(); return; }
    es.addEventListener("status", (e) => {
      try { render(JSON.parse(e.data)); renderPill("push"); } catch { /* malformed frame */ }
    });
    es.onopen = () => { stopPoll(); renderPill("push"); };
    es.onerror = () => { renderPill("off"); startPollFallback(); };
  }
  function startTransport() { startPush(); }
  function stopTransport() {
    if (es) { es.close(); es = null; }
    stopPoll();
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
        let seedCell = g.seed;
        if (g.file) {
          const btn = el("button", "link", g.seed);
          btn.type = "button";
          btn.title = "Show event timeline + share chart";
          btn.onclick = () => openDetail(g.file);
          seedCell = btn;
        }
        const cells = [
          ["Seed", seedCell], ["Outcome", badge], ["Share", (g.finalShare ?? 0).toFixed(3)],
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
      if (!es) renderPill("poll");
    } catch (_e) {
      renderPill("off");
    }
  }

  document.addEventListener("visibilitychange", () => {
    if (document.hidden) stopTransport();
    else if (enabled) startTransport();
  });

  // ---- Per-game drill-down -------------------------------------------------
  function sparkline(series) {
    if (!series || !series.length) return null;
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 100 32");
    svg.setAttribute("preserveAspectRatio", "none");
    svg.setAttribute("class", "spark");
    svg.setAttribute("role", "img");
    const maxShare = Math.max(...series.map((pt) => pt.share), 0.001);
    const maxMin = Math.max(...series.map((pt) => pt.minute), 0.001);
    const title = document.createElementNS(ns, "title");
    title.textContent = `land share over time (peak ${(maxShare * 100).toFixed(1)}% at ${maxMin.toFixed(1)}m)`;
    svg.append(title);
    const pts = series.map((pt) =>
      `${((pt.minute / maxMin) * 100).toFixed(1)},${(31 - (pt.share / maxShare) * 29).toFixed(1)}`).join(" ");
    const pl = document.createElementNS(ns, "polyline");
    pl.setAttribute("points", pts);
    pl.setAttribute("fill", "none");
    pl.setAttribute("stroke", "currentColor");
    pl.setAttribute("stroke-width", "1.5");
    pl.setAttribute("vector-effect", "non-scaling-stroke");
    svg.append(pl);
    return svg;
  }

  function renderDetail(d) {
    const panel = $("detailPanel");
    const body = $("detailBody");
    panel.hidden = false;
    $("detailTitle").textContent = `Game detail — ${d.seed}`;
    body.replaceChildren();
    const r = d.result ?? {};
    body.append(el("p", "detail-meta",
      `${d.outcome} · ${r.minutes !== null && r.minutes !== undefined ? Number(r.minutes).toFixed(1) + " min" : "—"} · ` +
      `final share ${((r.finalShare ?? 0) * 100).toFixed(1)}% · peak ${((r.maxShare ?? 0) * 100).toFixed(1)}% · ` +
      `rank ${r.finalRank ?? "—"}${d.seriesTruncated ? " · series sampled" : ""}`));
    const spark = sparkline(d.series);
    if (spark) body.append(spark);
    else body.append(el("p", "dim small", "No share samples in the recorded events."));
    const reasons = d.analysis?.reasons;
    if (Array.isArray(reasons) && reasons.length) {
      const ul = el("ul", "events");
      for (const x of reasons) {
        const li = el("li");
        li.append(el("b", null, x.code), document.createTextNode(` — ${x.detail}`));
        ul.append(li);
      }
      body.append(ul);
    }
    const aggr = d.analysis?.aggression;
    if (aggr) {
      body.append(el("p", "detail-meta",
        `aggression ${aggr.index ?? "—"} · attacks ${aggr.attackCount ?? "—"} (${aggr.attacksPerMin ?? "—"}/min) · ` +
        `boats ${aggr.boatCount ?? 0} · builds ${aggr.buildCount ?? 0} · nukes ${aggr.nukes ?? 0} · counters approx ${aggr.countersApprox ?? 0}`));
    }
    const tl = el("h3", null, "Event timeline (latest first)");
    body.append(tl);
    const events = [...(d.events ?? [])].reverse();
    if (!events.length) {
      body.append(el("p", "dim small", "No events retained for this game."));
    } else {
      const ul = el("ul", "events timeline");
      for (const e of events.slice(0, 120)) {
        const li = el("li");
        const bits = [`${Number(e.minute ?? 0).toFixed(1)}m`, e.type, e.actor].filter(Boolean).join(" · ");
        li.append(el("b", null, bits));
        const extra = [e.targetId ? `\u2192${e.targetId}` : "", e.unit ?? e.kind ?? "", e.troops !== undefined ? `troops=${e.troops}` : ""].filter(Boolean).join(" ");
        if (extra) li.append(document.createTextNode(` ${extra}`));
        ul.append(li);
      }
      body.append(ul);
    }
    panel.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }

  async function openDetail(file) {
    const body = $("detailBody");
    $("detailPanel").hidden = false;
    $("detailTitle").textContent = "Game detail — loading…";
    body.replaceChildren(el("p", "dim", "Loading…"));
    try {
      const r = await fetch(`/api/game?file=${encodeURIComponent(file)}`, { cache: "no-store" });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      renderDetail(await r.json());
    } catch (err) {
      $("detailTitle").textContent = "Game detail";
      body.replaceChildren(el("p", "dim", `Could not load game detail (${err.message}).`));
    }
  }
  $("closeDetail").onclick = () => { $("detailPanel").hidden = true; };

  // ---- Run control (only when the server was started with --control) ----
  async function initControl() {
    let session = null;
    try { session = await (await fetch("/api/session", { cache: "no-store" })).json(); } catch { return; }
    if (!session?.control) return;
    $("controlPanel").hidden = false;
    const tokenInput = $("ctlToken");
    tokenInput.value = localStorage.getItem("ofml-control-token") ?? "";
    const toolSel = $("ctlTool");
    const syncToolFields = () => {
      const isTune = toolSel.value === "tune";
      $("ctlGensWrap").hidden = !isTune;
      $("ctlSetsWrap").hidden = isTune;
    };
    toolSel.onchange = syncToolFields;
    syncToolFields();
    const setStatus = (msg) => { $("ctlStatus").textContent = msg; };
    const refreshRun = async () => {
      try {
        const d = await (await fetch("/api/runs", { cache: "no-store" })).json();
        if (!d.run) setStatus("no run yet");
        else setStatus(`${d.run.label} — ${d.run.done ? `finished (exit ${d.run.exitCode})` : `running (pid ${d.run.pid})`}`);
      } catch { setStatus("run status unavailable"); }
    };
    const post = async (path, payload) => {
      const token = tokenInput.value.trim();
      if (!token) { setStatus("paste the control token from the server console first"); return null; }
      localStorage.setItem("ofml-control-token", token);
      const r = await fetch(path, {
        method: "POST",
        headers: { "content-type": "application/json", "x-ofml-token": token },
        body: JSON.stringify(payload ?? {}),
      });
      const data = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(data.error ?? `HTTP ${r.status}`);
      return data;
    };
    $("ctlStart").onclick = async () => {
      const payload = {
        tool: toolSel.value,
        seeds: Number($("ctlSeeds").value),
        maxMin: Number($("ctlMaxMin").value),
        difficulty: $("ctlDiff").value,
        tag: $("ctlTag").value.trim() || "dash",
      };
      if (toolSel.value === "tune") payload.gens = Number($("ctlGens").value);
      const setsText = $("ctlSets").value.trim();
      if (toolSel.value === "eval" && setsText) {
        try { payload.sets = JSON.parse(setsText); }
        catch { setStatus("Sets JSON does not parse"); return; }
      }
      try {
        await post("/api/runs", payload);
        setStatus(`started ${payload.tool} run — watch the Live run panel`);
      } catch (e) { setStatus(`start failed: ${e.message}`); }
      refreshRun();
    };
    $("ctlStop").onclick = async () => {
      try { await post("/api/runs/stop", {}); setStatus("stop requested"); }
      catch (e) { setStatus(`stop failed: ${e.message}`); }
      refreshRun();
    };
    refreshRun();
  }
  initControl();

  renderPill("push");
  startTransport();
})();
