/* The Desktops panel (desktop app only): Helios using this PC, with the user watching
   and in charge. The title bar's Desktops button opens it.

   - The switch turns Desktops on (after asking) and off. Stop (or the shortcut, from
     anywhere) switches it off at once; moving the mouse pauses it until Resume.
   - The stage shows this PC's screen live while Desktops is on, with a mark where
     each step happened; while off it explains what Desktops does.
   - Activity is every step Helios took, newest first: done, denied, blocked, failed.
   - Apps & safety: per app, full / view only / hidden, and whether to ask before
     risky steps or every step. The rules are kept and enforced by the app
     (desktop/desk-connector.js), not here. */
(function () {
  "use strict";

  const desk = window.vormirDesktop;
  if (!desk || !desk.desktop) return;
  const $ = (s, r = document) => r.querySelector(s);
  const app = $(".app");
  const panel = $("#vx-desk");
  const btn = $('.vx-conn[data-conn="desktop"]');
  if (!panel || !btn) return;

  const sw = $("#vx-dk-switch"), statusEl = $("#vx-dk-status"), video = $("#vx-dk-video"), marks = $("#vx-dk-marks");
  const caption = $("#vx-dk-caption"), controls = $("#vx-dk-controls"), stopBtn = $("#vx-dk-stop"), resumeBtn = $("#vx-dk-resume");
  const logList = $("#vx-dk-log"), appList = $("#vx-dk-applist"), tabs = $(".vx-dk-tabs", panel), liveLabel = $("#vx-dk-live-label");
  const displaysEl = $("#vx-dk-displays");
  const toast = (msg, kind) => { if (window.toast) window.toast(msg, { kind: kind || "info", timeout: 5000 }); };

  let state = { enabled: false };
  let open = false;
  let tab = "activity";
  let stream = null, starting = false, displays = [], watching = null;

  /* --- opening the panel ----------------------------------------------------- */
  function setOpen(next) {
    if (open === next) return;
    open = next;
    panel.hidden = !next;
    if (window.vxAnimateLayout) window.vxAnimateLayout();
    app.classList.toggle("vx-desk-open", next);
    btn.classList.toggle("is-open", next);
    btn.setAttribute("aria-expanded", String(next));
    if (next) {
      document.dispatchEvent(new CustomEvent("vx:panel", { detail: "desktops" }));
      refreshLog();
      if (tab === "apps") loadApps();
    }
    syncLive();
  }
  document.addEventListener("vx:panel", (e) => { if (e.detail !== "desktops") setOpen(false); });
  btn.setAttribute("aria-controls", "vx-desk");
  btn.addEventListener("click", () => setOpen(!open));
  $("#vx-dk-close").addEventListener("click", () => setOpen(false));
  addEventListener("keydown", (e) => { if (e.key === "Escape" && open && !document.querySelector("dialog[open]")) setOpen(false); });

  /* --- on and off -------------------------------------------------------------- */
  async function switchOn() {
    const helpers = window.vxDesk;
    if (helpers) {
      if (!(await helpers.ensureBridge())) return;
      // In "Never ask" the user chose not to be asked: no confirmation either.
      if (state.mode !== "never" && !(await helpers.confirmDesktop(state.shortcut))) return;
    }
    try { render(await desk.desktop.set(true)); } catch (err) { toast(err.message, "error"); }
  }
  async function switchOff() {
    try { render(await desk.desktop.set(false)); } catch (err) { toast(err.message, "error"); }
  }
  sw.addEventListener("click", () => (state.enabled ? switchOff() : switchOn()));
  $("#vx-dk-on").addEventListener("click", switchOn);
  stopBtn.addEventListener("click", () => desk.desktop.stop().then(render));
  resumeBtn.addEventListener("click", () => desk.desktop.resume().then(render));
  desk.desktop.onStopped((e) => toast(`Helios stopped: ${(e && e.why) || "Desktops is off"}.`));

  function statusText(s) {
    if (!s.enabled) return "Off \u00b7 Helios can't see or use this PC";
    if (s.paused) return `Paused \u00b7 ${s.paused}`;
    if (s.waiting) return `Waiting for your OK \u00b7 ${s.waiting}`;
    if (s.acting) return s.acting;
    return s.mode === "every" ? "On \u00b7 asks before every step" : s.mode === "never" ? "On \u00b7 works without asking" : "On \u00b7 ready when you ask";
  }

  function render(s) {
    if (!s) return;
    state = s;
    const acting = !!(s.enabled && (s.acting || s.active) && !s.paused && !s.waiting);
    panel.classList.toggle("is-on", !!s.enabled);
    panel.classList.toggle("is-acting", acting);
    panel.classList.toggle("is-waiting", !!s.waiting);
    panel.classList.toggle("is-paused", !!s.paused);
    sw.setAttribute("aria-checked", String(!!s.enabled));
    statusEl.textContent = statusText(s);
    controls.hidden = !s.enabled;
    stopBtn.hidden = !!s.paused;
    resumeBtn.hidden = !s.paused;
    $("#vx-dk-kbd").textContent = s.shortcut || "";
    const key = $(".vx-dk-key", panel);
    if (key && s.shortcut) key.textContent = s.shortcut;
    const live = s.waiting || s.acting;
    caption.textContent = live || "";
    caption.classList.toggle("is-on", !!live && !!stream);
    btn.setAttribute("aria-pressed", String(!!s.enabled));
    btn.classList.toggle("is-acting", acting);
    btn.classList.toggle("is-paused", !!s.paused);
    btn.classList.toggle("is-waiting", !!s.waiting);
    btn.title = s.enabled ? `Desktops is on. ${statusText(s)}.` : "Desktops: let Helios see and use this PC";
    syncModeButtons(s.mode);
    syncLive();
  }
  desk.desktop.onState(render);
  desk.desktop.state().then(render).catch(() => {});

  /* --- the live view ------------------------------------------------------------ */
  function syncLive() {
    const want = open && state.enabled && !document.hidden;
    if (want && !stream && !starting) startLive();
    else if (!want && stream) stopLive();
  }
  document.addEventListener("visibilitychange", syncLive);

  async function startLive() {
    starting = true;
    try {
      displays = await desk.desktop.displays();
      if (!displays.some((d) => d.id === watching)) watching = (displays.find((d) => d.primary) || displays[0] || {}).id;
      renderDisplays();
      await desk.desktop.watch(watching);
      const s = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: { ideal: 12, max: 20 } }, audio: false });
      if (!(open && state.enabled)) { s.getTracks().forEach((t) => t.stop()); return; }
      stream = s;
      video.srcObject = s;
      await video.play().catch(() => {});
      panel.classList.add("is-live");
      const d = displays.find((x) => x.id === watching);
      liveLabel.textContent = `Live \u00b7 ${d ? d.label : "this PC"}`;
    } catch (err) {
      panel.classList.remove("is-live");
    } finally {
      starting = false;
    }
  }
  function stopLive() {
    if (stream) stream.getTracks().forEach((t) => t.stop());
    stream = null;
    video.srcObject = null;
    panel.classList.remove("is-live");
    caption.classList.remove("is-on");
  }
  function renderDisplays() {
    displaysEl.textContent = "";
    if (displays.length < 2) return;
    displays.forEach((d, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = String(i + 1);
      b.title = d.label;
      b.setAttribute("aria-pressed", String(d.id === watching));
      b.addEventListener("click", () => { if (d.id === watching) return; watching = d.id; stopLive(); syncLive(); });
      displaysEl.appendChild(b);
    });
  }

  // A mark on the live view where a step happened (points are physical screen pixels).
  function mark(at) {
    if (!stream || !Array.isArray(at) || !video.videoWidth) return;
    const d = displays.find((x) => x.id === watching);
    if (!d) return;
    const [bx, by, bw, bh] = d.bounds;
    const fx = (at[0] - bx) / bw, fy = (at[1] - by) / bh;
    if (fx < 0 || fy < 0 || fx > 1 || fy > 1) return;
    const W = video.clientWidth, H = video.clientHeight;
    const k = Math.min(W / video.videoWidth, H / video.videoHeight);
    const vw = video.videoWidth * k, vh = video.videoHeight * k;
    const el = document.createElement("span");
    el.className = "vx-dk-mark";
    el.style.left = `${(W - vw) / 2 + fx * vw}px`;
    el.style.top = `${(H - vh) / 2 + fy * vh}px`;
    marks.appendChild(el);
    setTimeout(() => el.remove(), 1200);
  }

  /* --- activity ------------------------------------------------------------------- */
  const svg = (d) => `<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true">${d}</svg>`;
  const S = 'fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"';
  const ICONS = {
    click: svg(`<path d="M4 2.5v9.2l2.4-2.3 1.7 3.8 1.6-.7-1.6-3.6h3.4z" ${S}/>`),
    act: svg(`<rect x="2.5" y="4" width="11" height="8" rx="2" ${S}/><path d="M5.5 8h5" ${S}/>`),
    type: svg(`<rect x="1.8" y="4" width="12.4" height="8" rx="1.6" ${S}/><path d="M4.5 6.6h.01M7 6.6h.01M9.5 6.6h.01M12 6.6h.01M5 9.4h6" ${S}/>`),
    key: svg(`<rect x="3" y="3" width="10" height="10" rx="2.4" ${S}/><path d="M6 8h4" ${S}/>`),
    scroll: svg(`<rect x="5" y="2" width="6" height="12" rx="3" ${S}/><path d="M8 4.6v2" ${S}/>`),
    drag: svg(`<path d="M3 13 13 3M9 3h4v4" ${S}/>`),
    window: svg(`<rect x="2" y="3" width="12" height="10" rx="1.8" ${S}/><path d="M2 6h12" ${S}/>`),
    launch: svg(`<path d="M6 3H3.5v9.5H13V10M9 3h4v4M13 3 7.5 8.5" ${S}/>`),
    read: svg(`<path d="M1.8 8S4 3.8 8 3.8 14.2 8 14.2 8 12 12.2 8 12.2 1.8 8 1.8 8z" ${S}/><circle cx="8" cy="8" r="1.8" ${S}/>`),
    screenshot: svg(`<path d="M2.5 5.5V4a1.5 1.5 0 0 1 1.5-1.5h1.5M10.5 2.5H12A1.5 1.5 0 0 1 13.5 4v1.5M13.5 10.5V12a1.5 1.5 0 0 1-1.5 1.5h-1.5M5.5 13.5H4A1.5 1.5 0 0 1 2.5 12v-1.5" ${S}/><circle cx="8" cy="8" r="2" ${S}/>`),
    clipboard: svg(`<rect x="3.5" y="3" width="9" height="11" rx="1.6" ${S}/><path d="M6 3V2h4v1" ${S}/>`),
    files: svg(`<path d="M2 12V4.5A1.5 1.5 0 0 1 3.5 3h2.7l1.5 1.8h4.8A1.5 1.5 0 0 1 14 6.3V12a1.2 1.2 0 0 1-1.2 1.2H3.2A1.2 1.2 0 0 1 2 12z" ${S}/>`),
    system: svg(`<path d="M2.5 5h6M11.5 5h2M2.5 11h2M7.5 11h6" ${S}/><circle cx="10" cy="5" r="1.5" ${S}/><circle cx="6" cy="11" r="1.5" ${S}/>`),
    media: svg(`<path d="M5 3.2v9.6L12.5 8z" ${S}/>`),
    docker: svg(`<path d="M2.5 5.2 8 2.5l5.5 2.7v5.6L8 13.5l-5.5-2.7zM2.5 5.2 8 8l5.5-2.8M8 8v5.5" ${S}/>`),
    session: svg(`<path d="M8 2.5v5M4.6 4.6a5 5 0 1 0 6.8 0" ${S}/>`),
  };
  const STATUS = { denied: "You said no", blocked: "Not allowed by your rules", failed: "Didn't work", stopped: "", info: "", done: "" };
  const time = (t) => new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" });

  function entry(e, isNew) {
    const li = document.createElement("li");
    li.className = "vx-dk-entry" + (isNew ? " is-new" : "");
    li.dataset.status = e.status || "done";
    const ico = document.createElement("span");
    ico.className = "vx-dk-ico";
    ico.innerHTML = ICONS[e.kind] || ICONS.act;
    const what = document.createElement("span");
    what.className = "vx-dk-what";
    const b = document.createElement("b");
    b.textContent = e.text || "";
    const sub = document.createElement("span");
    sub.textContent = [e.app, STATUS[e.status], e.status === "failed" || e.status === "blocked" ? e.detail : ""].filter(Boolean).join(" \u00b7 ");
    what.append(b, sub);
    const when = document.createElement("time");
    when.className = "vx-dk-when";
    when.dateTime = new Date(e.t).toISOString();
    when.textContent = time(e.t);
    li.append(ico, what, when);
    return li;
  }
  async function refreshLog() {
    const list = await desk.desktop.log().catch(() => []);
    logList.textContent = "";
    for (const e of list.slice(-60).reverse()) logList.appendChild(entry(e, false));
  }
  desk.desktop.onLog((e) => {
    if (!e) return;
    logList.insertBefore(entry(e, true), logList.firstChild);
    while (logList.children.length > 60) logList.lastChild.remove();
    if (e.status === "done" && e.at) mark(e.at);
  });

  // "Try asking Helios": puts the request in the message box.
  panel.addEventListener("click", (e) => {
    const t = e.target.closest("button[data-try]");
    if (!t) return;
    const input = $("#input");
    if (!input) return;
    input.value = t.dataset.try;
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.focus();
    if (!state.enabled) toast("Switch on Desktops first, then send it.");
  });

  /* --- tabs ---------------------------------------------------------------------- */
  tabs.addEventListener("click", (e) => {
    const t = e.target.closest("button[data-tab]");
    if (!t || t.dataset.tab === tab) return;
    tab = t.dataset.tab;
    for (const b of tabs.querySelectorAll("button[data-tab]")) b.setAttribute("aria-selected", String(b === t));
    tabs.classList.toggle("is-apps", tab === "apps");
    $("#vx-dk-activity").hidden = tab !== "activity";
    $("#vx-dk-apps").hidden = tab !== "apps";
    if (tab === "apps") loadApps();
  });

  /* --- apps and safety ------------------------------------------------------------ */
  const LEVELS = [["full", "Full"], ["view", "View only"], ["hidden", "Hidden"]];
  const hue = (s) => [...s].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 360, 7);

  function syncModeButtons(mode) {
    for (const b of panel.querySelectorAll(".vx-dk-mode [data-mode]")) b.setAttribute("aria-checked", String(b.dataset.mode === (mode || "risky")));
  }
  panel.querySelector(".vx-dk-mode").addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-mode]");
    if (!b) return;
    syncModeButtons(b.dataset.mode);
    try { await desk.desktop.setMode(b.dataset.mode); } catch (err) { toast(err.message, "error"); }
  });

  function appRow(a) {
    const li = document.createElement("li");
    li.className = "vx-dk-app";
    const self = a.level === "self";
    const badge = document.createElement("span");
    badge.className = "vx-dk-badge";
    badge.textContent = (a.name || a.app || "?").trim().charAt(0).toUpperCase();
    badge.style.background = self ? "linear-gradient(160deg, #8b7cff, #4b4fd6)" : `linear-gradient(160deg, hsl(${hue(a.app)} 55% 46%), hsl(${(hue(a.app) + 30) % 360} 60% 30%))`;
    const name = document.createElement("span");
    name.className = "vx-dk-app-name";
    const b = document.createElement("b");
    b.textContent = a.name;
    const sub = document.createElement("span");
    sub.textContent = self ? "Always view only" : a.open ? `${a.windows} window${a.windows === 1 ? "" : "s"} open` : "Not open";
    name.append(b, sub);
    const seg = document.createElement("div");
    seg.className = "vx-seg";
    seg.setAttribute("role", "radiogroup");
    seg.setAttribute("aria-label", `What Helios may do in ${a.name}`);
    for (const [level, label] of LEVELS) {
      const o = document.createElement("button");
      o.type = "button";
      o.setAttribute("role", "radio");
      o.dataset.level = level;
      o.textContent = label;
      o.setAttribute("aria-checked", String(self ? level === "view" : a.level === level));
      o.disabled = self;
      o.addEventListener("click", async () => {
        if (self || a.level === level) return;
        for (const x of seg.children) x.setAttribute("aria-checked", String(x === o));
        try { await desk.desktop.setLevel(a.app, level); a.level = level; }
        catch (err) { toast(err.message, "error"); loadApps(); }
      });
      seg.appendChild(o);
    }
    li.append(badge, name, seg);
    return li;
  }
  async function loadApps() {
    let r;
    try { r = await desk.desktop.apps(); } catch (err) { toast(err.message, "error"); return; }
    syncModeButtons(r.mode);
    appList.textContent = "";
    for (const a of r.apps) appList.appendChild(appRow(a));
  }
  addEventListener("focus", () => { if (open && tab === "apps") loadApps(); });
})();
