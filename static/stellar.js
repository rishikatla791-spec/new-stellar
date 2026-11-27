/* Stellar's shell in Rishi's brand identity (2026-11-28). Loads after main.js,
   look.js and the identity scripts, and only adds behaviour around their
   elements (every id they use stays where it was):

   - The workspace switch in the top bar: Chat (talk to Stellar) or Projects
     (what it builds and hosts). The rail shows the matching side; remembered.
   - The top bar's title follows main.js's #top-title (the open chat's name).
   - A dark pill slides under the lit item of each rail menu.
   - Home starts a new chat; Scheduled opens Settings at the scheduled tasks.
   - On Home the composer sits on the stage's slot (look.js draws the slot);
     the form never moves in the DOM, only its position, so main.js is untouched. */
(function () {
  "use strict";

  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const store = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); } catch (e) { /* private mode: not remembered */ } },
  };

  const app = $(".app");
  const main = $("#main");
  const composer = $("#composer");
  const messages = $("#messages");
  if (!app || !main || !composer || !messages) return;

  /* --- sliding pills ----------------------------------------------------- */
  function seatNavPill(nav) {
    const pill = $(".nav-pill", nav);
    if (!pill) return;
    const lit = $(".side-link.is-on, .side-link[aria-expanded='true']", nav);
    pill.style.opacity = lit ? "1" : "0";
    if (lit) pill.style.setProperty("--pill-y", `${lit.offsetTop}px`);
  }
  $$(".rail-mode .side-nav").forEach((nav) => {
    new MutationObserver(() => seatNavPill(nav))
      .observe(nav, { subtree: true, attributes: true, attributeFilter: ["class", "aria-expanded"] });
    seatNavPill(nav);
  });

  const modesPill = $(".modes-pill");
  function seatModesPill() {
    const on = $(".modes button.is-on");
    if (on && modesPill) modesPill.style.setProperty("--mx", `${on.offsetLeft - 4}px`);
  }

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
    seatModesPill();
    closeOpenPanel();
    if (remember) store.set("stellar-mode", mode);
    // Projects opens on the list of the user's apps (look.js renders the real ones).
    if (mode === "projects") {
      const projects = $("#nav-deploy");
      if (projects && projects.getAttribute("aria-expanded") !== "true") projects.click();
    }
    $$(".rail-mode .side-nav").forEach(seatNavPill);
  }

  $$(".modes button").forEach((b) => b.addEventListener("click", (e) => {
    e.stopPropagation();                  // look.js closes panels on outside clicks
    setMode(b.dataset.mode);
  }));

  /* --- the top bar's title ----------------------------------------------- */
  const deskTitle = $("#desk-title");
  const topTitle = $("#top-title");
  function syncTitle() {
    if (!deskTitle) return;
    const home = !!$("#empty-state");
    const name = topTitle ? topTitle.textContent.trim() : "";
    deskTitle.textContent = home ? "Home" : (name && name !== "Stellar" ? name : "Chat");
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
    setTimeout(() => { const tasks = $("#set-tasks"); if (tasks) tasks.scrollIntoView({ block: "center", behavior: "smooth" }); }, 350);
  });

  /* --- Home: the composer sits on the stage's slot ------------------------ */
  let raf = 0;
  function placeComposer() {
    raf = 0;
    const slot = $("#empty-state .home-slot");
    const home = !!slot;
    main.classList.toggle("is-home", home);
    if (!home) {
      composer.style.removeProperty("--cx");
      composer.style.removeProperty("--cy");
      composer.style.removeProperty("--cw");
      return;
    }
    slot.style.height = `${composer.offsetHeight}px`;
    const s = slot.getBoundingClientRect();
    const m = main.getBoundingClientRect();
    composer.style.setProperty("--cx", `${s.left - m.left}px`);
    composer.style.setProperty("--cy", `${s.top - m.top}px`);
    composer.style.setProperty("--cw", `${s.width}px`);
  }
  const queuePlace = () => { if (!raf) raf = requestAnimationFrame(placeComposer); };

  new MutationObserver(() => { queuePlace(); syncTitle(); }).observe(messages, { childList: true });
  messages.addEventListener("scroll", queuePlace, { passive: true });
  addEventListener("resize", () => { queuePlace(); seatModesPill(); $$(".rail-mode .side-nav").forEach(seatNavPill); });
  let ro = null;
  if (window.ResizeObserver) {
    ro = new ResizeObserver(queuePlace);
    ro.observe(main);
    ro.observe(composer);
  }
  // The slot moves when anything above it settles (fonts, the rising headline): follow the Home column too.
  document.addEventListener("stellar:home", () => {
    const copy = $("#empty-state .home-copy");
    if (ro && copy) ro.observe(copy);
    queuePlace();
  });

  /* --- start -------------------------------------------------------------- */
  setMode(store.get("stellar-mode") === "projects" ? "projects" : "chat", { remember: false });
  syncTitle();
  queuePlace();
  if (document.fonts) document.fonts.ready.then(() => { seatModesPill(); $$(".rail-mode .side-nav").forEach(seatNavPill); queuePlace(); });
})();
