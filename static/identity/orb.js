/* Rishi's 3D orb (2026-11-27). Vanilla, zero dependencies. Pairs with orb.css.
 *
 *   <div class="ln-orb3d" data-orb></div>            soft (default)
 *   <div class="ln-orb3d" data-orb="night"></div>    his darks: core #04037A / #02024A, rim lit by the soft colours
 *   <div class="ln-orb3d" data-orb data-orb-still>   one static frame (also automatic under reduced motion)
 *   .no-webgl on the orb or any ancestor              keep the CSS sphere, no WebGL
 *
 * One transparent canvas per orb, one full-screen-triangle fragment shader: an analytic sphere with a wrapped key
 * light from the top left, a crisp specular, a fresnel rim in the soft colours, a faint iridescent sheen, ambient
 * occlusion at the bottom, a contact shadow, and a slow 3D value-noise flow (3 octaves, domain-warped) swirling
 * inside the sphere. Premultiplied alpha, so no dark fringe on the light page.
 * Each orb runs its own rAF loop only while on screen and while the tab is visible.
 * API: window.LnOrb.mount(el), .unmount(el), .scan(root = document). Auto-scans [data-orb] on load. */
(() => {
  'use strict';

  const DPR_CAP = 2;
  const BLEED = 0.2;                    // canvas spills 20% past the box on every side (shadow, glow)
  const SCALE = 1 + 2 * BLEED;          // canvas size / sphere diameter
  const POINTER_EASE = 5;               // 1/s, frame-rate independent
  const POINTER_REACH = 420;            // px beyond the orb's radius where the pointer reaches full tilt
  const MAX_DT = 0.1;                   // s, clamp after a stall
  const GL_OPTS = { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false, powerPreference: 'low-power' };

  const PALETTES = {
    soft:  { deep: '#5639B1', mid: '#8F7FED', light: '#E4E2FE', flowA: '#7359DB', flowB: '#F6F6FF', rim: '#DFDDFE', edge: '#361F77', shadow: '#361F77', halo: '#A79DF8', ice: '#A8CFF7', rose: '#F7A8D8', amt: [0.62, 0.42, 0.20] },
    night: { deep: '#01011A', mid: '#02024A', light: '#04037A', flowA: '#5639B1', flowB: '#8F7FED', rim: '#BAB4FB', edge: '#01011A', shadow: '#02024A', halo: '#8F7FED', ice: '#A8CFF7', rose: '#F7A8D8', amt: [0.7, 0.48, 0.22] },
  };

  const VERT = 'attribute vec2 aPos; void main() { gl_Position = vec4(aPos, 0.0, 1.0); }';

  const FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
uniform vec2 uRes; uniform float uTime; uniform vec2 uPtr; uniform float uScale;
uniform vec3 uDeep, uMid, uLight, uFlowA, uFlowB, uRim, uEdge, uShadow, uHalo, uIce, uRose;
uniform vec3 uAmt; // x flow strength, y shadow alpha, z halo alpha

float hash(vec3 p) { p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float vnoise(vec3 x) {
  vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1., 0., 0.)), f.x), mix(hash(i + vec3(0., 1., 0.)), hash(i + vec3(1., 1., 0.)), f.x), f.y),
             mix(mix(hash(i + vec3(0., 0., 1.)), hash(i + vec3(1., 0., 1.)), f.x), mix(hash(i + vec3(0., 1., 1.)), hash(i + vec3(1., 1., 1.)), f.x), f.y), f.z);
}
float fbm(vec3 p) { float s = 0., a = .5; for (int i = 0; i < 3; i++) { s += a * vnoise(p); p = p * 2.03 + 17.17; a *= .5; } return s / .875; }
mat3 rotY(float a) { float c = cos(a), s = sin(a); return mat3(c, 0., -s, 0., 1., 0., s, 0., c); }
mat3 rotX(float a) { float c = cos(a), s = sin(a); return mat3(1., 0., 0., 0., c, s, 0., -s, c); }
vec3 toSrgb(vec3 c) { return pow(clamp(c, 0., 1.), vec3(1. / 2.2)); }

vec4 ground(vec2 p, float r) {
  vec2 s1 = (p - vec2(.10, -1.02)) / vec2(.62, .085);
  vec2 s2 = (p - vec2(.12, -.99)) / vec2(.82, .2);
  // window: everything reaches exactly zero before the canvas edge, so the canvas box never shows
  vec2 e = smoothstep(uScale * .97, uScale * .72, abs(p));
  float win = e.x * e.y;
  float sh = clamp(exp(-dot(s1, s1)) * .8 + exp(-dot(s2, s2)) * .38, 0., 1.) * uAmt.y * win;
  float ha = exp(-max(r - 1., 0.) * 13.) * smoothstep(.96, 1., r) * smoothstep(uScale * .95, 1.08, r) * uAmt.z;
  return vec4(toSrgb(uShadow) * sh + toSrgb(uHalo) * ha * (1. - sh), sh + ha * (1. - sh));
}

void main() {
  vec2 p = (gl_FragCoord.xy / uRes * 2. - 1.) * uScale;
  float px = 2. * uScale / uRes.x;
  float r = length(p);
  vec4 bg = ground(p, r);
  float cov = 1. - smoothstep(1. - 1.6 * px, 1., r);
  if (cov <= 0.) { gl_FragColor = bg; return; }

  vec2 pp = p * min(1., .9995 / max(r, 1e-4));
  float z = sqrt(max(1. - dot(pp, pp), 0.));
  vec3 n = vec3(pp, z);
  vec3 L = normalize(vec3(-.58 + uPtr.x * .5, .62 + uPtr.y * .4, .6));
  float ndl = dot(n, L);
  float wrap = clamp(ndl * .5 + .5, 0., 1.);

  // body: wrapped diffuse ramp, deep -> mid -> light
  vec3 col = mix(uDeep, uMid, smoothstep(.08, .62, wrap));
  col = mix(col, uLight, smoothstep(.58, 1., wrap));

  // inner flow: noise sampled inside the sphere, rotating; deeper points shift more with the pointer (parallax)
  float t = uTime;
  vec3 q = vec3(pp * .95 - uPtr * .28 * z, z * .8);
  q = rotY(t * .23) * rotX(.55 + .25 * sin(t * .11)) * q;
  vec2 w = vec2(fbm(q * 1.55 + vec3(0., 0., t * .13)), fbm(q * 1.55 + vec3(4.1, 2.3, -t * .1)));
  float fl = fbm(q * 2.1 + vec3(w * 2.4, t * .06));
  float veil = smoothstep(.44, .8, fl);
  float hollow = smoothstep(.46, .16, fl);
  float thick = smoothstep(0., .75, z);
  col = mix(col, uFlowA * (.55 + .7 * wrap), hollow * uAmt.x * .6 * thick);
  col = mix(col, uFlowB, veil * uAmt.x * .5 * thick * (.3 + .7 * wrap));

  // ambient occlusion toward the ground
  col *= mix(.55, 1., smoothstep(-1., .4, n.y));

  // fresnel: a thin darker edge, then the rim glow in the soft colours, strongest on the shadow side
  float fr = pow(1. - z, 2.4);
  float back = clamp(.6 - ndl * .7, 0., 1.);
  col = mix(col, uEdge, smoothstep(.55, .95, 1. - z) * .18 * (1. - back));
  col = mix(col, uRim, fr * (.35 + .6 * back));

  // faint iridescent sheen near the rim
  float ph = fr * 1.7 + n.x * .35 - n.y * .2 + t * .025;
  col = mix(col, mix(uIce, uRose, .5 + .5 * sin(6.2832 * ph)), fr * .2);

  // specular: crisp core + soft lobe, plus a cool kicker bottom right
  vec3 H = normalize(L + vec3(0., 0., 1.));
  float nh = max(dot(n, H), 0.);
  float spec = pow(nh, 260.) * 1.1 + smoothstep(.9952, .998, nh) * .8 + pow(nh, 16.) * .14;
  float kick = pow(max(dot(n, normalize(vec3(.62, -.58, .52))), 0.), 18.) * .32;
  col += vec3(spec) + kick * uRim;

  gl_FragColor = vec4(toSrgb(col), 1.) * cov + bg * (1. - cov);
}`;

  // ------------------------------------------------------------------ shared state
  const reduceMq = matchMedia('(prefers-reduced-motion: reduce)');
  const fineMq = matchMedia('(hover: hover) and (pointer: fine)');
  const pointer = { x: 0, y: 0, active: false };
  const orbs = new Set();
  let io = null, ro = null, globalsBound = false;

  const hexToLinear = (hex) => {
    const n = parseInt(hex.slice(1), 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => Math.pow(v / 255, 2.2));
  };
  const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));

  // ------------------------------------------------------------------ GL setup
  function compile(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src); gl.compileShader(sh);
    if (gl.getShaderParameter(sh, gl.COMPILE_STATUS) || gl.isContextLost()) return sh;
    console.warn('LnOrb shader:', gl.getShaderInfoLog(sh));
    gl.deleteShader(sh);
    return null;
  }

  function initGL(s) {
    const gl = s.canvas.getContext('webgl', GL_OPTS) || s.canvas.getContext('experimental-webgl', GL_OPTS);
    if (!gl) return false;
    const vs = compile(gl, gl.VERTEX_SHADER, VERT), fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) return false;
    const prog = gl.createProgram();
    gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS) && !gl.isContextLost()) { console.warn('LnOrb link:', gl.getProgramInfoLog(prog)); return false; }
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, 'aPos');
    gl.enableVertexAttribArray(aPos); gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    const u = (name) => gl.getUniformLocation(prog, name);
    s.uni = { res: u('uRes'), time: u('uTime'), ptr: u('uPtr') };
    gl.uniform1f(u('uScale'), SCALE);
    setPalette(gl, u, s.palette);
    gl.clearColor(0, 0, 0, 0);
    s.gl = gl;
    if (s.pxW) gl.viewport(0, 0, s.pxW, s.pxH);
    return true;
  }

  function setPalette(gl, u, pal) {
    const map = { uDeep: 'deep', uMid: 'mid', uLight: 'light', uFlowA: 'flowA', uFlowB: 'flowB', uRim: 'rim', uEdge: 'edge', uShadow: 'shadow', uHalo: 'halo', uIce: 'ice', uRose: 'rose' };
    for (const [uniform, key] of Object.entries(map)) gl.uniform3fv(u(uniform), hexToLinear(pal[key]));
    gl.uniform3fv(u('uAmt'), pal.amt);
  }

  // ------------------------------------------------------------------ frame
  function draw(s) {
    const gl = s.gl;
    if (!gl || s.lost || !s.pxW) return;
    gl.uniform2f(s.uni.res, s.pxW, s.pxH);
    gl.uniform1f(s.uni.time, s.time);
    gl.uniform2f(s.uni.ptr, s.ptr[0], s.ptr[1]);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    if (!s.shown) { s.shown = true; s.el.classList.add('is-gl'); }
  }

  function easePointer(s, dt) {
    let tx = 0, ty = 0;
    if (pointer.active && fineMq.matches) {
      const r = s.el.getBoundingClientRect();
      const reach = r.width * 0.5 + POINTER_REACH;
      tx = clamp((pointer.x - (r.left + r.width / 2)) / reach, -1, 1);
      ty = clamp(-(pointer.y - (r.top + r.height / 2)) / reach, -1, 1);
    }
    const k = 1 - Math.exp(-dt * POINTER_EASE);
    s.ptr = [s.ptr[0] + (tx - s.ptr[0]) * k, s.ptr[1] + (ty - s.ptr[1]) * k];
  }

  const isStill = (s) => reduceMq.matches || s.el.hasAttribute('data-orb-still');
  const canRun = (s) => s.gl && !s.lost && s.visible && !document.hidden && !isStill(s) && s.pxW > 0;

  function tick(s, now) {
    s.raf = 0;
    if (!canRun(s)) return;
    const dt = s.last ? Math.min((now - s.last) / 1000, MAX_DT) : 0;
    s.last = now;
    s.time += dt;
    easePointer(s, dt);
    draw(s);
    s.raf = requestAnimationFrame((n) => tick(s, n));
  }

  function start(s) {
    if (s.raf || !canRun(s)) return;
    s.last = 0;
    s.raf = requestAnimationFrame((n) => tick(s, n));
  }

  function stop(s) {
    if (s.raf) cancelAnimationFrame(s.raf);
    s.raf = 0;
  }

  function refresh(s) {
    stop(s);
    if (isStill(s)) { s.ptr = [0, 0]; draw(s); } else start(s);
  }

  // ------------------------------------------------------------------ size and visibility
  function resize(s, cssW) {
    const dpr = Math.min(window.devicePixelRatio || 1, DPR_CAP);
    const px = Math.max(1, Math.round(cssW * SCALE * dpr));
    if (px === s.pxW) return;
    s.pxW = s.pxH = px;
    s.canvas.width = s.canvas.height = px;
    if (s.gl && !s.lost) { s.gl.viewport(0, 0, px, px); draw(s); }
    refresh(s);
  }

  function bindGlobals() {
    if (globalsBound) return;
    globalsBound = true;
    io = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const s = e.target.__lnOrb;
        if (!s) continue;
        s.visible = e.isIntersecting;
        if (s.visible) refresh(s); else stop(s);
      }
    }, { rootMargin: '80px' });
    ro = new ResizeObserver((entries) => {
      for (const e of entries) {
        const s = e.target.__lnOrb;
        const box = e.contentBoxSize && e.contentBoxSize[0];
        if (s) resize(s, box ? box.inlineSize : e.contentRect.width);
      }
    });
    addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      pointer.x = e.clientX; pointer.y = e.clientY; pointer.active = true;
    }, { passive: true });
    document.addEventListener('mouseout', (e) => { if (!e.relatedTarget) pointer.active = false; });
    document.addEventListener('visibilitychange', () => orbs.forEach(refresh));
    const onMotion = () => orbs.forEach(refresh);
    if (reduceMq.addEventListener) reduceMq.addEventListener('change', onMotion); else reduceMq.addListener(onMotion);
  }

  // ------------------------------------------------------------------ lost context
  function bindContextEvents(s) {
    s.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      s.lost = true; stop(s);
      s.shown = false; s.el.classList.remove('is-gl');   // the CSS sphere shows while the GPU recovers
    });
    s.canvas.addEventListener('webglcontextrestored', () => {
      if (s.dead) return;
      s.lost = false;
      if (initGL(s)) refresh(s); else fallback(s);
    });
  }

  function fallback(s) {
    stop(s);
    s.el.classList.remove('is-gl');
    s.el.classList.add('is-fallback');
  }

  // ------------------------------------------------------------------ public API
  function mount(el) {
    if (!el || el.__lnOrb) return el && el.__lnOrb;
    if (el.closest('.no-webgl')) { el.classList.add('is-fallback'); return null; }
    const variant = el.getAttribute('data-orb');
    const s = {
      el, canvas: document.createElement('canvas'), palette: PALETTES[variant] || PALETTES.soft,
      gl: null, uni: null, lost: false, shown: false, visible: false, raf: 0, last: 0,
      time: 3 + Math.random() * 40, ptr: [0, 0], pxW: 0, pxH: 0,
    };
    s.canvas.setAttribute('aria-hidden', 'true');
    if (!initGL(s)) { el.classList.add('is-fallback'); return null; }
    el.appendChild(s.canvas);
    el.__lnOrb = s;
    orbs.add(s);
    bindGlobals();
    bindContextEvents(s);
    ro.observe(el);
    io.observe(el);
    return s;
  }

  function unmount(el) {
    const s = el && el.__lnOrb;
    if (!s) return;
    s.dead = true;
    stop(s);
    io.unobserve(el); ro.unobserve(el);
    const ext = s.gl && s.gl.getExtension('WEBGL_lose_context');
    if (ext) ext.loseContext();
    s.canvas.remove();
    el.classList.remove('is-gl');
    orbs.delete(s);
    delete el.__lnOrb;
  }

  function scan(root) {
    (root || document).querySelectorAll('[data-orb]').forEach(mount);
  }

  window.LnOrb = { mount, unmount, scan };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => scan());
  else scan();
})();
