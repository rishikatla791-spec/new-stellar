/* Draws a stone (gem.js) on a canvas and brings it to life: floating, turning, changing.
   new VormirGem(canvas, pixelsPerSize), then set(state) and, every frame, step(dt, seconds)
   and draw(). Everything that moves is a spring or eases, so it can change its mind at any time. */
(function () {
  "use strict";

  const { STONES, MOODS, MOTES, TAIL, ...SHADERS } = window.VormirGemParts;
  const SKINS = window.VormirGemSkins;
  const CHANGE_S = 0.85, DUST_S = 1.25;        // one stone into the next, and blowing away
  const SHARPER = 1.6;                         // drawn this much bigger than shown, for clean edges

  /* --- small maths: quaternions [x, y, z, w] ------------------------------------------ */
  const qmul = (a, b) => [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
  const qnorm = (q) => { const l = Math.hypot(...q) || 1; return q.map((v) => v / l); };
  const qturn = (axis, angle) => { const s = Math.sin(angle / 2); return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)]; };
  const qmat = ([x, y, z, w]) => [            // rows
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
  const ease = (dt, seconds) => 1 - Math.exp(-dt / seconds);

  /* --- the solids ---------------------------------------------------------------------- */
  const AROUND = SKINS.across + 1, ROWS = SKINS.down + 1;
  function ball() {                            // the same points and triangles for every stone
    const way = new Float32Array(AROUND * ROWS * 3), tri = [];
    for (let j = 0, o = 0; j < ROWS; j++) for (let i = 0; i < AROUND; i++) {
      const down = Math.PI * j / SKINS.down, a = Math.PI * 2 * i / SKINS.across;
      way[o++] = Math.sin(down) * Math.sin(a); way[o++] = Math.cos(down); way[o++] = Math.sin(down) * Math.cos(a);
      if (j < SKINS.down && i < SKINS.across) { const k = j * AROUND + i; tri.push(k, k + AROUND, k + 1, k + 1, k + AROUND, k + AROUND + 1); }
    }
    return { way, tri: new Uint16Array(tri) };
  }
  function solid({ points, top }) {
    const raw = new Int16Array(Uint8Array.from(atob(points), (c) => c.charCodeAt(0)).buffer), n = AROUND * ROWS, out = new Float32Array(n * 6);
    const at = (i, j) => { const k = (clampRow(j) * AROUND + (i + SKINS.across) % SKINS.across) * 3; return [raw[k], raw[k + 1], raw[k + 2]].map((v) => v / 32767 * top); };
    for (let j = 0; j < ROWS; j++) for (let i = 0; i < AROUND; i++) {
      const k = (j * AROUND + i) * 6, p = at(i, j), a = at(i + 1, j), b = at(i - 1, j), c = at(i, j + 1), d = at(i, j - 1);
      const u = a.map((v, x) => v - b[x]), v = d.map((q, x) => q - c[x]);
      let m = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
      if (Math.hypot(...m) < 1e-7) m = [0, j < ROWS / 2 ? 1 : -1, 0];
      const l = Math.hypot(...m);
      out.set(p, k); out.set(m.map((q) => q / l), k + 3);
    }
    return out;
  }
  const clampRow = (j) => Math.min(ROWS - 1, Math.max(0, j));

  function program(gl, vertex, fragment) {
    const p = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(`Stone shader: ${gl.getShaderInfoLog(s)}`);
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`Stone shader: ${gl.getProgramInfoLog(p)}`);
    const at = {};
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) { const { name } = gl.getActiveUniform(p, i); at[name] = gl.getUniformLocation(p, name); }
    return { p, at };
  }

  // Every picture, read once; the stone shows when all are here.
  const pictures = Promise.all(Object.entries(SKINS.stones).flatMap(([name, s]) => ["face", "skin"].map(async (part) => {
    const img = new Image();
    img.src = s[part];
    await img.decode();
    return [`${name}/${part}`, img];
  }))).then((all) => new Map(all));
  const solids = Object.fromEntries(Object.entries(SKINS.stones).map(([name, s]) => [name, solid(s)]));

  class VormirGem {
    constructor(canvas, scale) {
      this.canvas = canvas;
      this.scale = scale;                      // CSS pixels for half the stone's size
      this.state = "ready";
      this.from = "ready";                     // the stone it is turning from
      this.wipe = 1;                           // how far it has turned: 1 done
      this.next = null;                        // asked for while it was still turning
      this.q = qnorm([0.1, -0.25, 0.05, 1]);
      this.w = [0, 0.5, 0];
      this.push = [0, 0, 0];                   // extra turning asked for from outside (rolling)
      this.rest = 0;                           // 0 turns freely, 1 shows its face and only sways
      this.size = { x: 1, v: 0, to: 1 };
      this.flash = 0;
      this.dust = 0;
      this.leaving = false;
      this.time = 0;
      Object.assign(this, { life: MOODS.ready.life, drift: 1, motes: 0, rush: 1, pulse: 0, orbit: 0, shift: [0, 0] });
      this._start();
      canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); this.gl = null; });
      canvas.addEventListener("webglcontextrestored", () => this._start());
    }

    _start() {
      const gl = this.canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: true, depth: true, powerPreference: "low-power" });
      if (!gl) throw new Error("This PC's graphics can't draw the stone");
      this.solid = program(gl, SHADERS.SOLID_VERTEX, SHADERS.SOLID);
      this.air = program(gl, SHADERS.AIR_VERTEX, SHADERS.AIR);
      this.mote = program(gl, SHADERS.MOTE_VERTEX, SHADERS.MOTE);
      const { way, tri } = ball();
      const buffer = (kind, bytes) => { const b = gl.createBuffer(); gl.bindBuffer(kind, b); gl.bufferData(kind, bytes, gl.STATIC_DRAW); return b; };
      this.empty = gl.createVertexArray();
      this.mesh = gl.createVertexArray();
      gl.bindVertexArray(this.mesh);
      buffer(gl.ELEMENT_ARRAY_BUFFER, tri);
      this.count = tri.length;
      buffer(gl.ARRAY_BUFFER, way);
      gl.enableVertexAttribArray(4);
      gl.vertexAttribPointer(4, 3, gl.FLOAT, false, 0, 0);
      this.shapes = Object.fromEntries(Object.entries(solids).map(([name, points]) => [name, buffer(gl.ARRAY_BUFFER, points)]));
      this.skins = null;
      pictures.then((all) => {
        if (gl.isContextLost()) return;
        const some = gl.getExtension("EXT_texture_filter_anisotropic"), made = new Map();
        for (const [name, img] of all) {
          const t = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, t);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB8, gl.RGB, gl.UNSIGNED_BYTE, img);
          gl.generateMipmap(gl.TEXTURE_2D);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, name.endsWith("skin") ? gl.REPEAT : gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          if (some) gl.texParameteri(gl.TEXTURE_2D, some.TEXTURE_MAX_ANISOTROPY_EXT, 4);
          made.set(name, t);
        }
        this.skins = made;
      }).catch(() => { this.gl = null; this.failed = true; });
      gl.enable(gl.CULL_FACE);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      this.gl = gl;
    }

    /** A new state: a burning line climbs the stone and leaves the next one behind it. */
    set(state) {
      if (!STONES[state]) return;
      this.leaving = false;
      if (this.wipe < 1) { this.next = state; return; }
      if (state === this.state) return;
      this.from = this.state;
      this.state = state;
      this.wipe = 0;
    }
    /** A blow: it lights up. */
    hit(force) { this.flash = Math.max(this.flash, force); }
    /** It blows away as dust. */
    leave() { this.leaving = true; }
    get busy() { return this.wipe < 1 || this.flash > 0.02 || this.dust > 0; }

    /** dt: seconds since the last step. seconds: the time now. */
    step(dt, seconds) {
      const mood = MOODS[this.state], t = seconds;
      this.time = t;
      if (this.wipe < 1) {
        this.wipe = Math.min(1, this.wipe + dt / CHANGE_S);
        if (this.wipe === 1 && this.next) { const next = this.next; this.next = null; this.set(next); }
      }
      this.dust = this.leaving ? Math.min(1, this.dust + dt / DUST_S) : Math.max(0, this.dust - dt / 0.5);
      const slow = ease(dt, 0.5);
      for (const key of ["life", "drift", "motes", "rush"]) this[key] += (mood[key] - this[key]) * slow;
      this.beat = (this.beat || 1) + (mood.beat - (this.beat || 1)) * slow;
      this.pulse = (this.pulse + this.beat * dt * 1.6) % (Math.PI * 200);
      this.orbit = (this.orbit + this.rush * dt) % (Math.PI * 2000);
      this.flash *= Math.exp(-dt / 0.2);

      // Turning: the axis wanders slowly, it lingers while its face is towards you, and a
      // change of state gives it a full, easing turn.
      const R = qmat(this.q), face = Math.max(0, R[8]), free = 1 - this.rest;
      const lean = [0.55 * Math.sin(t * 0.31) + 0.2 * Math.sin(t * 0.83), 1, 0.4 * Math.sin(t * 0.23 + 1)];
      const spin = mood.spin * (1 - 0.5 * face * face * (mood.spin < 1.5 ? 1 : 0.3)) * free;
      const turning = this.wipe < 1 ? 5.2 * Math.sin(Math.PI * this.wipe) : 0;
      let want = lean.map((v, i) => v * spin + (i === 1 ? turning : 0));
      if (this.rest > 0) {                     // towards its face, swaying
        const sway = qmul(qturn([0, 1, 0], 0.55 * Math.sin(t * 0.8)), qturn([1, 0, 0], 0.16 * Math.sin(t * 0.63)));
        let d = qmul(sway, [-this.q[0], -this.q[1], -this.q[2], this.q[3]]);
        if (d[3] < 0) d = d.map((v) => -v);
        const l = Math.hypot(d[0], d[1], d[2]), angle = 2 * Math.atan2(l, d[3]);
        if (l > 1e-5) want = want.map((v, i) => v + d[i] / l * Math.min(angle * 4.2, 9) * this.rest);
      }
      const follow = ease(dt, this.rest > 0 ? 0.12 : 0.45);
      this.w = this.w.map((v, i) => v + (want[i] - v) * follow);
      const all = this.w.map((v, i) => v + this.push[i]), speed = Math.hypot(...all);
      if (speed > 1e-5) this.q = qnorm(qmul(qturn(all.map((v) => v / speed), speed * dt), this.q));

      for (let k = 0, h = dt / 3; k < 3; k++) {
        this.size.v += ((this.size.to - this.size.x) * 170 - this.size.v * 21) * h;
        this.size.x += this.size.v * h;
      }
      const f = this.drift * free;
      this.shift = [0.05 * f * Math.sin(t * 0.67), 0.11 * f * Math.sin(t * 1.05)];
    }

    draw() {
      const gl = this.gl;
      if (!gl || !this.skins) return;
      const css = this.canvas.clientWidth, dpr = Math.min(window.devicePixelRatio || 1, 2), side = Math.max(1, Math.round(css * dpr * (dpr < 2 ? SHARPER : 1)));
      if (this.canvas.width !== side) { this.canvas.width = side; this.canvas.height = side; }
      const a = STONES[this.from], b = STONES[this.state], w = this.wipe, k = w * w * (3 - 2 * w), show = 1 - this.dust;
      const A = SKINS.stones[a.stone], B = SKINS.stones[b.stone], mix = (x, y) => x.map((v, i) => v + (y[i] - v) * k);
      const glow = mix(a.glow, b.glow), hot = mix(a.hot, b.hot), turn = qmat(this.q);
      const zoom = this.scale * Math.max(0.02, this.size.x) / (css / 2), place = [...this.shift, zoom];
      const light = 0.88 + 0.12 * Math.sin(this.pulse);

      gl.viewport(0, 0, side, side);
      gl.clearColor(0, 0, 0, 0);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.disable(gl.DEPTH_TEST);
      const air = (kind, x, y, half, power) => {
        gl.bindVertexArray(this.empty);
        gl.useProgram(this.air.p);
        gl.uniform4f(this.air.at.uBox, x, y, half, half);
        gl.uniform3fv(this.air.at.uColour, glow);
        gl.uniform3fv(this.air.at.uHot, hot);
        gl.uniform1f(this.air.at.uPower, power);
        gl.uniform1i(this.air.at.uKind, kind);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      };
      const x = this.shift[0] * zoom, y = this.shift[1] * zoom, small = Math.min(1, this.size.x);
      air(0, x, y, Math.min(2.5 * zoom, 1 - Math.max(Math.abs(x), Math.abs(y))), (0.42 + 0.42 * this.life * light + 0.8 * this.flash) * show * small);

      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      const s = this.solid.at;
      gl.bindVertexArray(this.mesh);
      gl.useProgram(this.solid.p);
      [[this.shapes[a.stone], 0], [this.shapes[b.stone], 2]].forEach(([points, at]) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, points);
        for (const i of [0, 1]) { gl.enableVertexAttribArray(at + i); gl.vertexAttribPointer(at + i, 3, gl.FLOAT, false, 24, i * 12); }
      });
      [`${a.stone}/face`, `${a.stone}/skin`, `${b.stone}/face`, `${b.stone}/skin`].forEach((name, i) => {
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, this.skins.get(name));
        gl.uniform1i(s[["uFaceA", "uSkinA", "uFaceB", "uSkinB"][i]], i);
      });
      gl.uniformMatrix3fv(s.uTurn, true, turn);
      gl.uniform3fv(s.uPlace, place);
      gl.uniform1f(s.uMix, k);
      gl.uniform3fv(s.uAtA, A.at); gl.uniform3fv(s.uAtB, B.at);
      gl.uniform3fv(s.uGlowA, a.glow); gl.uniform3fv(s.uGlowB, b.glow);
      gl.uniform3fv(s.uHotA, a.hot); gl.uniform3fv(s.uHotB, b.hot);
      gl.uniform3fv(s.uCoreA, A.hot); gl.uniform3fv(s.uCoreB, B.hot);
      gl.uniform1f(s.uWipe, w);
      gl.uniform1f(s.uTime, this.pulse);
      gl.uniform1f(s.uLife, this.life);
      gl.uniform1f(s.uFlash, this.flash);
      gl.uniform1f(s.uDust, this.dust);
      gl.drawElements(gl.TRIANGLES, this.count, gl.UNSIGNED_SHORT, 0);

      gl.enable(gl.BLEND);
      gl.depthMask(false);
      if (this.motes > 0.01) {
        const m = this.mote.at;
        gl.bindVertexArray(this.empty);
        gl.useProgram(this.mote.p);
        gl.uniform3fv(m.uPlace, place);
        gl.uniform1f(m.uClock, this.orbit);
        gl.uniform1f(m.uShow, this.motes * show);
        gl.uniform1f(m.uSize, side * zoom * 0.135);
        gl.uniform3fv(m.uColour, glow);
        gl.uniform3fv(m.uHot, hot);
        gl.drawArrays(gl.POINTS, 0, MOTES * TAIL);
      }
      gl.depthMask(true);
      gl.disable(gl.DEPTH_TEST);
      // The star on its hottest point, while that side is towards you.
      const core = mix(A.hot, B.hot), row = (i) => turn[i * 3] * core[0] + turn[i * 3 + 1] * core[1] + turn[i * 3 + 2] * core[2];
      const seen = Math.max(0, turn[8]) ** 3, power = seen * (0.12 + 0.34 * this.life * light) + this.flash * 1.1;
      if (power * show > 0.02) {
        const px = (row(0) * 0.9 + this.shift[0]) * zoom, py = (row(1) * 0.9 + this.shift[1]) * zoom;
        air(1, px, py, (1.5 + 1.2 * this.flash) * zoom, Math.min(1.5, power) * show * small);
      }
    }
  }

  /* An even beat. While something happens (fast) it draws every frame the screen shows, up to
     165 a second; otherwise about 80, to keep the PC cool: on a fast screen every second one.
     Never an uneven mix, which is what makes motion stutter. */
  const clock = () => performance.now() / 1000;
  function beat(tick) {
    let last = 0, gap = 1000 / 60, count = 0, running = false, fast = false, took = 0;
    const frame = (now) => {
      if (!running) return;
      requestAnimationFrame(frame);
      const dt = now - last;
      if (dt > 0 && dt < 60) gap += (dt - gap) * 0.06;
      last = now;
      const every = Math.max(1, Math.round((fast ? 1000 / 165 : 1000 / 80) / gap));
      count += 1;
      if (count % every) return;
      const step = Math.min(0.05, (now - (took || now - gap)) / 1000);
      took = now;
      tick(step, clock());
    };
    return {
      start() { if (running) return; running = true; last = performance.now(); took = 0; requestAnimationFrame(frame); },
      stop() { running = false; },
      set fast(on) { fast = on; },
    };
  }

  window.VormirGem = VormirGem;
  window.VormirBeat = beat;
})();
