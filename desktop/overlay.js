/* Draws what Helios does on this display (events from desk-overlay.js, already in
   this window's CSS pixels): the ghost cursor, clicks, typing, keys, scrolls,
   drags, window reads and screenshots, plus the HUD with Stop or Resume. */
(function () {
  "use strict";

  const hud = window.vxHud;
  const $ = (id) => document.getElementById(id);
  const fx = $("fx");
  const ghost = $("ghost");
  const label = $("ghost-label");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

  let pos = { x: innerWidth / 2, y: innerHeight / 2 };
  let anim = 0;
  let hideTimer = 0;
  let state = { active: false, paused: false };

  const ease = (t) => 1 - Math.pow(1 - t, 3);
  function place(x, y) { ghost.style.transform = `translate(${x}px, ${y}px)`; }

  function add(cls, style, html) {
    const el = document.createElement("div");
    el.className = cls;
    if (style) Object.assign(el.style, style);
    if (html) el.innerHTML = html;
    fx.appendChild(el);
    const life = 2600;
    setTimeout(() => el.remove(), life);
    return el;
  }
  const px = (n) => `${Math.round(n)}px`;
  const rectStyle = (r) => ({ left: px(r[0]), top: px(r[1]), width: px(r[2]), height: px(r[3]) });

  function showGhost(text) {
    ghost.classList.add("on");
    label.textContent = text || "";
    label.classList.toggle("on", !!text);
    label.classList.toggle("flip", pos.x > innerWidth - 420);
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => { ghost.classList.remove("on"); label.classList.remove("on"); }, 4200);
  }

  // Glide the ghost there, leaving a short comet trail; resolves when it arrives.
  function glide(x, y, ms) {
    cancelAnimationFrame(anim);
    const from = { ...pos };
    const dist = Math.hypot(x - from.x, y - from.y);
    const dur = reduce ? 0 : Math.min(ms || 260 + dist * 0.18, 620);
    const t0 = performance.now();
    let lastDrop = 0;
    return new Promise((resolve) => {
      const step = (now) => {
        const t = dur ? Math.min(1, (now - t0) / dur) : 1;
        const e = ease(t);
        pos = { x: from.x + (x - from.x) * e, y: from.y + (y - from.y) * e };
        place(pos.x, pos.y);
        if (dist > 30 && now - lastDrop > 14 && t < 1) {
          lastDrop = now;
          const d = add("trail", { left: px(pos.x), top: px(pos.y) });
          setTimeout(() => d.remove(), 450);
        }
        if (t < 1) anim = requestAnimationFrame(step); else resolve();
      };
      anim = requestAnimationFrame(step);
    });
  }

  function ripple(x, y, kind) {
    const style = { left: px(x), top: px(y) };
    add("ripple" + (kind === "right" ? " right" : ""), style);
    add("ripple second" + (kind === "right" ? " right" : ""), style);
    if (kind === "double") setTimeout(() => { add("ripple", style); add("ripple second", style); }, 160);
  }

  function lock(r) {
    if (!r) return;
    add("lock", rectStyle(r), "<i></i><i></i><i></i><i></i>");
  }

  // Keep the HUD clear of where Helios is working.
  function avoid(y, x) {
    const box = $("hud").getBoundingClientRect();
    const near = y < box.bottom + 90 && Math.abs(x - innerWidth / 2) < box.width / 2 + 120;
    if (near) $("hud").classList.add("bottom");
    else if (y < innerHeight - 160) $("hud").classList.remove("bottom");
  }

  const handlers = {
    state(ev) {
      state = ev;
      const edge = $("edge");
      edge.classList.toggle("on", !!ev.active && !ev.paused);
      edge.classList.toggle("waiting", !!ev.waiting);
      edge.classList.toggle("paused", !!ev.paused);
      const h = $("hud");
      h.classList.toggle("on", !!(ev.active || ev.paused || ev.waiting) && ev.primary);
      h.classList.toggle("paused", !!ev.paused);
      h.classList.toggle("waiting", !!ev.waiting && !ev.paused);
      $("hud-title").textContent = ev.paused ? "Helios paused" : ev.waiting ? "Waiting for your OK" : "Helios is using this PC";
      $("hud-sub").textContent = ev.paused || ev.waiting || ev.acting || "Ready for the next step";
      $("hud-btn").textContent = ev.paused ? "Resume" : "Stop";
      $("hud-kbd").textContent = ev.paused ? "" : (ev.shortcut || "");
      if (!ev.active && !ev.paused) { ghost.classList.remove("on"); label.classList.remove("on"); }
    },
    async pointer(ev) {
      avoid(ev.y, ev.x);
      showGhost(ev.label);
      if (ev.rect) lock(ev.rect);
      await glide(ev.x, ev.y, ev.ms);
      if (ev.kind && ev.kind !== "move") ripple(ev.x, ev.y, ev.kind);
    },
    async drag(ev) {
      avoid(ev.y1, ev.x1);
      showGhost(ev.label);
      await glide(ev.x1, ev.y1);
      const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      svg.setAttribute("class", "drag");
      svg.setAttribute("width", innerWidth); svg.setAttribute("height", innerHeight);
      const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
      for (const [k, v] of Object.entries({ x1: ev.x1, y1: ev.y1, x2: ev.x1, y2: ev.y1 })) line.setAttribute(k, v);
      svg.appendChild(line); fx.appendChild(svg);
      setTimeout(() => svg.remove(), 2000);
      ripple(ev.x1, ev.y1, "left");
      const t0 = performance.now(), dur = 420;
      const grow = (now) => {
        const t = Math.min(1, (now - t0) / dur), e = ease(t);
        line.setAttribute("x2", ev.x1 + (ev.x2 - ev.x1) * e); line.setAttribute("y2", ev.y1 + (ev.y2 - ev.y1) * e);
        if (t < 1) requestAnimationFrame(grow);
      };
      requestAnimationFrame(grow);
      await glide(ev.x2, ev.y2, dur);
      ripple(ev.x2, ev.y2, "left");
    },
    type(ev) {
      const at = ev.rect ? { x: ev.rect[0], y: ev.rect[1] + ev.rect[3] + 8 } : { x: pos.x + 20, y: pos.y + 30 };
      if (ev.rect) lock(ev.rect);
      const b = add("bubble", { left: px(Math.min(at.x, innerWidth - 440)), top: px(Math.min(at.y, innerHeight - 80)) });
      const text = String(ev.text || "").slice(0, 160);
      const span = document.createElement("span");
      const caret = document.createElement("i");
      caret.className = "caret";
      b.append(span, caret);
      const per = reduce ? 0 : Math.max(8, Math.min(40, 700 / Math.max(1, text.length)));
      let i = 0;
      const tick = () => { span.textContent = text.slice(0, ++i); if (i < text.length) setTimeout(tick, per); };
      if (per) tick(); else span.textContent = text;
    },
    key(ev) {
      const k = add("keys", { left: px(Math.min(pos.x + 22, innerWidth - 300)), top: px(Math.min(pos.y + 30, innerHeight - 60)) });
      if (!ghost.classList.contains("on")) Object.assign(k.style, { left: "50%", top: "auto", bottom: "120px", transform: "translateX(-50%)" });
      for (const part of String(ev.keys || "").split("+").map((s) => s.trim()).filter(Boolean)) {
        const kbd = document.createElement("kbd");
        kbd.textContent = part.length === 1 ? part.toUpperCase() : part[0].toUpperCase() + part.slice(1);
        k.appendChild(kbd);
      }
    },
    scroll(ev) {
      const x = ev.x ?? pos.x, y = ev.y ?? pos.y;
      if (ev.x !== undefined) { showGhost(ev.label); glide(x, y); }
      add("scroll" + (ev.direction === "up" ? " up" : ""), { left: px(x), top: px(y) });
    },
    scan(ev) {
      if (ev.rect) add("scan", rectStyle(ev.rect));
      (ev.boxes || []).slice(0, 160).forEach((r, i) => {
        const el = add("found", rectStyle(r));
        el.style.animationDelay = `${reduce ? 0 : 180 + i * 6}ms`;
      });
    },
    flash(ev) { if (ev.rect) add("flash", rectStyle(ev.rect)); },
    window(ev) {
      if (!ev.rect) return;
      const el = add("win", rectStyle(ev.rect));
      if (ev.label) { const b = document.createElement("b"); b.textContent = ev.label; el.appendChild(b); }
    },
  };

  hud.onEvent((ev) => { const f = ev && handlers[ev.type]; if (f) f(ev); });

  // The HUD takes clicks; everywhere else they go to the apps underneath.
  let interactive = false;
  addEventListener("mousemove", (e) => {
    const r = $("hud").getBoundingClientRect();
    const over = $("hud").classList.contains("on") && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom;
    if (over !== interactive) { interactive = over; hud.setInteractive(over); }
  });
  $("hud-btn").addEventListener("click", () => { if (state.paused) hud.resume(); else hud.stop(); });
})();
