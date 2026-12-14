/* The workspace around the sessions: projects and sessions in the rail, the start screen, one or two sessions side
   by side, the side panel (details, or the dock: browser, preview, files, changes, terminal, side chat), pop-out
   windows, notifications and shortcuts. Needs ws-session.js (window.WSSession, window.WSUtil). */
(function () {
  "use strict";
  const { api, el, icon, short, base, kfmt, diffstat } = window.WSUtil;
  const $ = (id) => document.getElementById(id);
  const root = $("ws");
  const store = { get: (k, d) => { try { const v = localStorage.getItem("ws." + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
                  set: (k, v) => { try { localStorage.setItem("ws." + k, JSON.stringify(v)); } catch (e) { /* private mode */ } } };
  const params = new URLSearchParams(location.search);
  const POPOUT = /^(details|browser|preview|files|changes|terminal|aside)$/.test(params.get("popout") || "") ? params.get("popout") : null;
  const TABS = ["browser", "preview", "files", "changes", "terminal", "aside"];
  const SID = /^[a-f0-9]{12}$/;
  const narrow = () => matchMedia("(max-width: 1240px)").matches;
  const state = {
    projects: [], roots: [], maxRuns: 2, views: [], focus: null, statuses: new Map(), unread: 0, firstPoll: true,
    side: POPOUT || store.get("side", "details"), order: store.get("tabs", TABS), newFolder: store.get("folder", ""),
    filter: "", expanded: new Set(), collapsed: new Set(store.get("collapsed", [])), railSig: "", railAt: 0, startSig: "",
  };
  if (!Array.isArray(state.order) || state.order.length !== TABS.length || !TABS.every(t => state.order.includes(t))) state.order = TABS.slice();
  if (narrow() && !POPOUT) state.side = null;
  const rel = (t) => { const s = Date.now() / 1000 - t; return s < 60 ? "now" : s < 3600 ? `${Math.floor(s / 60)}m` : s < 86400 ? `${Math.floor(s / 3600)}h` : `${Math.floor(s / 86400)}d`; };
  window.WSToast = (text) => toast(text);
  function toast(text, action, onAction) {
    const t = el("div", "ws-toast"); t.setAttribute("role", "status"); t.append(document.createTextNode(text));
    if (action) { const b = el("button", "", ` ${action}`); b.type = "button"; b.style.cssText = "margin-left:10px;font-weight:600;text-decoration:underline"; b.addEventListener("click", () => { onAction(); t.remove(); }); t.append(b); }
    document.body.append(t); setTimeout(() => t.remove(), action ? 7000 : 3200);
  }

  /* ============================================================ the rail: pinned, projects and their sessions */
  function allSessions() { return state.projects.flatMap(p => p.sessions.map(s => ({ ...s, project: p.name, path: p.path }))); }
  function sessionRow(s, opts) {
    const row = el("div", "ws-row sess" + (opts && opts.flat ? " pinned" : ""));
    if (state.views.some(v => v.data && v.data.id === s.id)) row.classList.add("active");
    const a = el("a", "ws-link"); a.href = `#${s.id}`;
    const dot = el("span", "ws-dot " + (s.status === "running" ? "running" : s.unread ? "unread" : s.status));
    dot.title = s.status === "running" ? "Working" : s.unread ? "Finished, not read yet" : s.status;
    const title = el("span", "ws-t", s.title); title.title = (opts && opts.flat ? `${s.project} · ` : "") + s.title;
    a.append(dot, title, el("span", "ws-meta", s.queued ? `+${s.queued}` : rel(s.updated)));
    a.addEventListener("click", (ev) => {
      if (ev.ctrlKey || ev.metaKey) { ev.preventDefault(); openSplit(s.id); }
      root.classList.remove("rail-open");
    });
    const more = el("button", "ws-more"); more.type = "button"; more.setAttribute("aria-label", `More for ${s.title}`); more.setAttribute("aria-haspopup", "menu");
    more.append(icon("more"));
    more.addEventListener("click", (ev) => { ev.preventDefault(); ev.stopPropagation(); sessionMenu(more, s, title); });
    row.append(a, more);
    return row;
  }
  function renderRail() {
    const box = $("ws-lists"), q = state.filter.trim().toLowerCase();
    const parts = [];
    if (q) {
      const hits = allSessions().filter(s => s.title.toLowerCase().includes(q) || s.project.toLowerCase().includes(q)).sort((a, b) => b.updated - a.updated);
      parts.push(el("div", "ws-sec", `Results · ${hits.length}`));
      hits.slice(0, 60).forEach(s => parts.push(sessionRow(s, { flat: true })));
      if (!hits.length) parts.push(el("p", "ws-empty", "No session matches."));
      box.replaceChildren(...parts); return;
    }
    const pinned = allSessions().filter(s => s.pinned).sort((a, b) => b.updated - a.updated);
    if (pinned.length) {
      const sec = el("div", "ws-sec", "Pinned");
      const unread = pinned.filter(s => s.unread).length;
      if (unread) sec.append(el("span", "ws-badge", String(unread)));
      parts.push(sec); pinned.forEach(s => parts.push(sessionRow(s, { flat: true })));
    }
    parts.push(el("div", "ws-sec", "Projects"));
    const withSessions = state.projects.filter(p => p.sessions.length);
    if (!withSessions.length) parts.push(el("p", "ws-empty", "No sessions yet. Start one with New session."));
    for (const p of withSessions) {
      const row = el("div", "ws-row proj" + (state.collapsed.has(p.path) ? " collapsed" : "")); row.title = p.path;
      const head = el("button", "ws-link"); head.type = "button"; head.setAttribute("aria-expanded", String(!state.collapsed.has(p.path)));
      head.append(icon("folder"), el("span", "ws-t", p.name), el("span", "ws-caret", "▾"));
      head.addEventListener("click", () => {
        state.collapsed.has(p.path) ? state.collapsed.delete(p.path) : state.collapsed.add(p.path);
        store.set("collapsed", [...state.collapsed]); renderRail();
      });
      const add = el("button", "ws-add"); add.type = "button"; add.setAttribute("aria-label", `New session in ${p.name}`); add.title = `New session in ${p.name}`; add.append(icon("plus"));
      add.addEventListener("click", () => { chooseFolder(p.path); location.hash = "new"; root.classList.remove("rail-open"); });
      row.append(head, add);
      parts.push(row);
      if (state.collapsed.has(p.path)) continue;
      const list = p.sessions.filter(s => !s.pinned);
      const open = state.expanded.has(p.path);
      list.slice(0, open ? 50 : 4).forEach(s => parts.push(sessionRow(s)));
      if (list.length > 4) {
        const more = el("button", "ws-row sess", open ? "Show fewer" : `Show all ${list.length}`); more.type = "button";
        more.style.color = "var(--ink-faint)";
        more.addEventListener("click", () => { open ? state.expanded.delete(p.path) : state.expanded.add(p.path); renderRail(); });
        parts.push(more);
      }
    }
    box.replaceChildren(...parts);
  }
  function renderHealth() {
    const running = allSessions().filter(s => s.status === "running").length;
    const h = $("ws-health"); h.replaceChildren(el("i", "ws-dot " + (running ? "running" : "done")),
      document.createTextNode(running ? `${running} working · ${Math.max(0, state.maxRuns - running)} free` : "Ready"));
  }

  /* The session menu: open beside, rename in place, pin, mark unread, delete. */
  let openMenu = null;
  function closeMenu() { if (openMenu) { openMenu.btn.setAttribute("aria-expanded", "false"); openMenu.menu.remove(); openMenu = null; } }
  function menu(btn, items) {
    closeMenu();
    const m = el("div", "ws-menu"); m.setAttribute("role", "menu");
    for (const it of items) {
      if (it === "-") { m.append(el("hr")); continue; }
      const b = el("button", it.danger ? "danger" : "", it.label); b.type = "button"; b.setAttribute("role", "menuitem");
      b.addEventListener("click", (ev) => { ev.stopPropagation(); closeMenu(); it.run(); });
      m.append(b);
    }
    document.body.append(m);
    const r = btn.getBoundingClientRect();
    m.style.position = "fixed";
    m.style.left = Math.min(window.innerWidth - 230, Math.max(8, r.right - 210)) + "px";
    m.style.top = Math.min(window.innerHeight - m.offsetHeight - 8, r.bottom + 4) + "px";
    btn.setAttribute("aria-expanded", "true");
    openMenu = { btn, menu: m };
    m.querySelector("button")?.focus();
  }
  async function patch(s, body) {
    try { await api(`/api/workspace/sessions/${s.id}`, "PATCH", body); await refresh(); }
    catch (err) { toast(err.message); }
  }
  function sessionMenu(btn, s, titleNode) {
    const inView = state.views.some(v => v.data && v.data.id === s.id);
    menu(btn, [
      ...(!inView && state.views.length ? [{ label: "Open beside this one", run: () => openSplit(s.id) }] : []),
      { label: "Rename", run: () => rename(s, titleNode) },
      { label: s.pinned ? "Unpin" : "Pin", run: () => patch(s, { pinned: !s.pinned }) },
      { label: s.unread ? "Mark as read" : "Mark as unread", run: () => patch(s, { unread: !s.unread }) },
      "-",
      { label: "Delete session", danger: true, run: async () => {
        if (!confirm(`Delete "${s.title}"? Its folder and files stay as they are; only the conversation is removed.`)) return;
        try {
          await api(`/api/workspace/sessions/${s.id}`, "DELETE");
          const ids = currentIds().filter(id => id !== s.id);
          location.hash = ids.length ? ids.join(",") : "new";
          await refresh();
        } catch (err) { toast(err.message); }
      } },
    ]);
  }
  function rename(s, titleNode) {
    const input = el("input"); input.value = s.title; input.maxLength = 80; input.setAttribute("aria-label", "Session name");
    input.style.cssText = "flex:1;min-width:0;height:24px;border:1px solid var(--line-strong);border-radius:6px;padding:0 6px;font:inherit;color:var(--ink)";
    titleNode.replaceWith(input); input.focus(); input.select();
    let done = false;
    const finish = (save) => { if (done) return; done = true; if (save && input.value.trim() && input.value.trim() !== s.title) patch(s, { title: input.value.trim() }); else renderRail(); };
    input.addEventListener("click", ev => { ev.preventDefault(); ev.stopPropagation(); });
    input.addEventListener("keydown", ev => { ev.stopPropagation(); if (ev.key === "Enter") { ev.preventDefault(); finish(true); } if (ev.key === "Escape") finish(false); });
    input.addEventListener("blur", () => finish(true));
  }

  /* The list refreshes every few seconds (the server caches it), and says when a session finishes out of sight. */
  let refreshTimer = 0;
  async function refresh() {
    clearTimeout(refreshTimer);
    try {
      const data = await api("/api/workspace/projects");
      state.projects = data.projects; state.roots = data.roots; state.maxRuns = data.max_runs || 2;
      noticeFinished();
      const sig = JSON.stringify(data.projects);
      const busy = document.activeElement && document.activeElement.closest && document.activeElement.closest("#ws-lists");
      if (!busy && !openMenu && (sig !== state.railSig || Date.now() - state.railAt > 30000)) { state.railSig = sig; state.railAt = Date.now(); renderRail(); }
      renderHealth();
      const startSig = JSON.stringify(data.projects.map(p => [p.path, p.sessions.length, p.sessions[0] && p.sessions[0].status]));
      if (!currentIds().length && startSig !== state.startSig) { state.startSig = startSig; renderStart(); }
    } catch (err) {
      $("ws-health").textContent = `Offline: ${short(err.message, 40)}`;
    }
    refreshTimer = setTimeout(refresh, document.hidden ? 15000 : 4000);
  }
  function noticeFinished() {
    const sessions = allSessions();
    let unread = 0;
    for (const s of sessions) {
      const before = state.statuses.get(s.id);
      if (!state.firstPoll && before === "running" && s.status !== "running") finished(s);
      state.statuses.set(s.id, s.status);
      if (s.unread) unread += 1;
    }
    state.firstPoll = false;
    state.unread = unread;
    document.title = (unread ? `(${unread}) ` : "") + "Workspace · Stellar";
  }
  const WORDS = { done: "finished", failed: "stopped with an error", cancelled: "was stopped", timed_out: "ran out of time", interrupted: "was interrupted" };
  function finished(s) {
    const visible = !document.hidden && state.views.some(v => v.data && v.data.id === s.id);
    if (visible) return;
    const text = `${s.title} ${WORDS[s.status] || s.status}.`;
    if (!document.hidden) toast(text, "Open", () => { location.hash = s.id; });
    if ("Notification" in window && Notification.permission === "granted" && document.hidden) {
      try {
        const n = new Notification(`Stellar ${WORDS[s.status] || s.status}`, { body: `${s.project} · ${s.title}`, tag: `ws-${s.id}`, icon: "/static/favicon.svg" });
        n.onclick = () => { window.focus(); location.hash = s.id; n.close(); };
      } catch (e) { /* notifications are a bonus */ }
    }
  }

  /* ============================================================ the start screen */
  function chooseFolder(path) { state.newFolder = path; store.set("folder", path); renderStart(); }
  function renderStart() {
    const picker = $("ws-picker"); if (!picker) return;
    const projects = state.projects.slice().sort((a, b) => b.updated - a.updated).slice(0, 6);
    const made = state.newFolder && state.projects.find(p => p.path === state.newFolder || base(p.path) === state.newFolder);
    if (made && made.path !== state.newFolder) { state.newFolder = made.path; store.set("folder", made.path); }   // a new name now exists
    if (!state.newFolder && projects.length) state.newFolder = projects[0].path;
    const opts = projects.map(p => {
      const b = el("button", "ws-opt"); b.type = "button"; b.setAttribute("role", "option");
      b.setAttribute("aria-selected", String(p.path === state.newFolder));
      b.append(icon("folder"), el("span", "", p.name), el("em", "", p.sessions.length ? `${p.sessions.length} session${p.sessions.length > 1 ? "s" : ""}` : "new"), el("span", "tick", "✓"));
      b.addEventListener("click", () => chooseFolder(p.path));
      return b;
    });
    const sep = el("div", "sep");
    const nf = el("button", "ws-opt muted"); nf.type = "button"; nf.append(icon("plus"), el("span", "", "New folder…"));
    nf.addEventListener("click", () => { $("ws-newfolder").hidden = false; $("ws-newfolder-name").focus(); });
    const items = [...opts, sep, nf];
    const unfinished = allSessions().filter(s => ["failed", "timed_out", "interrupted", "running"].includes(s.status)).sort((a, b) => b.updated - a.updated)[0];
    if (unfinished) {
      const c = el("button", "ws-opt muted"); c.type = "button";
      c.append(icon(unfinished.status === "running" ? "play" : "refresh"),
        el("span", "", unfinished.status === "running" ? "Back to the session at work" : "Continue unfinished work"), el("em", "", short(unfinished.title, 28)));
      c.addEventListener("click", () => { location.hash = unfinished.id; });
      items.push(c);
    }
    if (state.newFolder && !state.projects.some(p => p.path === state.newFolder)) {
      const b = el("button", "ws-opt"); b.type = "button"; b.setAttribute("role", "option"); b.setAttribute("aria-selected", "true");
      b.append(icon("folder"), el("span", "", base(state.newFolder)), el("em", "", "new folder"), el("span", "tick", "✓"));
      items.unshift(b);
    }
    picker.replaceChildren(...items);
    if (startComposer) startComposer.chip.textContent = state.newFolder ? base(state.newFolder) : "Choose a folder";
  }
  let startComposer = null;
  function buildStartComposer() {
    const form = document.getElementById("ws-session-tpl").content.querySelector(".ws-composer").cloneNode(true);
    const input = form.querySelector("textarea"), send = form.querySelector(".ws-send");
    form.querySelector(".ws-stop").remove(); form.querySelector(".ws-queue").remove();
    input.placeholder = "Describe what to build or change. Stellar works in the folder by itself and checks the result.";
    input.rows = 2;
    send.textContent = "Start";
    const chip = form.querySelector(".ws-folder-chip span");
    const err = el("div", "ws-error"); err.hidden = true; err.setAttribute("role", "alert"); err.style.width = "100%";
    const grow = () => { input.style.height = "auto"; input.style.height = Math.min(220, input.scrollHeight) + "px"; };
    input.addEventListener("input", grow);
    input.addEventListener("keydown", ev => { if (ev.key === "Enter" && !ev.shiftKey && !ev.isComposing) { ev.preventDefault(); form.requestSubmit(); } });
    form.addEventListener("submit", async (ev) => {
      ev.preventDefault();
      const text = input.value.trim();
      if (!text) { input.focus(); return; }
      if (!state.newFolder) { err.textContent = "Choose a folder first, or make a new one."; err.hidden = false; return; }
      send.disabled = true; err.hidden = true; send.textContent = "Starting…";
      if ("Notification" in window && Notification.permission === "default") Notification.requestPermission().catch(() => {});
      try {
        const s = await api("/api/workspace/sessions", "POST", { folder: state.newFolder, message: text, model: form.querySelector("select").value,
          browser: form.querySelector(".ws-opt-browser").checked, brand: form.querySelector(".ws-opt-brand").checked });
        input.value = ""; grow();
        location.hash = s.id;
        refresh();
      } catch (e) { err.textContent = e.message; err.hidden = false; }
      finally { send.disabled = false; send.textContent = "Start"; }
    });
    $("ws-start").querySelector(".ws-hint").before(err, form);
    startComposer = { form, input, chip };
  }
  $("ws-newfolder").addEventListener("submit", (ev) => {
    ev.preventDefault();
    const name = $("ws-newfolder-name").value.trim();
    if (!/^[A-Za-z0-9 ._-]{1,60}$/.test(name) || name.startsWith(".")) { toast("Use letters, numbers, spaces, dots, dashes or underscores."); return; }
    $("ws-newfolder").hidden = true; $("ws-newfolder-name").value = "";
    chooseFolder(name.replace(/\s+/g, "-").toLowerCase());
    startComposer && startComposer.input.focus();
  });

  /* ============================================================ sessions in view: one, or two side by side */
  function currentIds() { return (location.hash || "").slice(1).split(",").filter(id => SID.test(id)).slice(0, 2); }
  function openSplit(id) {
    const ids = currentIds().filter(x => x !== id);
    location.hash = [...ids.slice(0, 1), id].join(",");
  }
  function makeView() {
    const v = new window.WSSession({
      onFocus: (view) => setFocus(view),
      onLoad: (view) => { renderRail(); if (view === state.focus) { paintTop(); refreshSide(true); } },
      onChange: () => refresh(),
      onTurnEnd: () => refresh(),
      onOpenPanel: (tab) => openSide(tab),
      onClose: (view) => { location.hash = currentIds().filter(id => !view.data || id !== view.data.id).join(",") || "new"; },
    });
    return v;
  }
  function route() {
    closeMenu();
    const ids = currentIds();
    $("ws-start").hidden = ids.length > 0;
    $("ws-views").hidden = !ids.length;
    const keep = [];
    for (const id of ids) {
      let v = state.views.find(x => x.wanted === id);
      if (!v) { v = makeView(); v.wanted = id; v.open(id); }
      keep.push(v);
    }
    state.views.filter(v => !keep.includes(v)).forEach(v => v.destroy());
    state.views = keep;
    $("ws-views").replaceChildren(...keep.map(v => v.root));
    $("ws-views").classList.toggle("split", keep.length > 1);
    if (!keep.includes(state.focus)) state.focus = keep[0] || null;
    keep.forEach(v => v.root.classList.toggle("focus", v === state.focus));
    if (!ids.length) { renderStart(); if (startComposer && !narrow()) setTimeout(() => startComposer.input.focus(), 0); }
    paintTop(); renderRail(); refreshSide(true);
  }
  function setFocus(view) {
    if (state.focus === view) return;
    state.focus = view;
    state.views.forEach(v => v.root.classList.toggle("focus", v === view));
    paintTop(); refreshSide(true);
  }
  function paintTop() {
    const d = state.focus && state.focus.data;
    $("ws-project").textContent = d ? d.project : "Workspace";
    $("ws-session-title").textContent = d ? d.title : "New session";
    $("ws-share").disabled = !d;
  }

  /* ============================================================ the side: details, or the dock */
  const side = $("ws-side");
  function openSide(which) { state.side = which; if (!POPOUT) store.set("side", which); paintSide(); }
  function closeSide() { state.side = null; if (!POPOUT && !narrow()) store.set("side", null); paintSide(); }
  function paintSide() {
    root.classList.toggle("side-closed", !state.side);
    side.dataset.show = state.side === "details" ? "details" : "dock";
    document.querySelectorAll(".ws-switches .ws-sw").forEach(b => b.classList.toggle("on", b.dataset.side === state.side));
    if (state.side && state.side !== "details") {
      document.querySelectorAll("#ws-tabs .ws-tab").forEach(t => t.setAttribute("aria-selected", String(t.dataset.tab === state.side)));
    }
    refreshSide(true);
  }
  document.querySelectorAll(".ws-switches .ws-sw").forEach(b => b.addEventListener("click", () => state.side === b.dataset.side ? closeSide() : openSide(b.dataset.side)));
  $("ws-side-close").addEventListener("click", closeSide);
  $("ws-popout").addEventListener("click", () => {
    const d = state.focus && state.focus.data; if (!d || !state.side) return;
    window.open(`/workspace?popout=${state.side}#${d.id}`, `ws-${state.side}-${d.id}`, "popup,width=780,height=880");
  });
  /* Tabs keep the order you drag them into. */
  function paintTabs() {
    const tabs = $("ws-tabs"), tools = tabs.querySelector(".ws-tab-tools");
    state.order.forEach(name => tabs.insertBefore(tabs.querySelector(`[data-tab="${name}"]`), tools));
  }
  let dragTab = null;
  document.querySelectorAll("#ws-tabs .ws-tab").forEach(t => {
    t.addEventListener("click", () => openSide(t.dataset.tab));
    t.addEventListener("dragstart", (ev) => { dragTab = t.dataset.tab; ev.dataTransfer.effectAllowed = "move"; });
    t.addEventListener("dragover", (ev) => { if (dragTab && dragTab !== t.dataset.tab) { ev.preventDefault(); t.classList.add("drop-before"); } });
    t.addEventListener("dragleave", () => t.classList.remove("drop-before"));
    t.addEventListener("drop", (ev) => {
      ev.preventDefault(); t.classList.remove("drop-before");
      if (!dragTab || dragTab === t.dataset.tab) return;
      const order = state.order.filter(x => x !== dragTab); order.splice(order.indexOf(t.dataset.tab), 0, dragTab);
      state.order = order; store.set("tabs", order); paintTabs(); dragTab = null;
    });
    t.addEventListener("dragend", () => { dragTab = null; });
  });
  /* The side can be dragged wider or narrower. */
  (function resizer() {
    const handle = $("ws-side-resize");
    const apply = (w) => root.style.setProperty("--side-w", `${w}px`);
    const saved = store.get("sideW", 0); if (saved) apply(saved);
    handle.addEventListener("pointerdown", (ev) => {
      ev.preventDefault(); handle.setPointerCapture(ev.pointerId); handle.classList.add("drag");
      const move = (e) => { const w = Math.round(Math.min(window.innerWidth * 0.62, Math.max(300, window.innerWidth - e.clientX))); apply(w); store.set("sideW", w); };
      const up = () => { handle.classList.remove("drag"); handle.removeEventListener("pointermove", move); handle.removeEventListener("pointerup", up); };
      handle.addEventListener("pointermove", move); handle.addEventListener("pointerup", up);
    });
  })();

  /* What the side shows follows the focused session. Each pane cleans up its timers when it is replaced. */
  let pane = null, paneKey = "", detailsTimer = 0;
  function refreshSide(force) {
    clearTimeout(detailsTimer);
    const d = state.focus && state.focus.data;
    if (!state.side) { disposePane(); return; }
    if (state.side === "details") { disposePane(); renderDetails(); return; }
    const key = `${state.side}:${d ? d.id : ""}`;
    if (!force && key === paneKey) return;
    if (key === paneKey && pane && pane.refresh) { pane.refresh(); return; }
    disposePane();
    paneKey = key;
    pane = d ? PANES[state.side](d) : { node: empty("Open a session", "Its browser, files, changes and terminal show here.") };
    $("ws-pane").replaceChildren(pane.node);
  }
  function disposePane() { if (pane && pane.dispose) pane.dispose(); pane = null; paneKey = ""; }
  function empty(title, text, action, run) {
    const box = el("div", "ws-pane-empty"); box.append(el("b", "", title), el("span", "", text));
    if (action) { const b = el("button", "ws-pill", action); b.type = "button"; b.style.justifySelf = "center"; b.addEventListener("click", run); box.append(b); }
    return box;
  }
  const running = () => !!(state.focus && state.focus.liveTurn);
  async function previewUrl(d) {
    const link = await api(`/api/workspace/sessions/${d.id}/preview-link`);
    return link.entry ? location.origin + link.url : null;
  }

  /* ------------------------------------------------------------ details */
  async function renderDetails() {
    const box = $("ws-details"), view = state.focus, d = view && view.data;
    if (!d) { box.replaceChildren(empty("No session open", "Choose a session on the left, or start a new one.")); return; }
    let info;
    try { info = await api(`/api/workspace/sessions/${d.id}/details`); }
    catch (err) { box.replaceChildren(empty("Details unavailable", err.message)); return; }
    if (state.side !== "details" || state.focus !== view) return;
    const row = (label, value) => { const r = el("div", "ws-drow"); r.append(el("span", "", label), el("span", "v", value)); return r; };
    const parts = [row("Where it runs", info.where), row("Turns", String(info.turns)), row("Tokens used", kfmt(info.tokens)),
      row("Tools", info.tools.length ? info.tools.join(", ") : "None yet")];
    parts.push(el("div", "ws-dhead", "Outputs"));
    if (!info.outputs.length) parts.push(el("p", "ws-empty", "No files changed yet."));
    info.outputs.slice(0, 14).forEach(f => {
      const b = el("button", "ws-file"); b.type = "button"; b.title = f;
      b.append(icon(/\.html?$/i.test(f) ? "globe" : /\.(png|jpe?g|webp|svg|gif)$/i.test(f) ? "image" : "file"), el("span", "", f));
      b.addEventListener("click", () => { filesStart = f; openSide("files"); });
      parts.push(b);
    });
    if (info.outputs.length > 14) parts.push(el("p", "ws-empty", `and ${info.outputs.length - 14} more`));
    parts.push(el("div", "ws-dhead", "Changes"));
    const ch = el("div", "ws-changes"); const stat = diffstat(info.changes);
    ch.append(icon("layers"), el("span", "", info.changes ? `+${stat.plus} −${stat.minus}` : "None"));
    const see = el("button", "ws-pill", "See"); see.type = "button"; see.addEventListener("click", () => openSide("changes"));
    ch.append(see);
    if (info.can_undo) {
      const undo = el("button", "ws-pill", "Undo last turn"); undo.type = "button";
      undo.addEventListener("click", () => { if (confirm("Put the folder back exactly as it was before the last turn? Files that turn created are removed.")) view.undo(); });
      ch.append(undo);
    }
    parts.push(ch);
    if (info.servers.length) {
      parts.push(el("div", "ws-dhead", "Servers"));
      info.servers.forEach(s => {
        const r = el("div", "ws-server"); r.title = s.command;
        r.append(el("span", "ws-dot " + (s.live ? "done" : "cancelled")), el("span", "", s.live ? "Running" : "Stopped"), el("span", "port", `:${s.port}`));
        parts.push(r);
      });
    }
    if (info.checks.length) {
      parts.push(el("div", "ws-dhead", "Checks"));
      info.checks.forEach(c => parts.push(el("div", "ws-check" + (c.ok ? "" : " bad"), short(c.text, 200))));
    }
    box.replaceChildren(...parts);
    if (running()) detailsTimer = setTimeout(() => { if (state.side === "details") renderDetails(); }, 8000);
  }

  /* ------------------------------------------------------------ the dock's panes */
  let filesStart = "";
  const PANES = {
    browser(d) {
      return window.WSBrowser(d, { preview: () => previewUrl(d) });
    },
    preview(d) {
      const node = el("div", "ws-browser"), bar = el("div", "ws-urlbar"), url = el("span", "ws-url", "Loading…");
      const reload = el("button", "ws-sw"); reload.type = "button"; reload.title = "Reload"; reload.append(icon("refresh"));
      const phone = el("button", "ws-sw"); phone.type = "button"; phone.title = "Phone width"; phone.append(icon("phone"));
      const out = el("button", "ws-sw"); out.type = "button"; out.title = "Open in a new tab"; out.append(icon("external"));
      const real = el("button", "ws-sw"); real.type = "button"; real.title = "Open in Stellar's browser"; real.append(icon("globe"));
      bar.append(url, reload, phone, real, out);
      const screen = el("div", "ws-screen"); node.append(bar, screen);
      let src = "";
      const load = async () => {
        try {
          const link = await api(`/api/workspace/sessions/${d.id}/preview-link`);
          if (!link.entry) { url.textContent = "No page yet"; screen.replaceChildren(empty("Nothing to preview yet", "When Stellar writes an index.html, it shows here.")); return; }
          src = link.url; url.textContent = link.entry;
          const frame = el("iframe", "ws-frame"); frame.title = "Preview of the page Stellar built";
          frame.setAttribute("sandbox", "allow-scripts allow-forms allow-popups"); frame.src = src;
          if (phone.classList.contains("on")) { frame.style.width = "390px"; frame.style.boxShadow = "var(--lift-2)"; }
          screen.replaceChildren(frame);
        } catch (err) { url.textContent = ""; screen.replaceChildren(empty("Preview unavailable", err.message)); }
      };
      reload.addEventListener("click", load);
      phone.addEventListener("click", () => { phone.classList.toggle("on"); load(); });
      out.addEventListener("click", () => { if (src) window.open(src, "_blank", "noopener"); });
      real.addEventListener("click", () => { if (src) { openSide("browser"); if (pane && pane.open) pane.open(location.origin + src); } });
      load();
      return { node, refresh: load };
    },
    files(d) {
      const node = el("div", "ws-files"), tree = el("div", "ws-tree"), viewer = el("div", "ws-viewer");
      const head = el("div", "ws-viewer-head"), body = el("div", "ws-pane-empty");
      body.append(el("b", "", "Choose a file"), el("span", "", "Files in the project folder, as they are now."));
      viewer.append(head, body); node.append(tree, viewer);
      let token = null;
      async function list(path) {
        try {
          const data = await api(`/api/workspace/sessions/${d.id}/files?path=${encodeURIComponent(path)}`);
          const crumb = el("div", "ws-crumb");
          const segs = path ? path.split("/") : [];
          const home = el("button", "", d.project); home.type = "button"; home.addEventListener("click", () => list("")); crumb.append(home);
          segs.forEach((s, i) => { crumb.append(document.createTextNode("/")); const b = el("button", "", s); b.type = "button"; b.addEventListener("click", () => list(segs.slice(0, i + 1).join("/"))); crumb.append(b); });
          const rows = data.entries.map(e => {
            const b = el("button", "ws-file"); b.type = "button"; b.dataset.path = e.path;
            b.append(icon(e.dir ? "folder" : "file"), el("span", "", e.name), el("em", "", e.dir ? "" : size(e.size)));
            b.addEventListener("click", () => e.dir ? list(e.path) : show(e.path, b));
            return b;
          });
          tree.replaceChildren(crumb, ...(rows.length ? rows : [el("p", "ws-empty", "Empty folder.")]));
        } catch (err) { tree.replaceChildren(el("p", "ws-empty", err.message)); }
      }
      const size = (n) => n == null ? "" : n < 1024 ? `${n} B` : n < 1048576 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1)} MB`;
      async function show(path, btn) {
        tree.querySelectorAll(".ws-file.on").forEach(b => b.classList.remove("on")); if (btn) btn.classList.add("on");
        head.replaceChildren(icon("file"), el("span", "", path));
        try {
          const f = await api(`/api/workspace/sessions/${d.id}/file?path=${encodeURIComponent(path)}`);
          if (f.binary) {
            if (/\.(png|jpe?g|gif|webp|svg|ico)$/i.test(path)) {
              if (!token) token = await api(`/api/workspace/sessions/${d.id}/preview-link`);
              const prefix = token.url.slice(0, token.url.length - token.entry.length);
              const img = el("img"); img.alt = path; img.src = prefix + path.split("/").map(encodeURIComponent).join("/"); img.style.cssText = "max-width:100%;margin:auto;display:block;padding:12px";
              const wrap = el("div"); wrap.style.overflow = "auto"; wrap.append(img); viewer.replaceChildren(head, wrap);
            } else viewer.replaceChildren(head, empty("Binary file", size(f.size)));
            return;
          }
          const pre = el("pre", "ws-code");
          const lines = f.text.split("\n");
          lines.slice(0, 6000).forEach(l => pre.append(el("span", "", l || " ")));
          if (f.truncated || lines.length > 6000) pre.append(el("span", "", "… the rest of the file is not shown"));
          viewer.replaceChildren(head, pre);
        } catch (err) { viewer.replaceChildren(head, empty("Could not open the file", err.message)); }
      }
      const start = filesStart; filesStart = "";
      const dir = start.includes("/") ? start.slice(0, start.lastIndexOf("/")) : "";
      list(dir).then(() => { if (start) show(start, tree.querySelector(`[data-path="${CSS.escape(start)}"]`)); });
      return { node };
    },
    changes(d) {
      const node = el("div", "ws-changes-pane"), tools = el("div", "ws-diff-tools"), body = el("div", "ws-diff");
      const pick = el("select"); pick.setAttribute("aria-label", "Which turn's changes");
      pick.append(new Option("All turns of this session", ""));
      (state.focus.data.turns || []).forEach((t, i) => pick.append(new Option(`Turn ${i + 1}: ${short(t.task, 50)}`, t.id)));
      tools.append(el("span", "", "Changes in"), pick); node.append(tools, body);
      async function load() {
        body.replaceChildren(el("p", "ws-empty", "Reading the changes…"));
        try {
          const data = await api(`/api/workspace/sessions/${d.id}/diff${pick.value ? "?run=" + pick.value : ""}`);
          body.replaceChildren(...renderDiff(data.diff));
        } catch (err) { body.replaceChildren(empty("Changes unavailable", err.message)); }
      }
      pick.addEventListener("change", load); load();
      return { node, refresh: load };
    },
    terminal(d) {
      const node = el("div", "ws-term"); node.setAttribute("aria-live", "polite");
      let timer = 0, alive = true;
      async function load() {
        try {
          const data = await api(`/api/workspace/sessions/${d.id}/terminal`);
          if (!alive) return;
          const stick = node.scrollHeight - node.scrollTop - node.clientHeight < 60;
          node.replaceChildren(...(data.commands.length ? data.commands.map(c => {
            const box = el("div", "cmd");
            box.append(el("div", "p", c.command));
            if (c.about) box.append(el("div", "about", `# ${c.about}`));
            if (c.background) box.append(el("div", "bg", "started in the background"));
            if (c.output) box.append(el("pre", "out" + (c.ok === false ? " bad" : ""), c.output));
            else if (c.ok === null) box.append(el("div", "about", "running…"));
            return box;
          }) : [el("div", "about", "No commands yet. Every command Stellar runs shows here with its output.")]));
          if (stick) node.scrollTop = node.scrollHeight;
        } catch (err) { node.replaceChildren(el("div", "bad", err.message)); }
        if (alive && running()) timer = setTimeout(load, 3000);
      }
      load();
      return { node, refresh: load, dispose() { alive = false; clearTimeout(timer); } };
    },
    aside(d) {
      const node = el("div", "ws-aside"), log = el("div", "ws-aside-log"), form = el("form"), input = el("input"), go = el("button", "ws-pill dark", "Ask");
      input.placeholder = "Ask about this session. It won't interrupt the work"; input.setAttribute("aria-label", "Side question");
      go.type = "submit"; form.append(input, go); node.append(log, form);
      const key = `ws.aside.${d.id}`;
      let items = []; try { items = JSON.parse(sessionStorage.getItem(key) || "[]"); } catch (e) { items = []; }
      const paint = () => {
        log.replaceChildren(el("div", "intro", "A side chat: questions about this session, answered from what it did. Nothing here goes back into the session."),
          ...items.flatMap(it => [el("div", "q", it.q), el("div", "a", it.a)]));
        log.scrollTop = log.scrollHeight;
      };
      paint();
      form.addEventListener("submit", async (ev) => {
        ev.preventDefault();
        const q = input.value.trim(); if (!q) return;
        input.value = ""; go.disabled = true;
        items.push({ q, a: "Thinking…" }); paint();
        try { const res = await api(`/api/workspace/sessions/${d.id}/aside`, "POST", { question: q }); items[items.length - 1].a = res.answer || "(no answer)"; }
        catch (err) { items[items.length - 1].a = err.message; }
        go.disabled = false;
        items = items.slice(-30);
        try { sessionStorage.setItem(key, JSON.stringify(items)); } catch (e) { /* full */ }
        paint(); input.focus();
      });
      setTimeout(() => input.focus(), 0);
      return { node };
    },
  };
  function renderDiff(text) {
    if (!text || !text.trim()) return [empty("No changes", "This turn left the folder as it was.")];
    const out = [];
    let file = null, plus = 0, minus = 0, head = null;
    const closeFile = () => { if (head) { const em = head.querySelector("em"); em.replaceChildren(el("span", "p", `+${plus}`), document.createTextNode(" "), el("span", "m", `−${minus}`)); } };
    for (const line of text.split("\n")) {
      if (line.startsWith("diff --git")) {
        closeFile(); plus = 0; minus = 0;
        file = (line.match(/ b\/(.*)$/) || [])[1] || line;
        head = el("div", "file"); head.append(icon("file"), el("span", "", file), el("em")); out.push(head); continue;
      }
      if (/^(index |--- |\+\+\+ |new file mode|deleted file mode|similarity|rename )/.test(line)) continue;
      if (line.startsWith("@@")) { out.push(el("span", "h", line)); continue; }
      if (line.startsWith("+")) { plus += 1; out.push(el("span", "a", line)); continue; }
      if (line.startsWith("-")) { minus += 1; out.push(el("span", "d", line)); continue; }
      if (line.startsWith("Binary files")) { out.push(el("span", "h", "Binary file changed")); continue; }
      out.push(el("span", "", line));
    }
    closeFile();
    return out;
  }

  /* ============================================================ top bar: share, menu; keys */
  $("ws-share").addEventListener("click", (ev) => {
    ev.stopPropagation();
    const d = state.focus && state.focus.data; if (!d) return;
    const m = $("ws-share-menu"); m.hidden = !m.hidden;
    if (!m.hidden) m.querySelector("button").focus();
  });
  $("ws-share-menu").addEventListener("click", async (ev) => {
    const b = ev.target.closest("button[data-share]"); if (!b) return;
    $("ws-share-menu").hidden = true;
    const d = state.focus && state.focus.data; if (!d) return;
    const url = `/api/workspace/sessions/${d.id}/report.md`;
    try {
      if (b.dataset.share === "download") { const a = el("a"); a.href = url; a.download = `stellar-session-${d.id}.md`; document.body.append(a); a.click(); a.remove(); return; }
      if (b.dataset.share === "link") { await navigator.clipboard.writeText(location.origin + "/workspace#" + d.id); toast("Link copied. It opens on this computer only."); return; }
      const res = await fetch(url, { credentials: "same-origin" });
      if (!res.ok) throw new Error(`The server answered ${res.status}.`);
      await navigator.clipboard.writeText(await res.text()); toast("The report is copied as Markdown.");
    } catch (err) { toast(err.message || "Could not copy."); }
  });
  $("ws-burger").addEventListener("click", (ev) => { ev.stopPropagation(); root.classList.toggle("rail-open"); });
  document.querySelector('.ws-nav a[href="#projects"]').addEventListener("click", (ev) => {
    ev.preventDefault();
    if (matchMedia("(max-width: 1040px)").matches) { root.classList.toggle("rail-open"); return; }
    $("ws-lists").scrollTo({ top: 0, behavior: "smooth" });
  });
  document.querySelector('.ws-nav a[href="#new"]').addEventListener("click", () => root.classList.remove("rail-open"));
  function toggleSearch(show) {
    const box = $("ws-search"); box.hidden = show === undefined ? !box.hidden : !show;
    if (box.hidden) { state.filter = ""; $("ws-search-input").value = ""; renderRail(); }
    else { if (matchMedia("(max-width: 1040px)").matches) root.classList.add("rail-open"); $("ws-search-input").focus(); }
  }
  $("ws-search-open").addEventListener("click", () => toggleSearch());
  $("ws-search-input").addEventListener("input", (ev) => { state.filter = ev.target.value; renderRail(); });
  document.addEventListener("click", (ev) => {
    if (openMenu && !openMenu.menu.contains(ev.target)) closeMenu();
    if (!$("ws-share-menu").hidden && !ev.target.closest(".ws-share")) $("ws-share-menu").hidden = true;
    if (root.classList.contains("rail-open") && !ev.target.closest(".ws-rail") && !ev.target.closest("#ws-burger")) root.classList.remove("rail-open");
  });
  document.addEventListener("keydown", (ev) => {
    const mod = ev.ctrlKey || ev.metaKey;
    if (mod && ev.key.toLowerCase() === "k") { ev.preventDefault(); toggleSearch(true); }
    else if (mod && ev.key === ";") { ev.preventDefault(); state.side === "aside" ? closeSide() : openSide("aside"); }
    else if (ev.altKey && ev.key.toLowerCase() === "n") { ev.preventDefault(); location.hash = "new"; }
    else if (ev.key === "Escape") {
      if (openMenu) { const b = openMenu.btn; closeMenu(); b.focus(); }
      else if (!$("ws-share-menu").hidden) $("ws-share-menu").hidden = true;
      else if (root.classList.contains("rail-open")) root.classList.remove("rail-open");
      else if (!$("ws-search").hidden) toggleSearch(false);
    }
  });
  window.addEventListener("hashchange", route);
  document.addEventListener("visibilitychange", () => { if (!document.hidden) refresh(); });
  matchMedia("(max-width: 1240px)").addEventListener("change", (e) => { if (e.matches && !POPOUT) { state.side = null; paintSide(); } });

  /* ============================================================ start */
  if (POPOUT) { root.classList.add("popout"); }
  paintTabs();
  buildStartComposer();
  if (!location.hash) history.replaceState(null, "", "#new");
  paintSide();
  route();
  refresh();
})();
