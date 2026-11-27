/* Rishi's identity: motion plus (2026-11-27). Zero dependencies. Load with `defer` after brand.js.
 * Every effect is opt-in with data-fx="name" (several names can share one element: data-fx="shine scramble").
 *   scramble   glyphs decode into the text when seen           data-fx-hover · data-fx-speed="32"
 *   roll       a word swaps letter by letter, slot style        data-words="a|b|c" · data-fx-every="2600" · data-fx-loops="3"
 *   shine      one band of light crosses a heading              data-fx-loop · data-fx-hover · data-fx-scroll
 *   odometer   digits roll to the value                         LN.odometer(el, "1,240") · buttons: data-fx-set="#id=value;#id2=value"
 *   ink        a paragraph inks in word by word as you read
 *   marquee    endless row, soft edges, reacts to scroll speed  data-fx-dir="rev" · data-fx-velocity="off"
 *   iris       a window opens as it scrolls in                  child [data-fx-media] scales back
 *   stack      cards pin and pile up
 *   hscroll    pinned horizontal gallery (native swipe on phones)
 *   story      sticky picture, steps scroll, progress rail
 *   morph      card grows into a detail dialog (View Transitions)
 *   peek       hovering a list row floats its picture at the cursor
 *   split      two choices share one stage; hover widens, click opens
 * Reduced motion: nothing moves on its own; every element shows its finished state. */
(() => {
  const root = document.documentElement;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fine = matchMedia('(hover: hover) and (pointer: fine)').matches;
  const scrollDriven = typeof CSS !== 'undefined' && CSS.supports('animation-timeline: view()');
  if (!reduce) root.classList.add('ln-motion');
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const fxs = (name) => $$(`[data-fx~="${name}"]`).filter((el) => {
    const key = `fx${name}`;
    if (el.dataset[key]) return false;
    el.dataset[key] = '1'; return true;
  });
  const make = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const srText = (text) => make('span', 'ln-sr', text);
  /* run fn once, the first time el is at least `amount` visible */
  const onSeen = (el, fn, amount = .35) => {
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { io.disconnect(); fn(); } }), { threshold: amount });
    io.observe(el);
  };
  /* call on(true/false) as el enters and leaves the viewport */
  const whileSeen = (el, on, margin = '80px') => {
    new IntersectionObserver((es) => on(es[es.length - 1].isIntersecting), { rootMargin: margin }).observe(el);
  };
  const ICON = {
    pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>',
    play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M8 5.2v13.6a.6.6 0 0 0 .9.5l10.6-6.8a.6.6 0 0 0 0-1L8.9 4.7a.6.6 0 0 0-.9.5z"/></svg>',
    close: '<svg viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" d="M6 6l12 12M18 6 6 18"/></svg>',
  };
  window.LN = window.LN || {};

  /* ---------------------------------------------------------- 01 scramble */
  const SETS = { up: 'ABCDEFGHJKLMNPQRSTUVWXYZ', low: 'abcdefghjkmnpqrstuvwxyz', num: '0123456789', sym: '#%&/<>=?' };
  const glyphFor = (c) => {
    if (/\s/.test(c)) return c;
    const set = /[A-Z]/.test(c) ? SETS.up : /[a-z]/.test(c) ? SETS.low : /\d/.test(c) ? SETS.num : SETS.sym;
    return set[Math.floor(Math.random() * set.length)];
  };
  fxs('scramble').forEach((el) => {
    const text = el.textContent.replace(/\s+/g, ' ').trim();
    const vis = make('span', 'ln-scr', text); vis.setAttribute('aria-hidden', 'true');
    el.textContent = ''; el.append(srText(text), vis);
    if (reduce) return;
    const per = parseFloat(el.dataset.fxSpeed) || 32;
    let raf = 0;
    const play = () => {
      cancelAnimationFrame(raf);
      vis.style.minWidth = ''; vis.style.minWidth = `${vis.offsetWidth}px`; /* hold the width so the line never jumps */
      const t0 = performance.now(); let last = 0;
      const frame = (t) => {
        if (t - last >= 33) { /* 30fps is plenty for glyph swaps */
          last = t;
          const done = Math.floor(Math.max(0, t - t0 - 220) / per);
          if (done >= text.length) { vis.textContent = text; vis.style.minWidth = ''; raf = 0; return; }
          let tail = ''; for (let i = done; i < text.length; i++) tail += glyphFor(text[i]);
          vis.textContent = text.slice(0, done); vis.append(make('span', 'ln-scr-x', tail));
        }
        raf = requestAnimationFrame(frame);
      };
      raf = requestAnimationFrame(frame);
    };
    onSeen(el, play, .6);
    if (el.hasAttribute('data-fx-hover')) { el.addEventListener('pointerenter', play); el.addEventListener('focus', play); }
  });

  /* ---------------------------------------------------------- 02 slot roll */
  fxs('roll').forEach((el) => {
    const words = (el.dataset.words || el.textContent).split('|').map((w) => w.trim()).filter(Boolean);
    if (!words.length) return;
    el.classList.add('ln-roll'); el.textContent = '';
    const sr = srText(words[0]);
    const ws = words.map((w) => {
      const wEl = make('span', 'ln-roll-w'); wEl.setAttribute('aria-hidden', 'true');
      [...w].forEach((ch, ci) => {
        const c = make('span', 'ln-roll-c'), i = make('span', 'ln-roll-i', ch === ' ' ? ' ' : ch);
        i.style.setProperty('--ci', ci); c.append(i); wEl.append(c);
      });
      return wEl;
    });
    ws[0].classList.add('is-on');
    el.append(sr, ...ws);
    /* gradient key word: every letter paints its own slice of one word-wide gradient */
    const paint = () => ws.forEach((wEl) => {
      const wr = wEl.getBoundingClientRect(); wEl.style.setProperty('--gw', `${wr.width}px`);
      [...wEl.children].forEach((c) => c.firstChild.style.setProperty('--gx', `${wr.left - c.getBoundingClientRect().left}px`));
    });
    if (el.closest('.ln-key')) { paint(); document.fonts?.ready.then(paint); addEventListener('resize', paint, { passive: true }); }
    if (reduce || words.length < 2) return;
    const every = parseFloat(el.dataset.fxEvery) || 2600, loops = parseFloat(el.dataset.fxLoops) || 3;
    let cur = 0, rounds = 0, timer = 0;
    const park = (wEl) => { wEl.classList.add('is-park'); wEl.classList.remove('is-out', 'is-on'); void wEl.offsetWidth; wEl.classList.remove('is-park'); };
    const step = () => {
      const out = ws[cur]; cur = (cur + 1) % ws.length; const inn = ws[cur];
      out.classList.remove('is-on'); out.classList.add('is-out');
      inn.classList.add('is-on'); sr.textContent = words[cur];
      setTimeout(() => { if (!out.classList.contains('is-on')) park(out); }, 760 + out.children.length * 28);
      if (cur === 0 && ++rounds >= loops) { clearInterval(timer); timer = -1; } /* rests on the first word: WCAG 2.2.2 */
    };
    whileSeen(el, (seen) => {
      if (timer === -1) return;
      clearInterval(timer); timer = seen ? setInterval(step, every) : 0;
    }, '0px');
  });

  /* ---------------------------------------------------------- 03 shine */
  fxs('shine').forEach((el) => {
    if (reduce || (el.hasAttribute('data-fx-scroll') && scrollDriven)) return;
    const light = () => { el.classList.remove('is-lit'); void el.offsetWidth; el.classList.add('is-lit'); };
    onSeen(el, light, .7);
    if (el.hasAttribute('data-fx-loop')) whileSeen(el, (seen) => el.toggleAttribute('data-held', !seen), '0px'); /* brand.css freezes it off screen */
    if (el.hasAttribute('data-fx-hover') && !el.hasAttribute('data-fx-loop')) el.addEventListener('pointerenter', light);
  });

  /* ---------------------------------------------------------- 04 odometer */
  const buildOdo = (el, text, animate) => {
    const vis = make('span', 'ln-odo'); vis.setAttribute('aria-hidden', 'true');
    const cols = [];
    [...text].forEach((ch) => {
      if (!/\d/.test(ch)) { vis.append(make('span', 'ln-odo-sep', ch)); return; }
      const col = make('span', 'ln-odo-col'), strip = make('span', 'ln-odo-strip');
      for (let r = 0; r < 3; r++) for (let d = 0; d < 10; d++) strip.append(make('span', '', String(d)));
      col.append(strip); vis.append(col);
      cols.push({ strip, d: +ch, k: animate ? 0 : 10 + (+ch) });
    });
    cols.forEach((c, i) => { c.strip.style.setProperty('--k', c.k); c.strip.style.setProperty('--od', `${(cols.length - 1 - i) * 70}ms`); });
    const old = el.querySelector('.ln-odo'); if (old) old.replaceWith(vis); else el.append(vis);
    el._odo = { text, cols };
  };
  const rollTo = (el, text) => {
    const st = el._odo; if (!st) return;
    const sr = el.querySelector('.ln-sr'); if (sr) sr.textContent = text;
    const shape = (s) => s.replace(/\d/g, '0');
    if (shape(text) !== shape(st.text)) { buildOdo(el, text, false); return; }
    st.text = text;
    const digits = [...text].filter((c) => /\d/.test(c)).map(Number);
    st.cols.forEach((c, i) => {
      const d = digits[i], at = c.k % 10;
      c.k = d === at ? c.k : (d > at ? 10 + d : 20 + d); /* always rolls forward */
      c.d = d; c.strip.style.setProperty('--k', c.k);
      if (c.k >= 20) {
        const settle = () => { c.strip.removeEventListener('transitionend', settle); c.k -= 10; c.strip.classList.add('is-snap'); c.strip.style.setProperty('--k', c.k); void c.strip.offsetWidth; c.strip.classList.remove('is-snap'); };
        if (reduce) settle(); else c.strip.addEventListener('transitionend', settle);
      }
    });
  };
  fxs('odometer').forEach((el) => {
    const text = el.textContent.trim();
    el.textContent = ''; el.append(srText(text));
    buildOdo(el, text, !reduce);
    if (reduce) return;
    onSeen(el, () => el._odo.cols.forEach((c) => { c.k = 10 + c.d; c.strip.style.setProperty('--k', c.k); }), .6);
  });
  window.LN.odometer = (el, text) => rollTo(typeof el === 'string' ? document.querySelector(el) : el, String(text));
  /* buttons that set values: <button data-fx-set="#price=19;#year=190" aria-pressed="false"> inside a [data-fx-group] */
  document.addEventListener('click', (e) => {
    const b = e.target.closest('[data-fx-set]'); if (!b) return;
    b.dataset.fxSet.split(';').forEach((pair) => {
      const at = pair.indexOf('='); if (at < 1) return;
      const target = document.querySelector(pair.slice(0, at).trim());
      if (target) rollTo(target, pair.slice(at + 1).trim());
    });
    const group = b.closest('[data-fx-group]');
    if (group) $$('[data-fx-set]', group).forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  });

  /* ---------------------------------------------------------- 05 ink */
  fxs('ink').forEach((el) => {
    const words = [];
    const wrap = (node) => [...node.childNodes].forEach((ch) => {
      if (ch.nodeType === 3) {
        const frag = document.createDocumentFragment();
        ch.textContent.split(/(\s+)/).forEach((part) => {
          if (!part) return;
          if (/^\s+$/.test(part)) { frag.append(part); return; }
          const w = make('span', 'ln-ink-w', part); words.push(w); frag.append(w);
        });
        ch.replaceWith(frag);
      } else if (ch.nodeType === 1 && !ch.matches('svg, br')) wrap(ch);
    });
    wrap(el);
    words.forEach((w, i) => w.style.setProperty('--p', (i / words.length).toFixed(4)));
    if (reduce || scrollDriven) return;
    onSeen(el, () => { /* timed fallback: 55ms a word, a breath after punctuation */
      let t = 0;
      words.forEach((w) => {
        setTimeout(() => w.classList.add('is-on'), t);
        const end = w.textContent.slice(-1); t += 55 + (/[.!?]/.test(end) ? 170 : /[,;:]/.test(end) ? 70 : 0);
      });
    }, .4);
  });

  /* ---------------------------------------------------------- 06 marquee */
  fxs('marquee').forEach((el) => {
    const list = el.querySelector(':scope > ul, :scope > ol'); if (!list) return;
    const view = make('div', 'ln-marquee-view'), track = make('div', 'ln-marquee-track');
    el.classList.add('ln-marquee'); el.prepend(view); view.append(track); track.append(list);
    if (reduce) return;
    /* enough copies that half the track is wider than the view, so the loop never shows a gap */
    let builtFor = 0;
    const fill = () => {
      const vw = view.clientWidth; if (!vw || vw === builtFor) return; builtFor = vw;
      $$(':scope > [data-fx-copy]', track).forEach((n) => n.remove());
      const per = Math.max(1, Math.ceil(vw / Math.max(1, list.offsetWidth)));
      for (let i = 1; i < per * 2; i++) {
        const copy = list.cloneNode(true); copy.setAttribute('aria-hidden', 'true'); copy.inert = true; copy.dataset.fxCopy = '1';
        $$('[id]', copy).forEach((n) => n.removeAttribute('id'));
        track.append(copy);
      }
    };
    fill(); document.fonts?.ready.then(() => { builtFor = 0; fill(); });
    let ft = 0; addEventListener('resize', () => { clearTimeout(ft); ft = setTimeout(fill, 150); }, { passive: true });
    const btn = make('button', 'ln-marquee-btn'); btn.type = 'button';
    const label = () => { const p = el.classList.contains('is-paused'); btn.innerHTML = p ? ICON.play : ICON.pause; btn.setAttribute('aria-label', p ? 'Play the moving row' : 'Pause the moving row'); };
    label(); el.append(btn);
    btn.addEventListener('click', () => { el.classList.toggle('is-paused'); label(); });
    whileSeen(el, (seen) => el.toggleAttribute('data-held', !seen));
    if (el.dataset.fxVelocity === 'off') return;
    /* scroll speed pushes the row: fast scroll = fast row, scrolling up runs it backwards, then it eases back */
    let lastY = scrollY, lastT = performance.now(), rate = 1, raf = 0, seen = false;
    whileSeen(el, (s) => { seen = s; });
    const anim = () => track.getAnimations()[0];
    const ease = () => {
      rate += (1 - rate) * .06;
      const a = anim(); if (a) a.playbackRate = rate;
      if (Math.abs(rate - 1) < .01) { if (a) a.playbackRate = 1; rate = 1; raf = 0; return; }
      raf = requestAnimationFrame(ease);
    };
    addEventListener('scroll', () => {
      const now = performance.now(), dy = scrollY - lastY, dt = Math.max(16, now - lastT);
      lastY = scrollY; lastT = now;
      if (!seen || el.classList.contains('is-paused')) return;
      const push = Math.sign(dy) * (1 + Math.min(Math.abs(dy / dt) * 2.4, 5));
      if (Math.abs(push) > Math.abs(rate) || Math.sign(push) !== Math.sign(rate)) rate = push;
      if (!raf) raf = requestAnimationFrame(ease);
    }, { passive: true });
  });

  /* ---------------------------------------------------------- 07 iris (timed fallback only; CSS scrubs it where supported) */
  fxs('iris').forEach((el) => { if (!reduce && !scrollDriven) onSeen(el, () => el.classList.add('is-in'), .25); });

  /* ---------------------------------------------------------- 08 stack */
  fxs('stack').forEach((el) => {
    const kids = [...el.children];
    el.style.setProperty('--n', kids.length);
    kids.forEach((k, i) => k.style.setProperty('--i', i));
  });

  /* ---------------------------------------------------------- 09 pinned horizontal gallery */
  fxs('hscroll').forEach((el) => {
    const stage = el.querySelector('.ln-hs-stage'), track = el.querySelector('.ln-hs-track'); if (!stage || !track) return;
    if (!stage.hasAttribute('tabindex')) stage.tabIndex = 0;
    const pinned = () => getComputedStyle(stage).position === 'sticky';
    let dist = 0;
    const measure = () => {
      if (!pinned()) { el.style.removeProperty('--hs-h'); el.style.removeProperty('--hs-x'); dist = 0; return; }
      dist = Math.max(0, track.offsetWidth - stage.clientWidth);
      el.style.setProperty('--hs-x', `${-dist}px`);
      el.style.setProperty('--hs-h', `${dist + innerHeight}px`);
    };
    measure(); document.fonts?.ready.then(measure);
    let rt = 0; addEventListener('resize', () => { clearTimeout(rt); rt = setTimeout(measure, 120); }, { passive: true });
    /* keyboard: tabbing to a panel that sits off to the side scrolls the page to the point where it is in view */
    track.addEventListener('focusin', (e) => {
      if (!dist) return;
      const panel = [...track.children].find((p) => p.contains(e.target)); if (!panel) return;
      const want = Math.min(dist, Math.max(0, panel.offsetLeft - (stage.clientWidth - panel.offsetWidth) / 2));
      const top = el.getBoundingClientRect().top + scrollY;
      scrollTo({ top: top + want, behavior: reduce ? 'auto' : 'smooth' });
    });
  });

  /* ---------------------------------------------------------- 10 sticky story */
  fxs('story').forEach((el) => {
    const steps = $$('.ln-story-step', el), scenes = $$('.ln-story-scene', el), fill = el.querySelector('.ln-story-fill');
    if (!steps.length) return;
    const set = (i) => {
      el.dataset.step = i;
      steps.forEach((s, k) => { s.classList.toggle('is-on', k === i); if (k === i) s.setAttribute('aria-current', 'step'); else s.removeAttribute('aria-current'); });
      scenes.forEach((s, k) => s.classList.toggle('is-on', k === i));
      if (fill) fill.style.setProperty('--sp', ((i + 1) / steps.length).toFixed(3)); /* used when the rail is not scroll-driven */
    };
    set(0);
    const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) set(steps.indexOf(e.target)); }), { rootMargin: '-45% 0px -45% 0px' });
    steps.forEach((s) => io.observe(s));
  });

  /* ---------------------------------------------------------- 11 morph: card to detail with a shared-element view transition */
  fxs('morph').forEach((grid) => {
    const dlg = make('dialog', 'ln-morph-dlg');
    const uid = `ln-morph-${Math.random().toString(36).slice(2, 8)}`;
    dlg.setAttribute('aria-labelledby', `${uid}-t`);
    dlg.innerHTML = `<div class="ln-morph-sheet"><button class="ln-morph-x" type="button" aria-label="Close">${ICON.close}</button>
      <div class="ln-morph-art ln-plate"></div><div class="ln-morph-body"><span class="ln-morph-meta"></span>
      <h3 class="ln-morph-title" id="${uid}-t"></h3><p></p><button class="ln-btn is-night is-sm" type="button" data-close>Back to the grid</button></div></div>`;
    document.body.append(dlg);
    const dArt = dlg.querySelector('.ln-morph-art'), dTitle = dlg.querySelector('.ln-morph-title');
    let card = null, busy = false;
    const parts = (c) => [c.querySelector('.ln-morph-art'), c.querySelector('.ln-morph-title')];
    const tag = (els, on) => els.forEach((n, i) => { if (n) n.style.viewTransitionName = on ? (i ? 'ln-morph-title' : 'ln-morph-art') : ''; });
    const run = (update) => {
      if (reduce || !document.startViewTransition) { dlg.classList.add('is-plain'); update(); return Promise.resolve(); }
      dlg.classList.remove('is-plain'); root.classList.add('ln-fx-morphing');
      const t = document.startViewTransition(update);
      return t.finished.catch(() => {}).finally(() => root.classList.remove('ln-fx-morphing'));
    };
    const open = (c) => {
      if (busy) return; busy = true; card = c;
      const [art, title] = parts(c);
      dArt.className = `${art.className.replace(/\bln-morph-art\b/, '')} ln-morph-art`.trim();
      dArt.setAttribute('style', art.getAttribute('style') || ''); dArt.innerHTML = art.innerHTML;
      dTitle.textContent = title.textContent;
      dlg.querySelector('.ln-morph-meta').textContent = c.querySelector('.ln-morph-meta')?.textContent || '';
      dlg.querySelector('.ln-morph-body p').textContent = c.dataset.fxDetail || '';
      tag(parts(c), true);
      run(() => { tag(parts(c), false); dlg.showModal(); tag([dArt, dTitle], true); }).then(() => { busy = false; });
    };
    const close = () => {
      if (busy || !dlg.open) return; busy = true;
      run(() => { tag([dArt, dTitle], false); dlg.close(); if (card) tag(parts(card), true); })
        .then(() => { if (card) { tag(parts(card), false); card.focus({ preventScroll: true }); } busy = false; });
    };
    grid.addEventListener('click', (e) => { const c = e.target.closest('.ln-morph-card'); if (c && grid.contains(c)) open(c); });
    dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
    dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.closest('.ln-morph-x, [data-close]')) close(); });
  });

  /* ---------------------------------------------------------- 12 peek: floating picture follows the cursor over a list */
  fxs('peek').forEach((list) => {
    const rows = $$('.ln-peek-row', list);
    rows.forEach((r) => { /* the thumbnail touch screens see */
      if (!r.querySelector('.ln-peek-thumb') && r.dataset.fxPeek) { const th = make('span', `ln-peek-thumb ln-plate ${r.dataset.fxPeek}`); th.setAttribute('aria-hidden', 'true'); r.append(th); }
    });
    if (!fine || reduce) return;
    const card = make('div', 'ln-peek-card'); card.setAttribute('aria-hidden', 'true');
    const layers = new Map();
    rows.forEach((r) => {
      const k = r.dataset.fxPeek || 'is-dawn'; if (layers.has(k)) return;
      const l = make('div', `ln-plate ${k}`); l.innerHTML = '<span class="ln-orb" style="width:36%;left:32%;top:22%"></span>';
      layers.set(k, l); card.append(l);
    });
    document.body.append(card);
    let tx = 0, ty = 0, x = 0, y = 0, raf = 0, on = false, last = 0, w = 0, h = 0;
    const W = () => w, H = () => h;
    const frame = (t) => {
      const dt = last ? Math.min((t - last) / 1000, .05) : 1 / 60; last = t;
      const k = 1 - Math.exp(-11 * dt), vx = (tx - x) * k;
      x += vx; y += (ty - y) * k;
      const tilt = Math.max(-9, Math.min(9, vx * .35));
      card.style.transform = `translate3d(${(x + 28).toFixed(1)}px, ${(y - H() / 2).toFixed(1)}px, 0) rotate(${tilt.toFixed(2)}deg)`;
      if (!on && Math.abs(tx - x) < .3 && Math.abs(ty - y) < .3) { raf = 0; last = 0; return; }
      raf = requestAnimationFrame(frame);
    };
    const wake = () => { if (!raf) raf = requestAnimationFrame(frame); };
    list.addEventListener('pointermove', (e) => {
      tx = Math.min(e.clientX, innerWidth - W() - 40); ty = e.clientY;
      if (!on) { on = true; w = card.offsetWidth; h = card.offsetHeight; tx = Math.min(e.clientX, innerWidth - w - 40); x = tx; y = ty; card.classList.add('is-on'); }
      wake();
    }, { passive: true });
    rows.forEach((r) => r.addEventListener('pointerenter', () => {
      const k = r.dataset.fxPeek || 'is-dawn';
      layers.forEach((l, key) => l.classList.toggle('is-on', key === k));
    }));
    list.addEventListener('pointerleave', () => { on = false; card.classList.remove('is-on'); wake(); });
    addEventListener('scroll', () => { if (on) { on = false; card.classList.remove('is-on'); } }, { passive: true });
  });

  /* ---------------------------------------------------------- 13 split panes */
  fxs('split').forEach((el) => {
    const panes = $$('.ln-split-pane', el), wide = matchMedia('(min-width: 860px)');
    if (!el.querySelector('.ln-split-seam')) { const s = make('div', 'ln-split-seam'); s.setAttribute('aria-hidden', 'true'); el.append(s); }
    let open = '';
    const sync = () => $$('[data-split]', el).forEach((b) => {
      const k = b.dataset.split, isOpen = open === k;
      b.setAttribute('aria-expanded', String(isOpen));
      const lbl = b.querySelector('[data-label]') || b;
      if (b.dataset.labelOpen) lbl.textContent = isOpen ? (b.dataset.labelClose || 'Close') : b.dataset.labelOpen;
    });
    const state = (s) => { el.dataset.state = s; };
    const choose = (k) => { open = open === k ? '' : k; state(open ? `open-${open}` : `peek-${k}`); sync(); };
    panes.forEach((p) => {
      const k = p.dataset.pane;
      const peek = () => { if (!open && wide.matches) state(`peek-${k}`); };
      p.addEventListener('pointerenter', peek); p.addEventListener('focusin', peek);
    });
    el.addEventListener('pointerleave', () => { if (!open) state(''); });
    el.addEventListener('focusout', (e) => { if (!open && !el.contains(e.relatedTarget)) state(''); });
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-split], .ln-split-tab'); if (!b) return;
      choose(b.dataset.split || b.closest('.ln-split-pane').dataset.pane);
      if (b.classList.contains('ln-split-tab')) b.closest('.ln-split-pane').querySelector('[data-split]')?.focus({ preventScroll: true });
    });
    el.addEventListener('keydown', (e) => { if (e.key === 'Escape' && open) { const k = open; open = ''; state(`peek-${k}`); sync(); } });
    wide.addEventListener?.('change', () => { if (!wide.matches) { open = ''; state(''); sync(); } });
    sync();
  });
})();
