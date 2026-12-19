/* Where the stone and the bar are in every frame (bar.html).

   Pressed, the stone

       hop      rises a little, gathering itself        about 120 ms
       fall     drops like a thing with weight          about 170 ms
                and lands: a flash, a ring of light, its pieces jump
       roll     the bar opens out from under it         about 400 ms
                while it rolls to its seat at the left
   and to close
       fold     rolls back as the bar closes behind it  about 250 ms
       rise     floats up to where it was

   It can turn round at any moment: every step starts from where the last one left things. */
(function () {
  "use strict";

  const FLOAT_Y = 56, FLOOR_Y = 92;    // the stone's middle, floating and in the bar (also in desk-bar.js)
  const HOP_Y = 40, HOP_S = 0.12, GRAVITY = 3600;
  const EDGE = 14, HALF = 28;          // clear space beside the bar, and half its height
  const STONE = 39, SEATED = 0.74;     // how big it is drawn, and how much smaller in the bar
  const OPEN = { k: 150, c: 23 }, FOLD = { k: 330, c: 35 }, RISE = { k: 120, c: 15 };
  const AWAY_AFTER = 0.75;             // switched off: the red stone stays this long, then goes

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const still = window.matchMedia("(prefers-reduced-motion: reduce)");

  class VormirStage {
    constructor({ seat, canvas, pill, row, ring }) {
      Object.assign(this, { seat, canvas, pill, row, ring });
      this.phase = "rise";
      this.since = 0;
      this.y = { x: -46, v: 0 };       // it comes in from above the screen
      this.wide = { x: 0, v: 0 };      // 0 a circle round the stone, 1 the whole bar
      this.dip = { x: 0, v: 0 };       // the bar gives a little when the stone lands on it
      this.shade = 0;
      this.brush = [0, 0];
      this.near = false;
      this.quiet = true;
      this.shown = false;
      this.bye = -1;
      this.ring.style.top = `${FLOOR_Y + 8}px`;
      try {
        this.gem = new window.VormirGem(canvas, STONE);
        this.gem.size.x = 0.35;
      } catch {                        // no 3D on this PC: a still picture, which moves and lands all the same
        this.gem = null;
        canvas.classList.add("flat");
      }
      this.beat = window.VormirBeat(this.gem, (dt, seconds) => this._frame(dt, seconds));
    }

    /** On screen or not: nothing is drawn while nobody can see it. It comes in from above. */
    show(on) {
      if (on === this.shown) return;
      this.shown = on;
      if (!on) { this.beat.stop(); return; }
      this._to("rise");
      this.y = { x: -46, v: 0 };
      this.wide = { x: 0, v: 0 };
      this.shade = 0;
      this.beat.start();
    }

    state(name, picture, bye) {
      this.quiet = name !== "thinking" && name !== "acting";
      if (this.gem) this.gem.set(name);
      else this.canvas.style.backgroundImage = `url("assets/helios/stones/${picture}")`;
      if (bye && this.bye < 0) this.bye = 0;
      else if (!bye) this.bye = -1;
    }
    _to(phase) { this.phase = phase; this.since = 0; }
    open(on) {
      const down = this.phase === "roll" || this.phase === "fold";
      if (on) { if (this.phase === "rise") this._to("hop"); else if (down) this._to("roll"); }
      else if (down) this._to("fold");
      else this._to("rise");
      this.row.classList.toggle("shown", on && this.wide.x > 0.5);
    }
    /** The pointer came to the stone, or left it. */
    point(on) {
      if (on && !this.near && this.gem && this.phase === "rise") this.gem.hit(0.3);
      this.near = on;
    }
    /** The pointer brushed over it, in pixels: it turns with the hand. */
    stroke(dx, dy) {
      if (this.phase !== "rise") return;
      this.brush = [clamp(this.brush[0] + dy * 0.09, -9, 9), clamp(this.brush[1] + dx * 0.09, -9, 9)];
    }

    _spring(s, to, { k, c }, dt) {
      for (let i = 0, h = dt / 4; i < 4; i++) { s.v += ((to - s.x) * k - s.v * c) * h; s.x += s.v * h; }
    }
    _land() {
      this._to("roll");
      this.y.x = FLOOR_Y;
      this.dip.v = Math.min(190, this.y.v * 0.28);
      this.y.v = 0;
      if (this.gem) this.gem.hit(0.95);
      this.ring.animate([{ opacity: 0.95, transform: "scale(.25)" }, { opacity: 0, transform: "scale(2.3)" }], { duration: 460, easing: "cubic-bezier(.16, .84, .3, 1)" });
    }
    _move(dt) {
      this.since += dt;
      const y = this.y, rising = this.phase === "rise";
      if (still.matches) {             // no movement: the stone is where it belongs and the bar fades
        if (this.phase === "hop" || this.phase === "fall") this._to("roll");
        if (this.phase === "fold") this._to("rise");
        y.x = this.phase === "roll" ? FLOOR_Y : FLOAT_Y; y.v = 0;
        this.wide.x = this.phase === "roll" ? 1 : 0; this.wide.v = 0;
        return;
      }
      if (rising) this._spring(y, FLOAT_Y, RISE, dt);
      if (this.phase === "hop") {
        this._spring(y, HOP_Y, { k: 420, c: 34 }, dt);
        if (this.since >= HOP_S) this._to("fall");
      } else if (this.phase === "fall") {
        y.v += GRAVITY * dt;
        y.x += y.v * dt;
        if (y.x >= FLOOR_Y) this._land();
      }
      this._spring(this.dip, 0, { k: 420, c: 24 }, dt);
      this._spring(this.wide, this.phase === "roll" ? 1 : 0, this.phase === "roll" ? OPEN : FOLD, dt);
      if (this.phase === "fold" && this.wide.x < 0.03) this._to("rise");
    }

    _frame(dt, seconds) {
      const width = window.innerWidth, middle = width / 2, seat = EDGE + HALF;
      const before = this.x === undefined ? middle : this.x;
      this._move(dt);
      const down = this.phase === "roll" || this.phase === "fold", wide = clamp(this.wide.x, 0, 1.02);
      this.x = middle + (seat - middle) * wide;
      const y = this.y.x + this.dip.x;

      // The bar, always as far to the right of the middle as the stone is to the left.
      this.shade = clamp(this.shade + (down ? dt / 0.07 : -dt / 0.12), 0, 1);
      const left = this.x - HALF;
      this.pill.style.opacity = this.shade;
      this.pill.style.width = `${Math.max(HALF * 2, width - left * 2)}px`;
      this.pill.style.transform = `translate(${left}px, ${FLOOR_Y - HALF + this.dip.x}px)`;
      this.row.style.width = `${width - EDGE * 2}px`;
      this.row.style.transform = `translateX(${EDGE - left}px)`;        // the words stay where they are
      if (this.phase === "roll" && wide > 0.5) this.row.classList.add("shown");
      this.seat.style.transform = `translate(${this.x}px, ${y}px)`;
      this.seat.classList.toggle("down", down);

      const g = this.gem;
      if (this.bye >= 0) this.bye += dt;
      const gone = this.bye > AWAY_AFTER;
      this.seat.style.opacity = gone ? clamp(1 - (this.bye - AWAY_AFTER) / 0.35, 0, 1) : 1;
      this.beat.calm = this.quiet && !this.near && this.since > 1.5 && (!g || g.morph >= 1);
      if (!g) return;
      const brushed = Math.exp(-dt / 0.5);
      this.brush = this.brush.map((v) => v * brushed);
      const roll = still.matches || dt <= 0 ? 0 : -(this.x - before) / dt / (STONE * SEATED);
      g.push = [this.brush[0], this.brush[1], clamp(roll, -40, 40)];
      g.rest = down && Math.abs(roll) < 2 ? 0.4 : 0;
      g.size.to = gone ? 0.02 : down ? SEATED : this.near && this.phase === "rise" ? 1.16 : 1;
      if (gone && this.phase === "rise") g.apart.v += dt * 60;          // it goes to pieces
      if (still.matches) dt = 0;
      g.step(dt, still.matches ? 3 : seconds);
      g.draw();
    }
  }
  window.VormirStage = VormirStage;
})();
