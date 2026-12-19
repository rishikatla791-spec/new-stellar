/* The stone at the top of the screen: one at a time, turning, for what Helios is doing.

   Each stone is a sheet of 72 pictures of one full turn (assets/helios/stones/*.webp), 5
   degrees apart. Two neighbouring pictures are mixed for the angles between them, so it
   turns smoothly at any speed without any 3D work. Every state moves in its own way, and
   a new state spins the old stone away into a flash the next one comes out of.
   Calm states draw 30 times a second, the others 60; hidden, nothing is drawn. */
(function () {
  "use strict";

  const vx = window.vxBar;
  const canvas = document.getElementById("view"), ctx = canvas.getContext("2d");
  const mix = document.createElement("canvas"), mixCtx = mix.getContext("2d");
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");

  const FRAMES = 72, COLS = 9, CELL = 128;           // the sheets
  const SIZE = 60;                                   // the stone, in CSS pixels
  const SWAP_MS = 520, RING_MS = 750, HOLD_MS = 140; // HOLD: a state must last this long to get its stone
  const BYE_AFTER_MS = 1050, BYE_MS = 320;
  const TAU = Math.PI * 2;

  // turn: degrees a second. surge: how much that speed swells. orbit: lights circling the stone.
  const MOVES = {
    ready:      { gem: [96, 152, 255],  turn: 30,  surge: 0,   orbit: 0, glow: 0.36, beat: 4.6 },
    thinking:   { gem: [255, 205, 64],  turn: 84,  surge: 0.6, orbit: 2, glow: 0.5,  beat: 2.2 },
    acting:     { gem: [255, 138, 54],  turn: 210, surge: 0.2, orbit: 3, glow: 0.62, beat: 1.1 },
    paused:     { gem: [190, 116, 255], turn: 0,   surge: 0,   orbit: 0, glow: 0.42, beat: 3 },
    completed:  { gem: [46, 222, 128],  turn: 42,  surge: 0,   orbit: 0, glow: 0.6,  beat: 3, kick: 900, ring: true },
    terminated: { gem: [255, 92, 92],   turn: 12,  surge: 0,   orbit: 0, glow: 0.55, beat: 1.6, kick: 420, ring: true },
  };

  /* --- the sheets: read when first needed, then kept --------------------------- */
  const sheets = new Map();                          // file -> bitmap, null while it is read, false if it can't be
  function load(file) {
    if (!file || sheets.has(file)) return;
    sheets.set(file, null);
    const img = new Image();
    img.src = `assets/helios/stones/${file}`;
    img.decode().then(() => createImageBitmap(img)).then((bmp) => sheets.set(file, bmp), () => sheets.set(file, false));
  }

  /* --- what is shown, and what should be ---------------------------------------- */
  let want = null, wantAt = 0;                       // { state, file }
  let shown = null;
  let swap = null;                                   // { at, turned }: the change of stones under way
  let ringAt = -Infinity, byeAt = 0;
  let angle = 0, speed = 0, hover = 0, over = false;
  let last = 0;

  vx.onState((s) => {
    const now = performance.now();
    byeAt = s.bye ? byeAt || now + BYE_AFTER_MS : 0;
    if (!MOVES[s.state] || (want && want.state === s.state)) return;
    want = { state: s.state, file: s.stone };
    wantAt = now;
    load(s.stone);
  });

  function changeStone(now) {
    if (!swap) {
      if (!want || (shown && want.state === shown.state)) return;
      // Steps come and go quickly: a stone that would only flash by is skipped.
      const brief = shown && (want.state === "acting" || want.state === "thinking");
      if (brief && now - wantAt < HOLD_MS) return;
      swap = { at: shown ? now : now - SWAP_MS / 2, turned: false };
    }
    const half = SWAP_MS / 2;
    if (!swap.turned && now - swap.at >= half) {
      if (want.file && !sheets.has(want.file)) load(want.file);
      if (sheets.get(want.file) === null) { swap.at = now - half; return; }   // wait inside the flash
      shown = want;
      swap.turned = true;
      const move = MOVES[shown.state];
      if (move.kick) speed = Math.max(speed, move.kick);
      if (move.ring) ringAt = now;
    }
    if (swap.turned && now - swap.at >= SWAP_MS) swap = null;
  }

  // The stone's size and the flash during a change: away fast, back with a small overshoot.
  function change(now) {
    if (!swap) return { scale: 1, flash: 0 };
    const t = Math.min(1, (now - swap.at) / SWAP_MS);
    if (!swap.turned) return { scale: 1 - Math.min(1, t * 2) ** 2.4, flash: Math.min(1, t * 2) ** 2 };
    const u = t * 2 - 2;                             // -1 to 0
    return { scale: Math.max(0, 1 + 2.4 * u ** 3 + 1.4 * u ** 2), flash: u * u };
  }

  /* --- drawing ------------------------------------------------------------------ */
  const rgba = (c, a) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;
  const pale = (c) => c.map((v) => Math.round(v + (255 - v) * 0.6));

  function halo(x, y, r, colour, alpha) {
    if (alpha <= 0.004 || r <= 0) return;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    g.addColorStop(0, rgba(colour, alpha));
    g.addColorStop(0.45, rgba(colour, alpha * 0.42));
    g.addColorStop(1, rgba(colour, 0));
    ctx.fillStyle = g;
    ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }

  // Lights on a tilted ring round the stone; front says which half is drawn.
  function orbits(now, move, strength, front) {
    if (!move.orbit || strength <= 0) return;
    const turn = now / 1000 * (move.orbit > 2 ? 5.4 : 2.9), light = pale(move.gem);
    ctx.save();
    ctx.rotate(-0.32);
    for (let i = 0; i < move.orbit; i++) for (let k = 0; k < 16; k++) {
      const a = turn + i * TAU / move.orbit - k * 0.085, depth = Math.sin(a);
      if (depth > 0 !== front) continue;
      const fade = (1 - k / 16) ** 1.6;
      ctx.fillStyle = rgba(k ? move.gem : light, strength * fade * (0.62 + 0.38 * depth));
      ctx.beginPath();
      ctx.arc(Math.cos(a) * 34, depth * 11, (0.5 + 1.25 * fade) * (1 + 0.28 * depth), 0, TAU);
      ctx.fill();
    }
    ctx.restore();
  }

  // The stone at this angle, with a light passing over it now and then.
  function stoneAt(deg, now) {
    const sheet = sheets.get(shown.file), side = mix.width;
    const at = ((deg % 360) + 360) % 360 / 360 * FRAMES, i = Math.floor(at) % FRAMES, part = at - Math.floor(at);
    const draw = (n, alpha) => {
      mixCtx.globalAlpha = alpha;
      mixCtx.drawImage(sheet, n % COLS * CELL, Math.floor(n / COLS) * CELL, CELL, CELL, 0, 0, side, side);
    };
    mixCtx.globalCompositeOperation = "source-over";
    mixCtx.clearRect(0, 0, side, side);
    draw(i, 1 - part);
    mixCtx.globalCompositeOperation = "lighter";     // the two add up to exactly one whole stone
    draw((i + 1) % FRAMES, part);
    mixCtx.globalAlpha = 1;
    const sweep = now / 4200 % 1 * 3.2 - 0.6;
    if (sweep < 1.6 && !still.matches) {
      const x = sweep * side, g = mixCtx.createLinearGradient(x - side * 0.2, 0, x + side * 0.2, side * 0.16);
      g.addColorStop(0, "rgba(255,255,255,0)");
      g.addColorStop(0.5, "rgba(255,255,255,0.42)");
      g.addColorStop(1, "rgba(255,255,255,0)");
      mixCtx.globalCompositeOperation = "source-atop";
      mixCtx.fillStyle = g;
      mixCtx.fillRect(0, 0, side, side);
    }
    return mix;
  }

  function fit() {
    const dpr = window.devicePixelRatio || 1, w = Math.round(window.innerWidth * dpr), h = Math.round(window.innerHeight * dpr);
    const side = Math.max(1, Math.round(SIZE * dpr));
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
    if (mix.width !== side) { mix.width = side; mix.height = side; }
    ctx.setTransform(dpr, 0, 0, dpr, w / 2, h / 2);  // drawn from the middle, in CSS pixels
    ctx.clearRect(-w, -h, w * 2, h * 2);
  }

  function paint(now, dt) {
    changeStone(now);
    const move = MOVES[shown ? shown.state : want ? want.state : "ready"];
    const t = now / 1000, quiet = still.matches;
    const { scale, flash } = change(now);
    const bye = byeAt ? Math.min(1, Math.max(0, (now - byeAt) / BYE_MS)) : 0;

    // The speed drifts to where it should be, so the stone has weight: it never jumps or stops dead.
    const surge = 1 + move.surge * Math.sin(t * 1.9);
    const aim = quiet ? 0 : move.turn * surge + hover * 70 + (swap ? 520 : 0) + bye * 900;
    speed += (aim - speed) * (1 - Math.exp(-dt / (swap ? 0.12 : 0.65)));
    if (quiet) speed = 0;
    angle = (angle + speed * dt) % 360;
    hover += ((over ? 1 : 0) - hover) * (1 - Math.exp(-dt / 0.12));

    const beat = 0.5 + 0.5 * Math.sin(t * TAU / move.beat);
    const lean = quiet ? 0 : 0.13 * Math.sin(t * 0.83) + 0.05 * Math.sin(t * 1.9);
    const sway = move.turn || quiet ? 0 : 9 * Math.sin(t * 1.1);       // paused: it hangs there, barely moving
    const bob = quiet ? 0 : Math.sin(t * 1.35) * 1.3;
    const size = scale * (1 - bye) * (1 + 0.09 * hover);
    const there = Math.min(1, size);

    fit();
    halo(0, bob, 41, move.gem, (move.glow * (0.72 + 0.28 * beat) + 0.16 * hover) * there);
    orbits(now, move, quiet ? 0 : there, false);
    if (shown && size > 0.01 && sheets.get(shown.file)) {
      ctx.save();
      ctx.translate(0, bob);
      ctx.rotate(lean);
      ctx.scale(size, size);
      ctx.drawImage(stoneAt(angle + sway, now), -SIZE / 2, -SIZE / 2, SIZE, SIZE);
      ctx.restore();
    }
    orbits(now, move, quiet ? 0 : there, true);
    const burst = Math.max(flash, bye > 0 && bye < 1 ? Math.sin(bye * Math.PI) : 0);
    halo(0, bob, 10 + 24 * burst, pale(move.gem), 0.95 * burst);
    const ring = (now - ringAt) / RING_MS;
    if (ring < 1) {
      ctx.strokeStyle = rgba(move.gem, 0.85 * (1 - ring) ** 1.5);
      ctx.lineWidth = 2.4 * (1 - ring) + 0.4;
      ctx.beginPath();
      ctx.arc(0, 0, 14 + 26 * (1 - (1 - ring) ** 3), 0, TAU);
      ctx.stroke();
    }
    return swap || byeAt || ring < 1 || move.orbit || hover > 0.02 || Math.abs(speed - aim) > 20;
  }

  let lively = true;
  function loop(now) {
    requestAnimationFrame(loop);
    if (now - last < (lively ? 14 : 31)) return;
    const dt = Math.min(0.05, (now - last) / 1000);
    last = now;
    lively = !!paint(now, dt);
  }
  requestAnimationFrame(loop);

  const stone = document.getElementById("stone");
  stone.addEventListener("mouseenter", () => { over = true; vx.hover(true); });
  stone.addEventListener("mouseleave", () => { over = false; vx.hover(false); });
  stone.addEventListener("click", () => vx.press());
})();
