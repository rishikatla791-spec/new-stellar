/* Rishi's brand identity: motion and interaction (2026-11-27). Zero dependencies. Load with `defer` after brand.css.
 * Everything is opt-in by attribute, so any page can use one piece without the rest:
 *   data-ln="rise|blur|fade|scale|clip"   reveal on arrival (data-ln-stagger on a parent numbers the children)
 *   data-ln-split                         headline words rise from a mask
 *   data-tilt                             2.5D tilt card (children with style="--z:40px" float above it)
 *   data-depth-scene / data-depth="0.4"   pointer parallax scene (hero)
 *   .ln-spot                              spotlight follows the cursor
 *   .ln-btn                               ripple on press
 *   data-magnetic                         element leans toward the cursor
 *   .ln-pills                             sliding pill under the hovered link
 *   .ln-notes                             notification stack cycles every 4.2s
 *   data-verbs                            spinner verbs rotate inside a .ln-verb
 *   data-count="1240"                     number counts up when seen
 *   data-copy="#020921"                   click copies, toast confirms
 *   data-term                             terminal: commands type themselves when in view (markup in brand.css)
 *   data-curtain                          link plays the curtain, then navigates
 *   .ln-nav                               hides on scroll down, returns on scroll up, turns solid after 120px
 * Reduced motion: no listeners that move things; every element shows its finished state. */
(() => {
  const root = document.documentElement;
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const fine = matchMedia('(hover: hover) and (pointer: fine)').matches;
  if (!reduce) root.classList.add('ln-motion');
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));

  /* The brand's own words for waiting. Use them in spinners, loaders and progress states. */
  const VERBS = [
    'Gathering the light', 'Tuning the dusk', 'Folding moonlight', 'Warming the glow', 'Softening the edges',
    'Easing the curves', 'Settling the springs', 'Weaving the light', 'Stirring the gradient', 'Buffing the glass',
    'Lighting the lamps', 'Arranging the quiet', 'Inking the outlines', 'Nudging by a pixel', 'Hand-setting the type',
    'Dimming the noise', 'Polishing the night', 'Pressing the pearls', 'Breathing in the calm', 'Drawing the curtain',
  ];
  const DONE = ['Done, and glowing.', 'Ready when you are.', 'Your page is live.', 'All set. Take a look.'];
  window.LN = { VERBS, DONE };

  /* ---------------------------------------------------------- reveals and split headlines */
  $$('[data-ln-stagger]').forEach((p) => [...p.children].forEach((c, i) => c.style.setProperty('--i', i)));
  $$('[data-ln-split]').forEach((el) => {
    if (el.dataset.lnDone) return; el.dataset.lnDone = '1';
    const label = el.textContent.trim().replace(/\s+/g, ' ');
    let n = 0;
    const wrapText = (node) => {
      [...node.childNodes].forEach((ch) => {
        if (ch.nodeType === 3) {
          const frag = document.createDocumentFragment();
          ch.textContent.split(/(\s+)/).forEach((part) => {
            if (!part) return;
            if (/^\s+$/.test(part)) { frag.append(' '); return; }
            const w = document.createElement('span'); w.className = 'ln-w'; w.setAttribute('aria-hidden', 'true');
            const wi = document.createElement('span'); wi.className = 'ln-wi'; wi.style.setProperty('--n', n++); wi.textContent = part;
            w.append(wi); frag.append(w);
          });
          ch.replaceWith(frag);
        } else if (ch.nodeType === 1 && !ch.matches('br, svg')) wrapText(ch);
      });
    };
    wrapText(el);
    const sr = document.createElement('span'); sr.className = 'ln-sr'; sr.textContent = label; el.prepend(sr);
  });
  const revealIO = new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return;
    e.target.classList.add('is-in'); revealIO.unobserve(e.target);
  }), { rootMargin: '0px 0px -8% 0px', threshold: .12 });
  $$('[data-ln], [data-ln-split]').forEach((el) => revealIO.observe(el));
  setTimeout(() => $$('[data-ln], [data-ln-split]').forEach((el) => { /* failsafe: nothing stays invisible */
    const r = el.getBoundingClientRect(); if (r.top < innerHeight) el.classList.add('is-in');
  }), 2600);

  /* ---------------------------------------------------------- off-screen freeze for CSS loops */
  const holdIO = new IntersectionObserver((es) => es.forEach((e) => e.target.toggleAttribute('data-held', !e.isIntersecting)), { rootMargin: '120px' });
  $$('section, [data-hold]').forEach((s) => holdIO.observe(s));

  /* ---------------------------------------------------------- nav: sliding pill, hide on scroll down */
  $$('.ln-pills').forEach((bar) => {
    const ind = document.createElement('span'); ind.className = 'ln-pill-ind'; ind.setAttribute('aria-hidden', 'true'); bar.prepend(ind);
    let hot = null;
    const to = (a) => {
      if (hot) hot.classList.remove('is-hot');
      hot = a;
      if (!a) { bar.style.setProperty('--o', 0); return; }
      a.classList.add('is-hot');
      bar.style.setProperty('--x', `${a.offsetLeft}px`); bar.style.setProperty('--w', `${a.offsetWidth}px`); bar.style.setProperty('--o', 1);
    };
    $$('a, button', bar).forEach((a) => { a.addEventListener('pointerenter', () => to(a)); a.addEventListener('focus', () => to(a)); });
    bar.addEventListener('pointerleave', () => to(null));
    bar.addEventListener('focusout', (e) => { if (!bar.contains(e.relatedTarget)) to(null); });
  });
  const nav = document.querySelector('.ln-nav');
  if (nav) {
    let lastY = scrollY, ticking = false;
    addEventListener('scroll', () => {
      if (ticking) return; ticking = true;
      requestAnimationFrame(() => {
        const y = scrollY;
        nav.classList.toggle('is-solid', y > 120);
        if (!reduce && Math.abs(y - lastY) > 8) { nav.classList.toggle('is-hidden', y > lastY && y > 400 && !nav.contains(document.activeElement)); lastY = y; }
        ticking = false;
      });
    }, { passive: true });
    nav.addEventListener('focusin', () => nav.classList.remove('is-hidden')); /* keyboard users never tab into a hidden nav */
    nav.classList.toggle('is-solid', scrollY > 120);
  }

  /* ---------------------------------------------------------- buttons: ripple and magnetic lean */
  document.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('.ln-btn'); if (!b || reduce) return;
    const r = b.getBoundingClientRect(), dot = document.createElement('span');
    dot.className = 'ln-ripple'; dot.style.left = `${e.clientX - r.left}px`; dot.style.top = `${e.clientY - r.top}px`;
    b.append(dot); setTimeout(() => dot.remove(), 700);
  });
  if (fine && !reduce) $$('[data-magnetic]').forEach((el) => {
    const pull = parseFloat(el.dataset.magnetic) || .25;
    const own = getComputedStyle(el).transition;
    el.style.transition = `${own && own !== 'all 0s ease 0s' ? `${own}, ` : ''}translate .5s cubic-bezier(.16,1,.3,1)`; /* add, never replace */
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      el.style.translate = `${(e.clientX - r.left - r.width / 2) * pull}px ${(e.clientY - r.top - r.height / 2) * pull}px`;
    });
    el.addEventListener('pointerleave', () => { el.style.translate = '0 0'; });
  });

  /* ---------------------------------------------------------- spotlight cards */
  if (fine) document.addEventListener('pointermove', (e) => {
    const c = e.target.closest('.ln-spot'); if (!c) return;
    const r = c.getBoundingClientRect();
    c.style.setProperty('--mx', `${e.clientX - r.left}px`); c.style.setProperty('--my', `${e.clientY - r.top}px`);
  }, { passive: true });

  /* ---------------------------------------------------------- 2.5D tilt cards (spring-damped, settle-stopped) */
  if (fine && !reduce) $$('[data-tilt]').forEach((card) => {
    const max = parseFloat(card.dataset.tilt) || 7;
    const glare = card.querySelector('.ln-glare');
    let tx = 0, ty = 0, x = 0, y = 0, raf = 0, last = 0, rect = null;
    const frame = (t) => {
      const dt = last ? Math.min((t - last) / 1000, .05) : 1 / 60; last = t;
      const k = 1 - Math.exp(-9 * dt);
      x += (tx - x) * k; y += (ty - y) * k;
      card.style.setProperty('--rx', `${(-y * max).toFixed(2)}deg`); card.style.setProperty('--ry', `${(x * max).toFixed(2)}deg`);
      if (glare) { card.style.setProperty('--gx', `${50 + x * 50}%`); card.style.setProperty('--gy', `${50 + y * 50}%`); card.style.setProperty('--glare', Math.min(1, Math.hypot(x, y) * 1.4).toFixed(3)); }
      if (Math.abs(tx - x) < .0005 && Math.abs(ty - y) < .0005) { raf = 0; last = 0; if (!tx && !ty) card.classList.remove('is-active'); return; }
      raf = requestAnimationFrame(frame);
    };
    const wake = () => { if (!raf) raf = requestAnimationFrame(frame); };
    card.addEventListener('pointerenter', () => { rect = card.getBoundingClientRect(); card.classList.add('is-active'); });
    card.addEventListener('pointermove', (e) => {
      rect = card.getBoundingClientRect(); /* fresh: the page may have scrolled since pointerenter */
      tx = clamp(((e.clientX - rect.left) / rect.width) * 2 - 1, -1, 1); ty = clamp(((e.clientY - rect.top) / rect.height) * 2 - 1, -1, 1); wake();
    });
    card.addEventListener('pointerleave', () => { tx = 0; ty = 0; rect = null; wake(); });
  });

  /* ---------------------------------------------------------- depth scene: pointer parallax for heroes */
  if (fine && !reduce) $$('[data-depth-scene]').forEach((scene) => {
    const layers = $$('[data-depth]', scene).map((el) => ({ el, d: parseFloat(el.dataset.depth) || 0 }));
    const shift = parseFloat(scene.dataset.depthScene) || 26;
    let tx = 0, ty = 0, x = 0, y = 0, raf = 0, last = 0, visible = true, rect = scene.getBoundingClientRect();
    const frame = (t) => {
      const dt = last ? Math.min((t - last) / 1000, .05) : 1 / 60; last = t;
      const k = 1 - Math.exp(-4.5 * dt);
      x += (tx - x) * k; y += (ty - y) * k;
      for (const { el, d } of layers) el.style.transform = `translate3d(${(x * d * shift).toFixed(2)}px, ${(y * d * shift).toFixed(2)}px, 0)`;
      if (!visible || (Math.abs(tx - x) < .0005 && Math.abs(ty - y) < .0005)) { raf = 0; last = 0; return; }
      raf = requestAnimationFrame(frame);
    };
    const wake = () => { if (!raf && visible) raf = requestAnimationFrame(frame); };
    scene.addEventListener('pointermove', (e) => {
      tx = clamp(((e.clientX - rect.left) / rect.width) * 2 - 1, -1, 1); ty = clamp(((e.clientY - rect.top) / rect.height) * 2 - 1, -1, 1); wake();
    }, { passive: true });
    scene.addEventListener('pointerleave', () => { tx = 0; ty = 0; wake(); });
    const measure = () => { rect = scene.getBoundingClientRect(); };
    addEventListener('resize', measure, { passive: true }); addEventListener('scroll', measure, { passive: true });
    new IntersectionObserver((es) => { visible = es[es.length - 1].isIntersecting; if (visible) { measure(); wake(); } }).observe(scene);
  });

  /* ---------------------------------------------------------- notification stack: in → 0 → 1 → 2 → out, every 4.2s */
  $$('.ln-notes').forEach((stack) => {
    const notes = $$('.ln-note', stack); if (notes.length < 2) return;
    let head = 0;
    const place = () => notes.forEach((n, i) => {
      const pos = (i - head + notes.length) % notes.length;
      n.dataset.pos = pos < 3 ? String(pos) : 'out';
      n.setAttribute('aria-hidden', pos === 0 ? 'false' : 'true');
    });
    place();
    if (reduce) return;
    let timer = 0;
    /* in → 0 → 1 → 2 → out. The next card is parked at "in" with no transition first, so it never flies through the stack. */
    const tick = () => {
      const next = notes[(head - 1 + notes.length) % notes.length];
      next.style.transition = 'none'; next.dataset.pos = 'in'; void next.offsetWidth; next.style.transition = '';
      head = (head - 1 + notes.length) % notes.length;
      requestAnimationFrame(place);
    };
    new IntersectionObserver((es) => { clearInterval(timer); if (es[es.length - 1].isIntersecting) timer = setInterval(tick, 4200); }).observe(stack);
  });

  /* ---------------------------------------------------------- spinner verbs */
  $$('[data-verbs]').forEach((host) => {
    const word = host.querySelector('.ln-verb-word'); if (!word) return;
    let i = Math.floor(Math.random() * VERBS.length);
    word.textContent = `${VERBS[i]}…`;
    if (reduce) return;
    let timer = 0;
    const next = () => {
      word.classList.add('is-out');
      setTimeout(() => {
        i = (i + 1) % VERBS.length; word.textContent = `${VERBS[i]}…`;
        word.classList.remove('is-out'); word.classList.add('is-in'); void word.offsetWidth; word.classList.remove('is-in');
      }, 260);
    };
    new IntersectionObserver((es) => { clearInterval(timer); if (es[es.length - 1].isIntersecting) timer = setInterval(next, 2200); }).observe(host);
  });

  /* ---------------------------------------------------------- terminal: commands type themselves when in view */
  $$('[data-term]').forEach((term) => {
    const body = term.querySelector('.ln-term-body');
    const lines = $$('.ln-term-line', term);
    if (!lines.length) return;
    const cmds = lines.map((l) => { const c = l.querySelector('.ln-term-cmd'); return c ? { el: c, text: c.textContent } : null; });
    const speed = parseFloat(term.dataset.speed || '34');
    const caret = document.createElement('span'); caret.className = 'ln-term-caret'; caret.setAttribute('aria-hidden', 'true');
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    let run = 0, visible = false, wake = null, played = false;
    const gate = async (id) => { while (!visible && id === run) await new Promise((r) => { wake = r; }); return id === run; };
    const finish = () => {
      lines.forEach((l, i) => { l.classList.remove('is-pending'); if (cmds[i]) cmds[i].el.textContent = cmds[i].text; });
      (lines[lines.length - 1].querySelector('.ln-term-cmd') || lines[lines.length - 1]).after(caret);
      body?.removeAttribute('aria-busy');
    };
    const play = async () => {
      const id = ++run; played = true;
      if (reduce) { finish(); return; }
      body?.setAttribute('aria-busy', 'true');
      lines.forEach((l, i) => { l.classList.add('is-pending'); if (cmds[i]) cmds[i].el.textContent = ''; });
      for (let i = 0; i < lines.length; i++) {
        if (!(await gate(id))) return;
        await sleep(parseFloat(lines[i].dataset.delay || (cmds[i] ? '420' : '110')));
        if (id !== run) return;
        lines[i].classList.remove('is-pending');
        if (cmds[i]) {
          cmds[i].el.after(caret);
          for (const ch of cmds[i].text) {
            if (!(await gate(id))) return;
            cmds[i].el.textContent += ch;
            await sleep(speed + Math.random() * speed * .6);
          }
          await sleep(260);
        } else lines[i].after(caret);
      }
      if (id === run) finish();
    };
    new IntersectionObserver((es) => {
      visible = es[es.length - 1].isIntersecting;
      if (visible) { if (!played) play(); wake?.(); wake = null; }
    }, { threshold: .35 }).observe(term);
    term.querySelector('[data-term-replay]')?.addEventListener('click', () => { visible = true; play(); });
  });

  /* ---------------------------------------------------------- count up */
  const countIO = new IntersectionObserver((es) => es.forEach((e) => {
    if (!e.isIntersecting) return; countIO.unobserve(e.target);
    const el = e.target, to = parseFloat(el.dataset.count), dec = (el.dataset.count.split('.')[1] || '').length;
    const fmt = (v) => v.toLocaleString('en-US', { minimumFractionDigits: dec, maximumFractionDigits: dec });
    if (reduce) { el.textContent = fmt(to); return; }
    const t0 = performance.now(), dur = 1300;
    const step = (t) => { const p = Math.min(1, (t - t0) / dur), e2 = 1 - Math.pow(1 - p, 4); el.textContent = fmt(to * e2); if (p < 1) requestAnimationFrame(step); };
    requestAnimationFrame(step);
  }), { threshold: .6 });
  $$('[data-count]').forEach((el) => countIO.observe(el));

  /* ---------------------------------------------------------- copy + toast */
  /* the live region exists (empty) from the start, so screen readers announce the first message too */
  const toast = document.createElement('div'); toast.className = 'ln-toast'; toast.setAttribute('role', 'status');
  toast.innerHTML = '<svg class="ln-i is-sm" viewBox="0 0 24 24" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" d="m4.5 12.5 4.8 4.8L19.5 7"/></svg><span></span>';
  document.body.append(toast);
  let toastTimer = 0;
  const say = (msg) => {
    toast.querySelector('span').textContent = msg; toast.classList.add('is-on');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.classList.remove('is-on'), 2200);
  };
  window.LN.say = say;
  document.addEventListener('click', async (e) => {
    const el = e.target.closest('[data-copy]'); if (!el) return;
    const text = el.dataset.copy;
    try { await navigator.clipboard.writeText(text); say(text.length <= 24 ? `Copied ${text}` : 'Copied'); } /* long payloads are never echoed */
    catch (err) { console.error('[ln] copy failed', err); say('Copy blocked by the browser. Select the text instead.'); }
  });

  /* ---------------------------------------------------------- curtain page transition */
  const curtain = () => {
    let c = document.querySelector('.ln-curtain');
    if (!c) {
      c = document.createElement('div'); c.className = 'ln-curtain'; c.setAttribute('aria-hidden', 'true');
      c.innerHTML = '<span class="ln-mark"></span>';
      document.body.append(c);
    }
    return c;
  };
  window.LN.curtain = (then) => {
    if (reduce) { then?.(); return; }
    const c = curtain(); c.className = 'ln-curtain'; void c.offsetWidth; c.classList.add('is-cover');
    setTimeout(() => { then?.(); c.className = 'ln-curtain is-lift'; setTimeout(() => { c.className = 'ln-curtain'; }, 900); }, 760);
  };
  document.addEventListener('click', (e) => {
    const a = e.target.closest('[data-curtain]'); if (!a || e.metaKey || e.ctrlKey || e.shiftKey) return;
    e.preventDefault();
    const href = a.getAttribute('href');
    window.LN.curtain(() => { if (href && href !== '#') location.href = href; });
  });
})();
