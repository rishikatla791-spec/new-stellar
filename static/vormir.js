/* Vormir's shell (2026-12-17). Loads after main.js and look.js and only adds
   behaviour around their elements; every id they use stays where it was.

   - The sidebar hides and shows from the title bar (remembered).
   - The workspace switch in the title bar: Chat or Projects (remembered).
   - The title bar's crumb follows main.js's #top-title (the open chat's name).
   - Scheduled opens Settings at the scheduled tasks.
   - The empty chat is only the chat bar on the void (CSS, .chat:has(#empty-state));
     when the first message goes, the bar glides from the middle down to its
     place under the conversation. */
(function () {
  "use strict";

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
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
  if (toggle) toggle.addEventListener("click", () => setSide(app.classList.contains("is-collapsed")));
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key === "\\") {
      e.preventDefault();
      setSide(app.classList.contains("is-collapsed"));
    }
  });

  /* --- workspace switch --------------------------------------------------- */
  function closeOpenPanel() {
    const open = $(".side-link[data-panel][aria-expanded='true']");
    if (open) open.click();              // look.js toggles a panel closed on a second click
  }
  function setMode(mode, { remember = true } = {}) {
    app.dataset.mode = mode;
    $$(".modes button").forEach((b) => {
      const on = b.dataset.mode === mode;
      b.classList.toggle("is-on", on);
      b.setAttribute("aria-selected", String(on));
    });
    closeOpenPanel();
    if (remember) store.set("stellar-mode", mode);
    if (mode === "projects") {
      if (app.classList.contains("is-collapsed")) setSide(true);
      const projects = $("#nav-deploy");
      if (projects && projects.getAttribute("aria-expanded") !== "true") projects.click();
    }
  }
  $$(".modes button").forEach((b) => b.addEventListener("click", (e) => {
    e.stopPropagation();                  // look.js closes panels on outside clicks
    setMode(b.dataset.mode);
  }));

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
  const navScheduled = $("#nav-scheduled");
  if (navScheduled) navScheduled.addEventListener("click", () => {
    const item = $("#menu-settings");
    if (!item) return;
    item.click();
    // Settings loads its lists after opening; bring the scheduled tasks into view once they are there.
    setTimeout(() => { const t = $("#set-tasks"); if (t) t.scrollIntoView({ block: "center", behavior: "smooth" }); }, 350);
  });

  /* --- the bar glides from the void to its place -------------------------- */
  let wasHome = !!$("#empty-state");
  let homeRect = wasHome ? composer.getBoundingClientRect() : null;
  function glide() {
    const home = !!$("#empty-state");
    if (home) { homeRect = composer.getBoundingClientRect(); wasHome = true; return; }
    if (!wasHome) return;
    wasHome = false;
    if (!homeRect || reduced()) return;
    const now = composer.getBoundingClientRect();
    const dy = homeRect.top - now.top;
    if (Math.abs(dy) < 4) return;
    composer.animate(
      [{ transform: `translateY(${dy}px)` }, { transform: "translateY(0)" }],
      { duration: 620, easing: "cubic-bezier(.16, 1, .3, 1)" },
    );
  }
  new MutationObserver(() => { glide(); syncTitle(); }).observe(messages, { childList: true });
  addEventListener("resize", () => { if ($("#empty-state")) homeRect = composer.getBoundingClientRect(); });

  /* --- start -------------------------------------------------------------- */
  setSide(store.get("vx-side") !== "closed", { remember: false });
  setMode(store.get("stellar-mode") === "projects" ? "projects" : "chat", { remember: false });
  syncTitle();
})();
