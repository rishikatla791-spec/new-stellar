/* Stellar shows its work like Claude does (Rishi, 2026-11-28): a live checklist of
   the steps it is working through, and how long the reply has taken and what it has
   cost ("1m 36s · 1.5K tokens"). Loaded after main.js, which announces every turn
   event ("stellar:turn-event") and the end of a turn ("stellar:turn-end").

   - The steps come from the work_steps tool (app.py): each call's tool_end event
     carries the whole checklist, which is redrawn in place.
   - Time counts from the turn's first event; tokens come from "usage" events.
   - While the reply runs, the time and tokens also sit beside the spinner's words.
   - When the turn ends, the card folds into "Worked for 1m 36s · 4 of 4 steps",
     which opens again on click. Live only: a reloaded chat does not redraw it. */
(function () {
  "use strict";

  const turns = new WeakMap();
  const messages = document.getElementById("messages");
  if (!messages) return;

  const CHECK = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" '
    + 'fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const CHEVRON = '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path d="M6 9l6 6 6-6" fill="none" '
    + 'stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function elapsed(ms) {
    const s = Math.max(0, Math.round(ms / 1000));
    return s < 60 ? `${s}s` : `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
  }
  function tokens(n) {
    if (!n) return "";
    if (n < 1000) return `${n} tokens`;
    if (n < 1e6) return `${(n / 1000).toFixed(n < 10000 ? 1 : 0).replace(/\.0$/, "")}K tokens`;
    return `${(n / 1e6).toFixed(1).replace(/\.0$/, "")}M tokens`;
  }
  function meta(st) {
    return [elapsed(performance.now() - st.t0), tokens(st.tokens)].filter(Boolean).join(" · ");
  }

  function state(turn) {
    let st = turns.get(turn);
    if (!st) {
      st = { t0: performance.now(), tokens: 0, steps: [], card: null, timer: 0, done: false };
      turns.set(turn, st);
      st.timer = setInterval(() => tick(turn, st), 1000);
    }
    return st;
  }

  /* The time and tokens beside the spinner's words, and on the card. */
  function tick(turn, st) {
    const line = meta(st);
    const status = turn.statusEl;
    if (status && status.isConnected) {
      let m = status.querySelector(".status-meta");
      if (!m) { m = document.createElement("span"); m.className = "status-meta"; status.appendChild(m); }
      m.textContent = line;
    }
    if (st.card) st.card.querySelector(".work-meta").textContent = line;
  }

  function renderSteps(st) {
    const list = st.card.querySelector(".work-steps");
    list.replaceChildren(...st.steps.map((s, i) => {
      const li = document.createElement("li");
      li.className = `is-${s.state}`;
      const ico = document.createElement("span");
      ico.className = "work-ico";
      if (s.state === "done") ico.innerHTML = CHECK;
      if (s.state === "blocked") ico.textContent = "!";
      const text = document.createElement("span");
      text.className = "work-text";
      text.textContent = s.text;
      li.append(ico, text);
      if (s.note) {
        const note = document.createElement("small");
        note.className = "work-note";
        note.textContent = s.note;
        li.appendChild(note);
      }
      li.setAttribute("aria-label", `Step ${i + 1}, ${s.state.replace("_", " ")}: ${s.text}`);
      return li;
    }));
    const done = st.steps.filter((s) => s.state === "done").length;
    st.card.querySelector(".work-title").textContent = st.done
      ? `Worked through ${done} of ${st.steps.length} steps` : `${done} of ${st.steps.length} steps`;
  }

  function ensureCard(turn, st) {
    if (st.card) return st.card;
    const card = document.createElement("div");
    card.className = "work-card is-open";
    card.setAttribute("role", "group");
    card.setAttribute("aria-label", "Stellar's steps");
    card.innerHTML = '<button type="button" class="work-head" aria-expanded="true">'
      + '<span class="work-dot" aria-hidden="true"></span><span class="work-title"></span>'
      + `<span class="work-meta"></span><span class="work-chev">${CHEVRON}</span></button>`
      + '<div class="work-body"><ol class="work-steps"></ol></div>';
    card.querySelector(".work-head").addEventListener("click", () => {
      const open = card.classList.toggle("is-open");
      card.querySelector(".work-head").setAttribute("aria-expanded", String(open));
    });
    // Above the spinner line while the reply runs.
    const status = turn.statusEl && turn.statusEl.isConnected ? turn.statusEl : null;
    messages.insertBefore(card, status);
    st.card = card;
    return card;
  }

  document.addEventListener("stellar:turn-event", (e) => {
    const { turn, ev } = e.detail || {};
    if (!turn || !ev) return;
    const st = state(turn);
    if (ev.type === "usage" && ev.tokens) st.tokens = ev.tokens;
    if (ev.type === "tool_end" && Array.isArray(ev.steps) && ev.steps.length) {
      st.steps = ev.steps;
      ensureCard(turn, st);
      renderSteps(st);
    }
    tick(turn, st);
  });

  document.addEventListener("stellar:turn-end", (e) => {
    const { turn } = e.detail || {};
    const st = turn && turns.get(turn);
    if (!st) return;
    clearInterval(st.timer);
    st.done = true;
    if (!st.card) return;
    renderSteps(st);
    st.card.querySelector(".work-meta").textContent = tokens(st.tokens);   // the time moves into the title
    st.card.querySelector(".work-title").textContent =
      `Worked for ${elapsed(performance.now() - st.t0)} · ${st.card.querySelector(".work-title").textContent.replace(/^Worked through /, "")}`;
    st.card.classList.add("is-finished");
    st.card.classList.remove("is-open");
    st.card.querySelector(".work-head").setAttribute("aria-expanded", "false");
  });
})();
