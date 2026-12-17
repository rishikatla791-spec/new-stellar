/* Vormir's page inside its desktop app (desktop/, Electron). Does nothing in a
   browser: everything here waits for window.vormirDesktop, which only the app's
   preload (desktop/preload.js) provides.

   - The title bar is the window's: it drags it, and draws minimise, maximise and close.
   - "Up to date" says whether this checkout has its branch's latest code (a click checks again).
   - Connectors: Browser opens a real browser beside the chat, the one Helios browses
     with; Desktops lets Helios see and use this computer, off until switched on.
   - The microphone under the bar starts Windows' voice typing in the message box. */
(function () {
  "use strict";

  const desk = window.vormirDesktop;
  if (!desk) return;

  const $ = (s, r = document) => r.querySelector(s);
  const html = document.documentElement;
  const app = $(".app");
  html.classList.add("vx-desktop");

  /* --- the window -------------------------------------------------------- */
  const winctl = $("#vx-winctl");
  if (winctl) {
    winctl.hidden = false;
    winctl.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-win]");
      if (!b) return;
      if (b.dataset.win === "min") desk.window.minimize();
      if (b.dataset.win === "max") desk.window.toggleMaximize();
      if (b.dataset.win === "close") desk.window.close();
    });
    const showState = (s) => {
      html.classList.toggle("vx-maximized", !!(s && s.maximized));
      const max = $('[data-win="max"]', winctl);
      if (max) max.setAttribute("aria-label", s && s.maximized ? "Restore" : "Maximise");
    };
    desk.window.state().then(showState).catch(() => {});
    desk.window.onState(showState);
  }
  // A double click on the empty title bar maximises, as on any Windows title bar (the drag region
  // handles it natively; nothing to add).

  /* --- up to date -------------------------------------------------------- */
  const status = $("#vx-status");
  const statusText = $("#vx-status-text");
  const LABELS = { current: "Up to date", behind: "Update available", unknown: "Can't check" };
  async function checkUpdates() {
    if (!status) return;
    status.classList.add("is-checking");
    try {
      const r = await desk.update.check();
      statusText.textContent = LABELS[r.state] || LABELS.unknown;
      status.classList.toggle("is-behind", r.state === "behind");
      status.title = r.state === "behind"
        ? `Newer code is on ${r.branch}. Pull it, then restart Vormir.`
        : r.state === "current" ? "This is the latest Vormir. Click to check again." : "Couldn't reach the repository. Click to try again.";
    } catch (e) {
      statusText.textContent = LABELS.unknown;
    } finally {
      status.classList.remove("is-checking");
    }
  }
  if (status) {
    status.hidden = false;
    status.addEventListener("click", checkUpdates);
    checkUpdates();
    setInterval(checkUpdates, 30 * 60 * 1000);
  }

  /* --- connectors -------------------------------------------------------- */
  const connectors = $("#vx-connectors");
  if (connectors) connectors.hidden = false;
  const deskBtn = $('.vx-conn[data-conn="desktop"]');
  const browserBtn = $('.vx-conn[data-conn="browser"]');

  function showDesktop(on) {
    if (!deskBtn) return;
    deskBtn.setAttribute("aria-pressed", String(on));
    deskBtn.title = on ? "Desktops is on: Helios can see and use this computer. Click to switch it off."
      : "Desktops is off. Click to let Helios see and use this computer.";
  }
  function ask(title, body, yes) {
    const dlg = $("#confirm-dialog");
    if (!dlg || typeof dlg.showModal !== "function") return Promise.resolve(false);
    dlg.querySelector(".dialog-title").textContent = title;
    dlg.querySelector(".dialog-body").textContent = body;
    const ok = dlg.querySelector('button[value="ok"]');
    ok.textContent = yes;
    ok.className = "btn-primary";
    return new Promise((resolve) => {
      dlg.addEventListener("close", () => {
        ok.className = "btn-danger";
        resolve(dlg.returnValue === "ok");
      }, { once: true });
      dlg.showModal();
    });
  }
  // Asked every time it is switched on: it hands Helios this computer's mouse and keyboard.
  const confirmDesktop = () => ask("Let Helios use this computer?",
    "While Desktops is on, Helios can take screenshots of your screen and click and type on it when you ask it to. "
    + "Switch it off at any time from the title bar; it stops at once.", "Switch on");

  // Once: Helios (agy) finds the connectors through a "vormir" server in its own MCP settings.
  let bridgeReady = false;
  async function ensureBridge() {
    if (bridgeReady) return true;
    const state = await desk.connectors.bridge().catch(() => ({ agy: false }));
    if (!state.agy) return false;                      // no Helios here: the panel still works by hand
    if (state.registered) { bridgeReady = true; return true; }
    const yes = await ask("Connect the connectors to Helios?",
      "Helios finds Browser and Desktops through a server named \"vormir\" in its own settings. Vormir adds it once; "
      + "it offers tools only while this app is open. Remove it any time with: agy mcp remove vormir", "Connect");
    if (!yes) return false;
    try {
      bridgeReady = (await desk.connectors.register()).registered;
      if (bridgeReady && window.toast) window.toast("Connected. Helios can use Browser from your next message.", { kind: "info", timeout: 5000 });
    } catch (err) {
      if (window.toast) window.toast(err.message, { kind: "error" });
    }
    return bridgeReady;
  }
  if (deskBtn) {
    deskBtn.addEventListener("click", async () => {
      const on = deskBtn.getAttribute("aria-pressed") === "true";
      if (!on && !(await ensureBridge())) return;
      if (!on && !(await confirmDesktop())) return;
      const state = await desk.connectors.setDesktop(!on);
      showDesktop(!!state.desktop);
    });
    desk.connectors.state().then((s) => showDesktop(!!s.desktop)).catch(() => {});
    let acting = 0;
    desk.connectors.onDesktopActivity(() => {
      deskBtn.classList.add("is-acting");
      clearTimeout(acting);
      acting = setTimeout(() => deskBtn.classList.remove("is-acting"), 1500);
    });
  }

  /* --- the Browser panel ------------------------------------------------- */
  const panel = $("#vx-browser");
  const view = $("#vx-br-view");
  const url = $("#vx-br-url");
  const form = $("#vx-br-form");
  let open = false;
  let frame = 0;

  // The real browser is a native view over this box; it follows the box's place and size.
  function place() {
    if (!open) return;
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(() => {
      const r = view.getBoundingClientRect();
      // A dialog or menu over the panel would sit under the native view: hide the view while one is open.
      const covered = !!document.querySelector("dialog[open]");
      if (covered || r.width < 40 || r.height < 40) { desk.browser.hide(); return; }
      desk.browser.show({ x: r.left, y: r.top, width: r.width, height: r.height });
    });
  }
  function setOpen(next) {
    if (!panel || open === next) return;
    open = next;
    panel.hidden = !next;
    app.classList.toggle("vx-browser-open", next);
    if (browserBtn) browserBtn.setAttribute("aria-pressed", String(next));
    if (next) {
      // The grid's column change animates; place the view once it has settled, and on each frame meanwhile.
      const t0 = performance.now();
      const follow = () => { place(); if (performance.now() - t0 < 420) requestAnimationFrame(follow); };
      follow();
      desk.browser.state().then(showBrowser).catch(() => {});
    } else {
      desk.browser.hide();
    }
  }
  function showBrowser(s) {
    if (!s || !panel) return;
    if (document.activeElement !== url) url.value = s.url || "";
    panel.classList.toggle("is-loading", !!s.loading);
    $('[data-br="back"]', panel).disabled = !s.canBack;
    $('[data-br="forward"]', panel).disabled = !s.canForward;
    const empty = $(".vx-br-empty", panel);
    if (empty) empty.hidden = !!s.url;
  }
  if (panel && view && browserBtn) {
    browserBtn.addEventListener("click", () => { setOpen(!open); if (open) ensureBridge(); });
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const target = url.value.trim();
      if (!target) return;
      desk.browser.navigate(target).catch((err) => { if (window.toast) window.toast(err.message, { kind: "error" }); });
      url.blur();
    });
    panel.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-br]");
      if (!b) return;
      if (b.dataset.br === "close") setOpen(false);
      else desk.browser.history(b.dataset.br);
    });
    desk.browser.onState(showBrowser);
    desk.browser.onOpenRequest(() => setOpen(true));
    new ResizeObserver(place).observe(view);
    addEventListener("resize", place);
    // Dialogs opening and closing (settings, confirmations) hide and bring back the view.
    new MutationObserver(place).observe(document.body, { subtree: true, attributes: true, attributeFilter: ["open"] });
  }

  /* --- dictation --------------------------------------------------------- */
  const dictate = $("#vx-dictate");
  const input = $("#input");
  if (dictate && input) {
    dictate.hidden = false;
    dictate.addEventListener("click", async () => {
      input.focus();
      try { await desk.dictate(); } catch (e) {
        if (window.toast) window.toast("Couldn't start Windows voice typing. Press Win+H in the message box.", { kind: "error" });
      }
    });
  }

  /* --- the server ---------------------------------------------------------- */
  desk.onServerExit(() => {
    const notice = $("#runtime-notice");
    if (notice) { notice.textContent = "Vormir's server stopped. Restart the app."; notice.hidden = false; }
  });
})();
