/* The Browser panel: a real Chrome that belongs to the session (live_browser.py), shown live and used like a
   browser: tabs, address bar, back, forward, reload, clicks, scrolling, typing, copy and paste. The agent drives
   the same browser during its turns, so you watch what it does and can take over at any moment.
   Frames arrive as server-sent events and are drawn on a canvas; your input goes back in small ordered batches.
   Needs ws-session.js (window.WSUtil). */
(function () {
  "use strict";
  const { api, el, icon } = window.WSUtil;
  const MIN_W = 1000;                       // narrower panels show a scaled desktop page, not a phone layout
  const FLUSH_MS = 40, HOVER_MS = 50, SIZE_MS = 250;
  const MODS = (e) => (e.altKey ? 1 : 0) | (e.ctrlKey ? 2 : 0) | (e.metaKey ? 4 : 0) | (e.shiftKey ? 8 : 0);
  const BUTTON = ["left", "middle", "right"];
  const host = (u) => { try { return new URL(u).host; } catch (e) { return ""; } };
  const blank = (u) => !u || u === "about:blank";
  /* Stellar's own search page (its address carries a signed token): show the words searched, never the token. */
  const searched = (u) => {
    try { const x = new URL(u); return x.pathname.startsWith("/workspace/search/") ? (x.searchParams.get("q") || "") : null; }
    catch (e) { return null; }
  };
  const shown = (u) => { const q = searched(u); return q === null ? u : q; };

  function iconButton(name, title) {
    const b = el("button", "ws-sw"); b.type = "button"; b.title = title; b.setAttribute("aria-label", title); b.append(icon(name));
    return b;
  }

  window.WSBrowser = function (d, opts) {
    const base = `/api/workspace/sessions/${d.id}/browser`;
    const node = el("div", "ws-browser ws-real");
    const strip = el("div", "ws-btabs"), addTab = iconButton("plus", "New tab");
    const bar = el("form", "ws-urlbar"), back = iconButton("arrow-left", "Back"), fwd = iconButton("arrow-right", "Forward");
    const reload = iconButton("refresh", "Reload"), addr = el("input", "ws-addr");
    addr.type = "text"; addr.spellcheck = false; addr.autocomplete = "off"; addr.placeholder = "Search or type a web address";
    addr.setAttribute("aria-label", "Address");
    const agent = el("span", "ws-live", "Stellar is using it"); agent.hidden = true;
    const off = iconButton("close", "Close this browser");
    bar.append(back, fwd, reload, addr, agent, off);
    const screen = el("div", "ws-screen"), canvas = el("canvas", "ws-canvas"), progress = el("i", "ws-progress");
    canvas.tabIndex = 0; canvas.setAttribute("aria-label", "The page in Stellar's browser. Click to use it; keys go to the page.");
    const cover = el("div", "ws-pane-empty ws-cover");
    screen.append(canvas, progress, cover); strip.append(addTab); node.append(strip, bar, screen);
    const ctx = canvas.getContext("2d", { alpha: false });

    let es = null, alive = true, tabs = [], current = null, frameSize = [1280, 800], drawn = null;
    let decoding = false, nextFrame = null, queue = [], sending = false, flushTimer = 0, lastHover = 0, sizeTimer = 0, sentSize = "";

    function say(title, text, action, run) {
      cover.replaceChildren(el("b", "", title), el("span", "", text));
      if (action) { const b = el("button", "ws-pill", action); b.type = "button"; b.addEventListener("click", run); cover.append(b); }
      cover.hidden = false;
    }

    /* ---------------------------------------------------------------- the stream */
    function connect() {
      if (es || !alive) return;
      cover.dataset.closed = "";
      say("Opening the browser…", "A real Chrome on this computer, just for this session.");
      es = new EventSource(`${base}/stream`);
      es.addEventListener("tabs", (ev) => { try { showTabs(JSON.parse(ev.data)); } catch (e) { /* a bad message */ } });
      es.addEventListener("frame", (ev) => {
        try { const f = JSON.parse(ev.data); frameSize = [f.w, f.h]; paint(f.data); } catch (e) { /* skip one frame */ }
      });
      es.addEventListener("closed", (ev) => {
        let why = "The browser closed.";
        try { why = JSON.parse(ev.data).error || why; } catch (e) { /* keep the default */ }
        disconnect(); cover.dataset.closed = "1";
        say("The browser is closed", why, "Open it again", connect);
      });
      es.onopen = () => { sentSize = ""; fit(); };
    }
    function disconnect() { if (es) { es.close(); es = null; } }

    function paint(b64) {                     // decode off the main thread; when behind, keep only the newest
      if (decoding) { nextFrame = b64; return; }
      decoding = true;
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      createImageBitmap(new Blob([bytes], { type: "image/jpeg" })).then((bmp) => {
        if (alive) draw(bmp);
        bmp.close();
      }).catch(() => { /* a broken frame: the next one replaces it */ }).finally(() => {
        decoding = false;
        if (nextFrame) { const n = nextFrame; nextFrame = null; paint(n); }
      });
    }
    function draw(bmp) {
      const ratio = window.devicePixelRatio || 1, w = screen.clientWidth, h = screen.clientHeight;
      if (!w || !h) return;
      if (canvas.width !== Math.round(w * ratio) || canvas.height !== Math.round(h * ratio)) {
        canvas.width = Math.round(w * ratio); canvas.height = Math.round(h * ratio);
      }
      const scale = Math.min(w / frameSize[0], h / frameSize[1]);
      const dw = frameSize[0] * scale, dh = frameSize[1] * scale, dx = (w - dw) / 2, dy = (h - dh) / 2;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.fillStyle = "#F6F6FF"; ctx.fillRect(0, 0, w, h);
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(bmp, dx, dy, dw, dh);
      drawn = { dx, dy, scale };
      if (!blank(tab()?.url)) cover.hidden = true;
    }

    /* ---------------------------------------------------------------- tabs and the address bar */
    const tab = () => tabs.find((t) => t.id === current);
    function showTabs(v) {
      tabs = v.tabs || []; current = v.current;
      agent.hidden = !v.agent;
      progress.classList.toggle("on", !!v.loading);
      reload.replaceChildren(icon(v.loading ? "close" : "refresh")); reload.title = v.loading ? "Stop" : "Reload";
      strip.replaceChildren(...tabs.map((t) => {
        const b = el("div", "ws-btab" + (t.id === current ? " on" : "")); b.setAttribute("role", "tab");
        b.setAttribute("aria-selected", String(t.id === current)); b.tabIndex = 0;
        const q = searched(t.url);
        const label = blank(t.url) ? "New tab" : q !== null ? (q || "Search") : (t.title && t.title !== t.url ? t.title : host(t.url) || t.url);
        b.append(el("span", "", label)); b.title = blank(t.url) ? "New tab" : q !== null ? `Search: ${q}` : `${t.title}\n${t.url}`;
        const x = el("button", "ws-btab-x"); x.type = "button"; x.title = "Close tab"; x.setAttribute("aria-label", `Close ${label}`); x.append(icon("close"));
        x.addEventListener("click", (e) => { e.stopPropagation(); push({ kind: "tab", action: "close", id: t.id }, true); });
        b.addEventListener("click", () => { if (t.id !== current) push({ kind: "tab", action: "switch", id: t.id }, true); });
        b.addEventListener("keydown", (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); b.click(); } });
        b.append(x);
        return b;
      }), addTab);
      const t = tab();
      if (document.activeElement !== addr) addr.value = t && !blank(t.url) ? shown(t.url) : "";
      if (t && blank(t.url)) {
        say("A browser of your own", "Type an address above, or let Stellar open its work here. You can click, scroll and type on the page.",
          opts && opts.preview ? "Open the project's page" : null, () => opts.preview().then((u) => u && push({ kind: "nav", action: "go", url: u }, true)));
      } else if (t && drawn) cover.hidden = true;
    }
    addTab.addEventListener("click", () => push({ kind: "tab", action: "new" }, true));
    back.addEventListener("click", () => push({ kind: "nav", action: "back" }, true));
    fwd.addEventListener("click", () => push({ kind: "nav", action: "forward" }, true));
    reload.addEventListener("click", () => push({ kind: "nav", action: reload.title === "Stop" ? "stop" : "reload" }, true));
    addr.addEventListener("focus", () => addr.select());
    bar.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!addr.value.trim()) return;
      push({ kind: "nav", action: "go", url: addr.value.trim() }, true); addr.blur(); canvas.focus();
    });
    off.addEventListener("click", async () => {
      try { await api(`${base}/close`, "POST", {}); } catch (e) {
        if (e.status === 409) { if (window.WSToast) window.WSToast(e.message); return; }   // a turn is using it
      }
      disconnect(); cover.dataset.closed = "1"; queue = [];
      tabs = []; strip.replaceChildren(addTab); addr.value = ""; ctx.clearRect(0, 0, canvas.width, canvas.height); drawn = null;
      say("The browser is closed", "Its tabs and sign-ins are gone. It opens fresh when you or Stellar need it.", "Open it again", connect);
    });

    /* ---------------------------------------------------------------- your input, in order, in small batches */
    function push(ev, now) {
      const last = queue[queue.length - 1];
      if (ev.kind === "mouse" && ev.type === "move" && last && last.kind === "mouse" && last.type === "move") queue[queue.length - 1] = ev;
      else if (ev.kind === "wheel" && last && last.kind === "wheel") { last.dx += ev.dx; last.dy += ev.dy; last.x = ev.x; last.y = ev.y; }
      else queue.push(ev);
      if (now) flush(); else if (!flushTimer) flushTimer = setTimeout(flush, FLUSH_MS);
    }
    async function flush() {
      clearTimeout(flushTimer); flushTimer = 0;
      if (sending || !queue.length || !alive) return;
      const events = queue.splice(0, 60); sending = true;
      try {
        const res = await api(`${base}/input`, "POST", { events });
        if (res && typeof res.text === "string" && res.text && navigator.clipboard) navigator.clipboard.writeText(res.text).catch(() => {});
      } catch (err) {
        if (window.WSToast) window.WSToast(err.message);
      } finally {
        sending = false;
        if (queue.length) flushTimer = setTimeout(flush, FLUSH_MS);
      }
    }
    function at(e) {                            // a point on the panel → the same point on the page
      if (!drawn) return null;
      const r = canvas.getBoundingClientRect();
      const x = (e.clientX - r.left - drawn.dx) / drawn.scale, y = (e.clientY - r.top - drawn.dy) / drawn.scale;
      if (x < 0 || y < 0 || x > frameSize[0] || y > frameSize[1]) return null;
      return { x: Math.round(x), y: Math.round(y) };
    }
    canvas.addEventListener("pointerdown", (e) => {
      const p = at(e); canvas.focus({ preventScroll: true });
      if (!p) return;
      e.preventDefault(); canvas.setPointerCapture(e.pointerId);
      push({ kind: "mouse", type: "down", ...p, button: BUTTON[e.button] || "left", buttons: e.buttons, clicks: Math.min(3, e.detail || 1), modifiers: MODS(e) }, true);
    });
    canvas.addEventListener("pointerup", (e) => {
      const p = at(e) || { x: 0, y: 0 };
      push({ kind: "mouse", type: "up", ...p, button: BUTTON[e.button] || "left", buttons: e.buttons, clicks: Math.min(3, e.detail || 1), modifiers: MODS(e) }, true);
    });
    canvas.addEventListener("pointermove", (e) => {
      const p = at(e); if (!p) return;
      const now = performance.now();
      if (!e.buttons && now - lastHover < HOVER_MS) return;          // hovering: a few moves a second is plenty
      lastHover = now;
      push({ kind: "mouse", type: "move", ...p, button: "none", buttons: e.buttons, modifiers: MODS(e) });
    });
    canvas.addEventListener("contextmenu", (e) => e.preventDefault());
    canvas.addEventListener("wheel", (e) => {
      const p = at(e); if (!p) return;
      e.preventDefault();
      const k = e.deltaMode === 1 ? 40 : e.deltaMode === 2 ? 800 : 1;
      push({ kind: "wheel", ...p, dx: e.deltaX * k, dy: e.deltaY * k, modifiers: MODS(e) });
    }, { passive: false });
    canvas.addEventListener("keydown", (e) => {
      const cmd = e.ctrlKey || e.metaKey, k = e.key.toLowerCase();
      if (cmd && k === "v") return;                                  // the paste event below sends the text
      if (cmd && k === "l") { e.preventDefault(); addr.focus(); return; }
      if (cmd && (k === "c" || k === "x")) { e.preventDefault(); push({ kind: "copy" }, true); if (k === "c") return; }
      if (e.key === "F5" || (cmd && k === "r")) { e.preventDefault(); push({ kind: "nav", action: "reload" }, true); return; }
      if (e.key === "F12" || (cmd && e.shiftKey && k === "i")) return;
      if (e.isComposing || e.key === "Process" || e.key === "Dead") return;
      e.preventDefault();
      push({ kind: "key", type: "down", key: e.key, code: e.code, keyCode: e.keyCode, modifiers: MODS(e) }, true);
    });
    canvas.addEventListener("keyup", (e) => {
      if (e.isComposing || e.key === "Process" || e.key === "Dead" || e.key === "F12") return;
      e.preventDefault();
      push({ kind: "key", type: "up", key: e.key, code: e.code, keyCode: e.keyCode, modifiers: MODS(e) });
    });
    canvas.addEventListener("paste", (e) => {
      const text = e.clipboardData && e.clipboardData.getData("text/plain");
      if (text) { e.preventDefault(); push({ kind: "text", text: text.slice(0, 10000) }, true); }
    });

    /* ---------------------------------------------------------------- the window follows the panel */
    function fit() {
      clearTimeout(sizeTimer);
      sizeTimer = setTimeout(() => {
        const w = screen.clientWidth, h = screen.clientHeight;
        if (!w || !h || !es) return;
        const scale = Math.min(1, w / MIN_W);
        const size = { width: Math.round(w / scale), height: Math.round(h / scale) };
        const key = `${size.width}x${size.height}`;
        if (key === sentSize) return;
        sentSize = key; push({ kind: "size", ...size }, true);
      }, SIZE_MS);
    }
    const resize = new ResizeObserver(fit); resize.observe(screen);
    const visible = () => { if (document.hidden) disconnect(); else if (alive && cover.dataset.closed !== "1") connect(); };
    document.addEventListener("visibilitychange", visible);
    connect();

    return {
      node,
      dispose() {
        alive = false; disconnect(); resize.disconnect(); clearTimeout(flushTimer); clearTimeout(sizeTimer);
        document.removeEventListener("visibilitychange", visible);
      },
      open(url) { push({ kind: "nav", action: "go", url }, true); },
      refresh() { if (!es && cover.dataset.closed !== "1") connect(); },   // the same session: keep the stream
    };
  };
})();
