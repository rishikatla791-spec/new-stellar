/* Helios's pointer over the screen: it glides to each click, with a small ring where
   it lands, and a line for a drag. Nothing else is drawn (see overlay.css). */
(function () {
  "use strict";

  const $ = (id) => document.getElementById(id);
  const fx = $("fx"), ghost = $("ghost");
  const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const HIDE_MS = 1800, FX_MS = 1200, TO_DRAG_MS = 100, DRAG_MS = 420;

  let pos = { x: innerWidth / 2, y: innerHeight / 2 };
  let frame = 0, hideTimer = 0;

  const ease = (t) => 1 - Math.pow(1 - t, 3);
  function showGhost() {
    ghost.classList.add("on");
    clearTimeout(hideTimer);
    hideTimer = setTimeout(() => ghost.classList.remove("on"), HIDE_MS);
  }
  function glide(x, y, ms, onFrame) {
    cancelAnimationFrame(frame);
    const from = { ...pos };
    const t0 = performance.now();
    return new Promise((resolve) => {
      const step = (now) => {
        const t = reduce || !ms ? 1 : Math.max(0, Math.min(1, (now - t0) / ms));
        const e = ease(t);
        pos = { x: from.x + (x - from.x) * e, y: from.y + (y - from.y) * e };
        ghost.style.transform = `translate(${pos.x}px, ${pos.y}px)`;
        if (onFrame) onFrame(pos);
        if (t < 1) frame = requestAnimationFrame(step); else resolve();
      };
      frame = requestAnimationFrame(step);
    });
  }
  function add(el) { fx.appendChild(el); setTimeout(() => el.remove(), FX_MS); }
  function ripple(x, y) {
    if (reduce) return;
    const el = document.createElement("div");
    el.className = "ripple";
    Object.assign(el.style, { left: `${Math.round(x)}px`, top: `${Math.round(y)}px` });
    add(el);
  }

  const handlers = {
    async pointer(ev) {
      showGhost();
      await glide(ev.x, ev.y, ev.ms);
      if (ev.kind !== "move") ripple(ev.x, ev.y);
    },
    async drag(ev) {
      showGhost();
      await glide(ev.x1, ev.y1, TO_DRAG_MS);
      const ns = "http://www.w3.org/2000/svg";
      const svg = document.createElementNS(ns, "svg"), line = document.createElementNS(ns, "line");
      svg.setAttribute("class", "drag");
      for (const [k, v] of Object.entries({ x1: ev.x1, y1: ev.y1, x2: ev.x1, y2: ev.y1 })) line.setAttribute(k, v);
      svg.appendChild(line);
      add(svg);
      await glide(ev.x2, ev.y2, DRAG_MS, (p) => { line.setAttribute("x2", p.x); line.setAttribute("y2", p.y); });
      ripple(ev.x2, ev.y2);
    },
  };
  window.vxHud.onEvent((ev) => { const f = ev && handlers[ev.type]; if (f) f(ev); });
})();
