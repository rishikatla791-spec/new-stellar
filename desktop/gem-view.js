/* Draws a stone (gem.js) on a canvas and brings it to life: drifting, tumbling, coming apart.
   new VormirGem(canvas, pixelsPerSize), then set(state) and, every frame, step(dt) and draw(). */
(function () {
  "use strict";

  const G = window.VormirGemParts;
  const { STONES, MOODS, FACETS, PIECES, CAMERA, clamp, qmul, qnorm, qturn, qmat, mmul, back } = G;

  // The finished picture: the stone sharpened from a bigger one, with light spilling round it
  // and small stars on the brightest glints.
  const FINISH = `#version 300 es
  precision highp float;
  uniform sampler2D uStone;
  uniform vec2 uCanvas, uShift;
  uniform float uLod, uHalo, uZoom;
  uniform vec3 uGlow;
  out vec4 pixel;
  vec3 spark(vec2 at) { vec3 c = textureLod(uStone, at, uLod + .6).rgb; return c * smoothstep(.86, 1., min(c.r, min(c.g, c.b)) * .5 + max(c.r, max(c.g, c.b)) * .5); }
  void main() {
    vec2 at = gl_FragCoord.xy / uCanvas, px = 1. / uCanvas;
    vec4 s = textureLod(uStone, at, uLod);
    vec3 spill = textureLod(uStone, at, uLod + 2.).rgb * .10 + textureLod(uStone, at, uLod + 3.2).rgb * .16 + textureLod(uStone, at, uLod + 4.3).rgb * .20;
    vec3 star = vec3(0.);
    for (int i = 1; i <= 7; i++) {
      float f = float(i), w = exp(-f * .55) * .42;
      star += w * (spark(at + px * vec2(f, f) * 1.5) + spark(at - px * vec2(f, f) * 1.5) + spark(at + px * vec2(f, -f) * 1.5) + spark(at - px * vec2(f, -f) * 1.5));
    }
    vec2 p = (at * 2. - 1.) / uZoom - uShift;
    vec3 halo = uGlow * uHalo * exp(-dot(p, p) * 1.15) * .5;
    float rim = 1. - smoothstep(.45, 1., length(at * 2. - 1.));      // never cut off by the window's edge
    vec3 air = (spill * 1.1 + halo) * rim;
    vec3 c = s.rgb + air * (1. - s.a * .72) + star * rim;
    pixel = vec4(min(c, 1.), clamp(max(s.a, max(c.r, max(c.g, c.b))), 0., 1.));
  }`;

  // A soft cloud that repeats on every side; the shader reads its veins and wear from it.
  function cloud() {
    const N = 32, r = G.dice(5), out = new Uint8Array(N ** 3), grids = [8, 16].map((n) => ({ n, v: Float32Array.from({ length: n ** 3 }, r) }));
    const ease = (t) => t * t * (3 - 2 * t);
    const read = ({ n, v }, x, y, z) => {
      const i = [x, y, z].map((c) => c / N * n), a = i.map(Math.floor), f = i.map((c, k) => ease(c - a[k]));
      let sum = 0;
      for (let k = 0; k < 8; k++) {
        const b = [k & 1, k >> 1 & 1, k >> 2], w = b.reduce((m, on, d) => m * (on ? f[d] : 1 - f[d]), 1);
        sum += w * v[((a[0] + b[0]) % n) + ((a[1] + b[1]) % n) * n + ((a[2] + b[2]) % n) * n * n];
      }
      return sum;
    };
    for (let z = 0; z < N; z++) for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const v = read(grids[0], x, y, z) * 0.7 + read(grids[1], x, y, z) * 0.3;
      out[x + y * N + z * N * N] = clamp((v - 0.5) * 1.5 + 0.5, 0, 1) * 255;
    }
    return { size: N, data: out };
  }

  function program(gl, fragment) {
    const p = gl.createProgram();
    for (const [type, source] of [[gl.VERTEX_SHADER, G.VERTEX], [gl.FRAGMENT_SHADER, fragment]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, source);
      gl.compileShader(s);
      if (!gl.getShaderParameter(s, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(`Stone shader: ${gl.getShaderInfoLog(s)}`);
      gl.attachShader(p, s);
    }
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(`Stone shader: ${gl.getProgramInfoLog(p)}`);
    const at = {};
    for (let i = 0; i < gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); i++) {
      const { name } = gl.getActiveUniform(p, i);
      at[name.replace("[0]", "")] = gl.getUniformLocation(p, name);
    }
    return { p, at };
  }

  const PIECE_HEART = G.AWAY.map((v) => v.map((c) => c * 0.4));
  const SOFTEN = [1.5, 1.2, 1];          // the stone is drawn this much bigger, then shrunk: smooth edges
  const SHAPES = Object.fromEntries(Object.entries(STONES).map(([name, s]) => [name, G.facets(s)]));

  class VormirGem {
    constructor(canvas, scale) {
      this.canvas = canvas;
      this.scale = scale;              // CSS pixels for half the stone's height
      this.soft = 0;
      this.state = "ready";
      this.q = qnorm([0.12, 0.2, 0.06, 1]);
      this.w = [0, 0.6, 0];            // turning, radians a second
      this.apart = { x: 0, v: 0 };
      this.size = { x: 1, v: 0, to: 1 };
      this.flash = 0;
      this.life = MOODS.ready.life;
      this.float = 1;
      this.push = [0, 0, 0];           // extra turning asked for from outside (rolling)
      this.rest = 0;                   // 0 drifts freely, 1 stands upright and still
      this.morph = 1;
      this.shape = Float32Array.from(SHAPES.ready);
      this.from = this.shape;
      this.look = this._look("ready");
      this.lookFrom = this.look;
      this.shift = [0, 0];
      this._start();
      canvas.addEventListener("webglcontextlost", (e) => { e.preventDefault(); this.gl = null; });
      canvas.addEventListener("webglcontextrestored", () => this._start());
    }
    _look(name) { const s = STONES[name]; return { glass: s.glass, glow: s.glow, vein: s.vein }; }

    _start() {
      const gl = this.canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, powerPreference: "low-power" });
      if (!gl) throw new Error("This PC's graphics can't draw the stone");
      this.light = program(gl, G.LIGHT);
      this.finish = program(gl, FINISH);
      const { size, data } = cloud();
      this.noise = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_3D, this.noise);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage3D(gl.TEXTURE_3D, 0, gl.R8, size, size, size, 0, gl.RED, gl.UNSIGNED_BYTE, data);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_3D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      this.big = gl.createTexture();
      this.frame = gl.createFramebuffer();
      this.bigSize = 0;
      gl.bindVertexArray(gl.createVertexArray());
      this.gl = gl;
    }

    /** A new state: the pieces burst apart, and come back as the next stone. */
    set(state) {
      if (!STONES[state] || state === this.state) return;
      this.state = state;
      this.from = Float32Array.from(this.shape);
      this.lookFrom = this.look;
      this.morph = 0;
      this.apart.v += 7.5;
      this.flash = Math.max(this.flash, 0.55);
      this.w = this.w.map((v, i) => v + [0.6, 2.6, -0.5][i]);
    }
    /** A blow: it lights up and its pieces jump a little. */
    hit(force) {
      this.flash = Math.max(this.flash, force);
      this.apart.v += force * 3.4;
    }

    /** dt: seconds since the last step. seconds: the time now. */
    step(dt, seconds) {
      const mood = MOODS[this.state], t = seconds;
      this.time = seconds;
      // Turning: the axis itself wanders, so it tumbles instead of spinning on a pole.
      const free = 1 - this.rest, axis = [0.62 * Math.sin(t * 0.43) + 0.3 * Math.sin(t * 1.07), 1, 0.55 * Math.cos(t * 0.37) + 0.22 * Math.sin(t * 0.81)];
      const spin = mood.spin * (0.78 + 0.22 * Math.sin(t * 0.9)) * (0.45 + 0.55 * free);
      const ease = 1 - Math.exp(-dt / 0.55);
      this.w = this.w.map((v, i) => v + (axis[i] * spin * (i === 1 ? 1 : free) - v) * ease);
      const turn = this.w.map((v, i) => v + this.push[i]), speed = Math.hypot(...turn);
      if (speed > 1e-5) this.q = qnorm(qmul(qturn(turn.map((v) => v / speed), speed * dt), this.q));
      if (this.rest > 0) {             // upright again, keeping the way it faces
        const m = qmat(this.q), up = [m[1], m[4], m[7]], lean = [up[2], 0, -up[0]], l = Math.hypot(...lean);
        const angle = Math.atan2(l, up[1]);
        if (l > 1e-4) this.q = qnorm(qmul(qturn([-lean[0] / l, 0, -lean[2] / l], angle * this.rest * (1 - Math.exp(-dt / 0.13))), this.q));
      }

      // The pieces: one spring. Coming home hard, they strike and light up.
      const to = this.morph < 0.45 ? 0.75 : mood.apart + mood.breath * Math.sin(t * 1.9) * (mood.apart ? 1 : 0);
      const a = this.apart;
      for (let k = 0, h = dt / 3; k < 3; k++) {
        a.v += ((to * (1 - this.rest * 0.75) - a.x) * 85 - a.v * 10.5) * h;
        a.x += a.v * h;
        if (a.x < 0) { if (a.v < -0.8) this.flash = Math.max(this.flash, Math.min(0.9, -a.v * 0.2)); a.x = 0; a.v *= -0.28; }
        this.size.v += ((this.size.to - this.size.x) * 190 - this.size.v * 19) * h;
        this.size.x += this.size.v * h;
      }
      this.flash *= Math.exp(-dt / 0.16);
      this.life += (mood.life - this.life) * (1 - Math.exp(-dt / 0.4));
      this.float += (mood.float * free - this.float) * (1 - Math.exp(-dt / 0.35));

      // The shape and colour turn into the next stone's while it is apart.
      if (this.morph < 1) {
        this.morph = Math.min(1, this.morph + dt / 0.62);
        const m = this.morph, k = m * m * (3 - 2 * m), next = SHAPES[this.state], look = this._look(this.state);
        this.shape = this.shape.map((_v, i) => this.from[i] + (next[i] - this.from[i]) * k);
        for (let i = 0; i < FACETS * 4; i += 4) {
          const l = Math.hypot(this.shape[i], this.shape[i + 1], this.shape[i + 2]) || 1;
          for (let c = 0; c < 4; c++) this.shape[i + c] /= l;
        }
        this.look = Object.fromEntries(Object.entries(look).map(([key, v]) => [key, v.map((c, i) => this.lookFrom[key][i] + (c - this.lookFrom[key][i]) * k)]));
      }
      const f = this.float;
      this.shift = [0.075 * f * Math.sin(t * 0.71), 0.10 * f * Math.sin(t * 1.13) + 0.03 * f * Math.sin(t * 2.3)];
      this.near = 1 + 0.045 * f * Math.sin(t * 0.59);
    }

    // Where the eye is and how the light turns, for each piece.
    _pieces() {
      const R = qmat(this.q), whole = this.apart.x < 0.004, n = whole ? 1 : PIECES, turns = [], eyes = [];
      const eye = back(R, [0, 0, CAMERA]);
      for (let c = 0; c < n; c++) {
        const far = whole ? 0 : this.apart.x * (1 + 0.16 * Math.sin(this.time * 1.7 + c * 1.6));
        const Q = qmat(whole ? [0, 0, 0, 1] : qturn(G.AWAY[c], this.apart.x * 0.9 * Math.sin(this.time * 0.8 + c * 2.1)));
        const h = whole ? [0, 0, 0] : PIECE_HEART[c];
        turns.push(...mmul(R, Q));
        const e = back(Q, eye.map((v, i) => v - h[i] - G.AWAY[c][i] * far));
        eyes.push(e[0] + h[0], e[1] + h[1], e[2] + h[2]);
      }
      return { n, turns, eyes };
    }

    draw() {
      const gl = this.gl;
      if (!gl) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2), css = this.canvas.clientWidth, soft = SOFTEN[this.soft];
      const side = Math.max(1, Math.round(css * dpr)), big = Math.round(side * soft);
      if (this.canvas.width !== side) { this.canvas.width = side; this.canvas.height = side; }
      gl.disable(gl.BLEND);
      if (this.bigSize !== big) {
        this.bigSize = big;
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, this.big);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, big, big, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, this.big, 0);
      }
      const zoom = this.scale * Math.max(0.02, this.size.x) * this.near / (css / 2), { n, turns, eyes } = this._pieces(), L = this.light.at, F = this.finish.at, k = this.look;

      gl.bindFramebuffer(gl.FRAMEBUFFER, this.frame);
      gl.viewport(0, 0, big, big);
      gl.useProgram(this.light.p);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_3D, this.noise);
      gl.uniform1i(L.uNoise, 1);
      gl.uniform4fv(L.uFacet, this.shape);
      gl.uniform3fv(L.uCut, G.CUTS.flat());
      gl.uniform2fv(L.uSide, G.SIDES.flat());
      gl.uniformMatrix3fv(L.uTurn, false, turns);      // rows read as columns: turned the other way, as needed
      gl.uniform3fv(L.uEye, eyes);
      gl.uniform1i(L.uPieces, n);
      gl.uniform3fv(L.uGlass, k.glass);
      gl.uniform3fv(L.uGlow, k.glow);
      gl.uniform3fv(L.uVein, k.vein);
      gl.uniform2fv(L.uShift, this.shift);
      gl.uniform1f(L.uPixels, big);
      gl.uniform1f(L.uZoom, zoom);
      gl.uniform1f(L.uTime, this.time % 1000);
      gl.uniform1f(L.uLife, this.life);
      gl.uniform1f(L.uApart, this.apart.x);
      gl.uniform1f(L.uFlash, this.flash);
      gl.drawArrays(gl.TRIANGLES, 0, 3);

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, side, side);
      gl.useProgram(this.finish.p);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.big);
      gl.generateMipmap(gl.TEXTURE_2D);
      gl.uniform1i(F.uStone, 0);
      gl.uniform2f(F.uCanvas, side, side);
      gl.uniform2fv(F.uShift, this.shift);
      gl.uniform1f(F.uLod, Math.log2(soft));
      gl.uniform1f(F.uZoom, zoom);
      gl.uniform1f(F.uHalo, (0.35 + 0.3 * this.life + 0.8 * this.flash) * Math.min(1, this.size.x));
      gl.uniform3fv(F.uGlow, k.glow);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
  }

  /* An even beat: every screen frame up to about 90 a second, and on faster screens every
     second or third one. Uneven steps are what makes motion stutter. While nothing happens
     (calm) it takes fewer, to keep the PC cool. Too slow for this PC: a softer picture. */
  const clock = () => performance.now() / 1000;
  function beat(gem, tick) {
    let last = 0, gap = 1000 / 60, count = 0, late = 0, running = false, calm = false;
    const frame = (now) => {
      if (!running) return;
      requestAnimationFrame(frame);
      const dt = now - last;
      if (dt > 0 && dt < 60) gap += (dt - gap) * 0.06;
      last = now;
      const every = Math.max(1, Math.round((calm ? 1000 / 50 : 1000 / 75) / gap));
      count += 1;
      if (count % every) return;
      const step = Math.min(0.05, (now - (frame.at || now - gap)) / 1000);
      frame.at = now;
      late = gap > 24 ? late + 1 : Math.max(0, late - 1);
      if (late > 90 && gem && gem.soft < SOFTEN.length - 1) { gem.soft += 1; late = 0; }
      tick(step, clock());
    };
    return {
      start() { if (running) return; running = true; last = performance.now(); frame.at = 0; requestAnimationFrame(frame); },
      stop() { running = false; },
      set calm(on) { calm = on; },
    };
  }

  window.VormirGem = VormirGem;
  window.VormirBeat = beat;
})();
