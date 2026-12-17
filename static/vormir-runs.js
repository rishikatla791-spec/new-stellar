/* The conversation, as in the desktop reference (2026-12-18). Loads after main.js.

   - A run of Helios's work is one row above its reply: an icon with a status dot,
     the request as its title, a one-line summary of the steps, "Finished 7:32 pm"
     and a chevron that opens the steps. Live from the turn's tool events, and drawn
     again from a reply's saved tools when a chat is reopened.
   - Under each message you sent, a small mark that it is saved.
   - File names in replies are green with a file icon.
   - The minimap: one tick per message at the left edge; the ones in view are
     white, and a click goes to that message. */
(function () {
  "use strict";

  const messages = document.getElementById("messages");
  const minimap = document.getElementById("vx-minimap");
  if (!messages) return;

  const SPARK = '<svg viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M8 1.2l1.05 4.1 3.75-2.05-2.05 3.75L14.8 8l-4.05 1L12.8 12.8 9.05 10.75 8 14.8l-1.05-4.05L3.2 12.8l2.05-3.8L1.2 8l4.05-1.05L3.2 3.25l3.75 2.05z"/></svg>';
  const CHEVRON = '<svg class="vx-run-chev" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const SAVED = '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4.6 12.5h7.1a2.8 2.8 0 0 0 .4-5.57A4 4 0 0 0 4.4 6.3a3.1 3.1 0 0 0 .2 6.2Z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M6.2 9.3l1.3 1.3 2.4-2.6" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const FILE = '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4 1.75h5l3 3v9.5H4z" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/><path d="M9 1.75v3h3" fill="none" stroke="currentColor" stroke-width="1.2" stroke-linejoin="round"/></svg>';

  const clock = (iso) => {
    const d = iso ? new Date(iso) : new Date();
    return (isNaN(d) ? new Date() : d).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).toLowerCase();
  };

  /* --- run cards ---------------------------------------------------------- */

  function summary(steps) {
    const titles = [...new Set(steps.map((s) => s.title))];
    const listed = titles.slice(0, 4).join(", ") + (titles.length > 4 ? ", …" : "");
    return steps.length > 1 ? `${steps.length} steps · ${listed}` : listed;
  }

  function makeCard(title) {
    const card = document.createElement("div");
    card.className = "vx-run is-running";
    card.setAttribute("role", "group");
    card.innerHTML = '<button type="button" class="vx-run-head" aria-expanded="false">'
      + `<span class="vx-run-ico">${SPARK}<i class="vx-run-dot"></i></span>`
      + '<span class="vx-run-text"><span class="vx-run-title"></span><span class="vx-run-sub"></span></span>'
      + '<span class="vx-run-state">Working</span><span class="vx-run-time"></span>'
      + `${CHEVRON}</button><ol class="vx-run-steps" hidden></ol>`;
    card.querySelector(".vx-run-title").textContent = title || "Helios's work";
    card.setAttribute("aria-label", `Work: ${title || "Helios"}`);
    const head = card.querySelector(".vx-run-head");
    head.addEventListener("click", () => {
      const list = card.querySelector(".vx-run-steps");
      list.hidden = !list.hidden;
      head.setAttribute("aria-expanded", String(!list.hidden));
    });
    return card;
  }

  // A step on a file shows the file's name (in green); the full path stays on hover.
  const PATH = /^(?:[A-Za-z]:[\\/]|\/)[^\n]*[\\/]([^\\/\n]+)$/;
  const shown = (detail) => { const m = PATH.exec(detail); return m ? m[1] : detail; };

  function paint(card, steps, finished) {
    const current = steps[steps.length - 1];
    const errored = steps.some((s) => s.error);
    card.classList.toggle("is-running", !finished);
    card.classList.toggle("is-error", finished && errored);
    card.querySelector(".vx-run-sub").textContent = finished || !current
      ? summary(steps)
      : `${current.title}${current.detail ? `: ${shown(current.detail)}` : ""}`;
    card.querySelector(".vx-run-state").textContent = finished ? "Finished" : "Working";
    card.querySelector(".vx-run-time").textContent = finished ? clock(current && current.at) : "";
    card.querySelector(".vx-run-steps").replaceChildren(...steps.map((s) => {
      const li = document.createElement("li");
      if (s.error) li.className = "is-error";
      const b = document.createElement("b");
      b.textContent = s.title;
      li.appendChild(b);
      if (s.detail) {
        const span = document.createElement("span");
        span.textContent = shown(s.detail);
        span.title = s.detail;
        if (PATH.test(s.detail)) span.className = "vx-file";
        li.appendChild(span);
      }
      return li;
    }));
  }

  function requestBefore(node) {
    for (let n = node && node.previousElementSibling; n; n = n.previousElementSibling) {
      if (n.classList.contains("msg") && n.classList.contains("user")) {
        const b = n.querySelector(".bubble");
        return b ? b.textContent.trim().replace(/\s+/g, " ") : "";
      }
    }
    return "";
  }

  // Live: one card per turn, above the reply.
  const runs = new WeakMap();
  document.addEventListener("stellar:turn-event", (e) => {
    const { turn, ev } = e.detail || {};
    if (!turn || !ev || (ev.type !== "tool_start" && ev.type !== "tool_end") || !ev.title) return;
    let run = runs.get(turn);
    if (!run) {
      const anchor = (turn.bubble && turn.bubble.isConnected && turn.bubble.closest(".msg"))
        || (turn.statusEl && turn.statusEl.isConnected ? turn.statusEl : null);
      run = { steps: [], card: makeCard(turn.sentText || requestBefore(anchor || messages.lastElementChild)) };
      messages.insertBefore(run.card, anchor && anchor.parentElement === messages ? anchor : null);
      runs.set(turn, run);
    }
    if (ev.type === "tool_start") {
      run.steps.push({ name: ev.name, title: ev.title, detail: ev.detail || "", running: true });
    } else {
      const open = [...run.steps].reverse().find((s) => s.running && s.name === ev.name);
      if (open) Object.assign(open, { running: false, at: ev.at, detail: ev.detail || open.detail });
      else run.steps.push({ name: ev.name, title: ev.title, detail: ev.detail || "", at: ev.at });
    }
    paint(run.card, run.steps, false);
  });
  document.addEventListener("stellar:turn-end", (e) => {
    const run = e.detail && runs.get(e.detail.turn);
    if (!run) return;
    run.steps.forEach((s) => { s.running = false; });
    paint(run.card, run.steps, true);
  });

  // Reopened chats: the reply's saved tools, as a finished card above it.
  document.addEventListener("stellar:message", (e) => {
    const { msg, wrap } = e.detail || {};
    if (!msg || !wrap) return;
    if (msg.message_type === "user" && /^\d+$/.test(String(msg.id)) && !wrap.querySelector(".vx-saved")) {
      const mark = document.createElement("span");
      mark.className = "vx-saved";
      mark.title = "Saved";
      mark.innerHTML = SAVED;
      wrap.appendChild(mark);
    }
    const steps = (msg.tools || []).filter((t) => !t.widget && t.title)
      .map((t) => ({ name: t.name, title: t.title, detail: t.detail || "", at: t.at, error: !!t.is_error }));
    if (msg.message_type !== "stellar" || !steps.length) return;
    const card = makeCard(requestBefore(wrap));
    paint(card, steps, true);
    wrap.parentElement.insertBefore(card, wrap);
  });

  /* --- file names, green ---------------------------------------------------- */
  const FILE_NAME = /^(?:[\w.~-]+[\\/])*[\w.-]+\.[a-z][a-z0-9]{0,5}$/i;
  const seen = new WeakSet();
  function markFiles(root) {
    for (const node of root.querySelectorAll(".bubble.md :not(pre) > code, .bubble.md a")) {
      if (seen.has(node)) continue;
      seen.add(node);
      const text = node.textContent.trim();
      if (text.length > 120 || !FILE_NAME.test(text) || /^https?:/i.test(text)) continue;
      node.classList.add("vx-file");
      node.insertAdjacentHTML("afterbegin", FILE);
      node.title = node.title || text;
    }
  }

  /* --- the minimap ------------------------------------------------------- */
  const MIN_TICKS = 4;
  const MAX_TICKS = 80;
  let items = [];
  function buildMinimap() {
    if (!minimap) return;
    const next = [...messages.querySelectorAll(":scope > .msg.user, :scope > .msg.stellar")].slice(-MAX_TICKS);
    // Streaming changes a reply's text every frame; only a changed set of messages redraws the ticks.
    if (next.length === items.length && next.every((m, i) => m === items[i])) { markSeen(); return; }
    items = next;
    if (items.length < MIN_TICKS || messages.querySelector("#empty-state")) { minimap.hidden = true; return; }
    minimap.replaceChildren(...items.map((m, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.className = m.classList.contains("user") ? "is-user" : "";
      const text = (m.querySelector(".bubble") || m).textContent.trim().replace(/\s+/g, " ").slice(0, 60);
      b.setAttribute("aria-label", `${m.classList.contains("user") ? "You" : "Vormir"}: ${text}`);
      b.title = text;
      b.addEventListener("click", () => items[i].scrollIntoView({ block: "start", behavior: "smooth" }));
      return b;
    }));
    minimap.hidden = false;
    markSeen();
  }
  function markSeen() {
    if (!minimap || minimap.hidden) return;
    const box = messages.getBoundingClientRect();
    const ticks = minimap.children;
    items.forEach((m, i) => {
      const r = m.getBoundingClientRect();
      if (ticks[i]) ticks[i].classList.toggle("is-seen", r.bottom > box.top + 8 && r.top < box.bottom - 8);
    });
  }

  let queued = false;
  new MutationObserver(() => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; markFiles(messages); buildMinimap(); });
  }).observe(messages, { childList: true, subtree: true });
  let scrolling = false;
  messages.addEventListener("scroll", () => {
    if (scrolling) return;
    scrolling = true;
    requestAnimationFrame(() => { scrolling = false; markSeen(); });
  }, { passive: true });
  addEventListener("resize", markSeen);
})();
