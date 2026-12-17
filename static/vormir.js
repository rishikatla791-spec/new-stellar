/* Vormir's shell (2026-12-18). Loads after main.js and look.js and only adds
   behaviour around their elements; every id they use stays where it was.

   - The sidebar is hidden, as in the reference; the title bar's first button (or
     Ctrl+\) shows it, and the choice is remembered.
   - The workspace button in the title bar opens Projects (the projects rail and
     panel) and goes back to the chat.
   - The title bar's crumb follows main.js's #top-title (the open chat's name).
   - The button under the bar on the right is the chat's mode: Plan, Develop or Chat.
   - An empty chat is only the bar; when the first message goes, the bar glides
     down to its place under the conversation. */
(function () {
  "use strict";

  const $ = (s, r = document) => r.querySelector(s);
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode: not remembered */ } },
  };
  const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches;

  const app = $(".app");
  const composer = $("#composer");
  const messages = $("#messages");
  if (!app || !composer || !messages) return;

  /* --- the sidebar -------------------------------------------------------- */
  const toggle = $("#vx-side-toggle");
  function setSide(open, { remember = true } = {}) {
    app.classList.toggle("is-collapsed", !open);
    if (toggle) {
      toggle.setAttribute("aria-expanded", String(open));
      toggle.setAttribute("aria-label", open ? "Hide the sidebar" : "Show the sidebar");
    }
    if (remember) store.set("vx-side", open ? "open" : "closed");
  }
  const sideOpen = () => !app.classList.contains("is-collapsed");
  if (toggle) toggle.addEventListener("click", () => setSide(!sideOpen()));
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key === "\\") {
      e.preventDefault();
      setSide(!sideOpen());
    }
  });

  /* --- the workspace: chat, or projects ----------------------------------- */
  const workspace = $("#vx-workspace");
  function closeOpenPanel() {
    const open = $(".side-link[data-panel][aria-expanded='true']");
    if (open) open.click();              // look.js closes a panel on a second click
  }
  function setWorkspace(mode, { remember = true } = {}) {
    app.dataset.mode = mode;
    if (workspace) workspace.setAttribute("aria-pressed", String(mode === "projects"));
    closeOpenPanel();
    if (remember) store.set("stellar-mode", mode);
    if (mode === "projects") {
      if (!sideOpen()) setSide(true, { remember: false });
      const projects = $("#nav-deploy");
      if (projects && projects.getAttribute("aria-expanded") !== "true") projects.click();
    }
  }
  if (workspace) workspace.addEventListener("click", (e) => {
    e.stopPropagation();                  // look.js closes panels on outside clicks
    setWorkspace(app.dataset.mode === "projects" ? "chat" : "projects");
  });

  /* --- the crumb ---------------------------------------------------------- */
  const crumb = $("#desk-title");
  const topTitle = $("#top-title");
  function syncTitle() {
    if (!crumb) return;
    const name = topTitle ? topTitle.textContent.trim() : "";
    crumb.textContent = $("#empty-state") || !name || name === "Stellar" || name === "Vormir" ? "New chat" : name;
  }
  if (topTitle) new MutationObserver(syncTitle).observe(topTitle, { childList: true, characterData: true, subtree: true });

  /* --- rail actions ------------------------------------------------------- */
  const navHome = $("#nav-home");
  if (navHome) navHome.addEventListener("click", () => { const n = $("#new-chat"); if (n) n.click(); });
  const home = $(".vx-home");
  if (home) home.addEventListener("click", (e) => {
    const n = $("#new-chat");
    if (n) { e.preventDefault(); n.click(); }
  });
  const navScheduled = $("#nav-scheduled");
  if (navScheduled) navScheduled.addEventListener("click", () => {
    const item = $("#menu-settings");
    if (!item) return;
    item.click();
    setTimeout(() => { const t = $("#set-tasks"); if (t) t.scrollIntoView({ block: "center", behavior: "smooth" }); }, 350);
  });

  /* --- the mode, under the bar ------------------------------------------- */
  const modeBtn = $("#vx-mode");
  const modeMenu = $("#vx-mode-menu");
  function showMode(mode) {
    if (!modeBtn || !window.vormirMode) return;
    const m = window.vormirMode.all().find((x) => x.id === mode);
    modeBtn.dataset.mode = mode;
    modeBtn.title = m ? `${m.label} mode: ${m.hint}` : "Mode";
    modeBtn.setAttribute("aria-label", m ? `Mode: ${m.label}` : "Mode");
  }
  function closeModeMenu() {
    if (!modeMenu || modeMenu.hidden) return;
    modeMenu.hidden = true;
    modeBtn.setAttribute("aria-expanded", "false");
  }
  function openModeMenu() {
    if (!window.vormirMode) return;
    const current = window.vormirMode.get();
    modeMenu.replaceChildren(...window.vormirMode.all().map((m) => {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "menu-item";
      item.setAttribute("role", "menuitemradio");
      item.setAttribute("aria-checked", String(m.id === current));
      const b = document.createElement("b");
      b.textContent = m.label;
      const small = document.createElement("small");
      small.textContent = m.hint;
      item.append(b, small);
      item.addEventListener("click", () => { window.vormirMode.set(m.id); closeModeMenu(); modeBtn.focus(); });
      return item;
    }));
    modeMenu.hidden = false;
    modeBtn.setAttribute("aria-expanded", "true");
    const on = modeMenu.querySelector("[aria-checked='true']");
    if (on) on.focus();
  }
  if (modeBtn && modeMenu) {
    modeBtn.addEventListener("click", (e) => { e.stopPropagation(); modeMenu.hidden ? openModeMenu() : closeModeMenu(); });
    document.addEventListener("click", (e) => { if (!modeMenu.contains(e.target)) closeModeMenu(); });
    document.addEventListener("keydown", (e) => { if (e.key === "Escape") closeModeMenu(); });
    document.addEventListener("stellar:mode", (e) => showMode(e.detail.mode));
    if (window.vormirMode) showMode(window.vormirMode.get());
  }

  /* --- the bar glides from the middle to its place ------------------------ */
  let wasHome = !!$("#empty-state");
  let homeRect = wasHome ? composer.getBoundingClientRect() : null;
  function glide() {
    const isHome = !!$("#empty-state");
    if (isHome) { homeRect = composer.getBoundingClientRect(); wasHome = true; return; }
    if (!wasHome) return;
    wasHome = false;
    if (!homeRect || reduced()) return;
    const now = composer.getBoundingClientRect();
    const dy = homeRect.top - now.top;
    if (Math.abs(dy) < 4) return;
    composer.animate(
      [{ transform: `translateY(${dy}px)` }, { transform: "translateY(0)" }],
      { duration: 560, easing: "cubic-bezier(.16, 1, .3, 1)" },
    );
  }
  new MutationObserver(() => { glide(); syncTitle(); }).observe(messages, { childList: true });
  addEventListener("resize", () => { if ($("#empty-state")) homeRect = composer.getBoundingClientRect(); });

  /* --- start -------------------------------------------------------------- */
  setSide(store.get("vx-side") === "open", { remember: false });
  setWorkspace(store.get("stellar-mode") === "projects" ? "projects" : "chat", { remember: false });
  syncTitle();
})();
