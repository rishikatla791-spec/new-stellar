/* Vormir's shell (2026-12-18). Loads after main.js and look.js and only adds
   behaviour around their elements; every id they use stays where it was.

   - The sidebar is hidden, as in the reference; the title bar's first button (or
     Ctrl+\) shows it, and the choice is remembered.
   - One workspace: chats, in folders (static/vormir-folders.js) and Recents.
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

  /* --- layout motion ----------------------------------------------------------
     The grid animates only while the sidebar or a panel opens or closes. While
     the window is resized it follows at once: an animated grid trailed behind
     the edge being dragged, and the browser panel's native view trailed it. */
  const LAYOUT_MS = 420;
  let animTimer = 0;
  window.vxAnimateLayout = () => {
    if (reduced()) return;
    app.classList.add("vx-anim");
    clearTimeout(animTimer);
    animTimer = setTimeout(() => app.classList.remove("vx-anim"), LAYOUT_MS);
  };
  let resizeTimer = 0;
  addEventListener("resize", () => {
    document.documentElement.classList.add("vx-resizing");
    app.classList.remove("vx-anim");
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => document.documentElement.classList.remove("vx-resizing"), 160);
  });

  /* --- the sidebar -------------------------------------------------------- */
  const toggle = $("#vx-side-toggle");
  const floating = window.matchMedia("(max-width: 1099px) and (min-width: 768px)");
  function setSide(open, { remember = true, animate = true } = {}) {
    if (animate && open !== sideOpen()) window.vxAnimateLayout();
    app.classList.toggle("is-collapsed", !open);
    if (toggle) {
      toggle.setAttribute("aria-expanded", String(open));
      toggle.setAttribute("aria-label", open ? "Hide the sidebar" : "Show the sidebar");
    }
    // A floating sidebar (narrow window) is not remembered as open.
    if (remember && !floating.matches) store.set("vx-side", open ? "open" : "closed");
  }
  function sideOpen() { return !app.classList.contains("is-collapsed"); }
  // A floating sidebar closes on a click outside it, or once a chat is opened from it.
  document.addEventListener("pointerdown", (e) => {
    if (!floating.matches || !sideOpen()) return;
    if (e.target.closest("#sidebar, #vx-side-toggle, .menu, dialog")) return;
    setSide(false, { remember: false });
  });
  document.addEventListener("stellar:chat", () => { if (floating.matches && sideOpen()) setSide(false, { remember: false }); });
  floating.addEventListener("change", () => { if (floating.matches && sideOpen()) setSide(false, { remember: false }); });
  if (toggle) toggle.addEventListener("click", () => setSide(!sideOpen()));
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key === "\\") {
      e.preventDefault();
      setSide(!sideOpen());
    }
  });

  /* --- one workspace: chats (the projects workspace was removed 2026-12-18) -- */
  app.dataset.mode = "chat";
  if (store.get("stellar-mode") === "projects") store.set("stellar-mode", "chat");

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

  /* --- back and forward through the chats you opened ------------------------- */
  const backBtn = $("#vx-back");
  const fwdBtn = $("#vx-forward");
  const trail = { list: [], at: -1, moving: false };
  const MAX_TRAIL = 100;
  function syncNav() {
    if (backBtn) backBtn.disabled = trail.at <= 0;
    if (fwdBtn) fwdBtn.disabled = trail.at >= trail.list.length - 1;
  }
  document.addEventListener("stellar:chat", (e) => {
    const id = e.detail && e.detail.id;
    if (id == null || trail.moving || trail.list[trail.at] === id) return;
    trail.list = trail.list.slice(0, trail.at + 1).concat(id).slice(-MAX_TRAIL);
    trail.at = trail.list.length - 1;
    syncNav();
  });
  function go(step) {
    const chats = window.vormirChats;
    if (!chats) return;
    let at = trail.at + step;
    // Skip chats deleted since.
    while (at >= 0 && at < trail.list.length && !chats.all().some((c) => c.id === trail.list[at])) at += step;
    if (at < 0 || at >= trail.list.length) return;
    trail.at = at;
    trail.moving = true;
    Promise.resolve(chats.select(trail.list[at])).finally(() => { trail.moving = false; syncNav(); });
  }
  if (backBtn) backBtn.addEventListener("click", () => go(-1));
  if (fwdBtn) fwdBtn.addEventListener("click", () => go(1));
  document.addEventListener("keydown", (e) => {
    if (e.altKey && !e.ctrlKey && (e.key === "ArrowLeft" || e.key === "ArrowRight")) { e.preventDefault(); go(e.key === "ArrowLeft" ? -1 : 1); }
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "n") {
      e.preventDefault();
      const n = $("#new-chat");
      if (n) n.click();
    }
  });

  /* --- start -------------------------------------------------------------- */
  setSide(store.get("vx-side") === "open" && !floating.matches, { remember: false, animate: false });
  syncTitle();
})();
