/* The Helios stone as a real 3D object: shape, light and movement (bar.html).

   A stone is a solid with 30 facets. For every pixel the graphics card follows the light
   into it: part of it reflects, the rest bends, loses colour on its way through, bounces
   inside up to five times and leaves with red, green and blue bent a little differently.
   The lights stay still while the stone moves, so its facets catch them one by one.

   It can come apart along two cuts into four pieces that float around a glowing heart.
   Everything that moves is a spring, so a change can come at any time without a jump. */
(function () {
  "use strict";

  const FACETS = 30, PIECES = 4;
  const TAU = Math.PI * 2;
  const CAMERA = 6.2;                  // how far the eye is, in stone sizes

  /* --- the six stones --------------------------------------------------------------- */
  // size: width and depth for a height of 1. glass: how much of each colour gets through.
  // glow: the light in its heart and veins. seed: its own facets.
  const STONES = {
    ready:      { seed: 11, size: [0.70, 0.56], glass: [0.10, 0.30, 0.92], glow: [0.04, 0.30, 1.00], vein: [0.30, 0.78, 1.00] },
    thinking:   { seed: 23, size: [0.80, 0.60], glass: [1.00, 0.70, 0.06], glow: [1.00, 0.62, 0.05], vein: [1.00, 0.92, 0.50] },
    acting:     { seed: 37, size: [0.76, 0.50], glass: [1.00, 0.30, 0.03], glow: [1.00, 0.30, 0.02], vein: [1.00, 0.74, 0.28] },
    paused:     { seed: 41, size: [0.68, 0.56], glass: [0.50, 0.12, 1.00], glow: [0.56, 0.10, 1.00], vein: [0.95, 0.55, 1.00] },
    completed:  { seed: 59, size: [0.76, 0.52], glass: [0.05, 0.62, 0.22], glow: [0.02, 0.62, 0.16], vein: [0.45, 1.00, 0.52] },
    terminated: { seed: 67, size: [0.74, 0.60], glass: [1.00, 0.06, 0.06], glow: [1.00, 0.06, 0.04], vein: [1.00, 0.50, 0.36] },
  };

  /* How each state moves. spin: radians a second. apart: how far the pieces float, and
     breath: how much that swells. life: the light inside. float: how far it drifts. */
  const MOODS = {
    ready:      { spin: 0.60, apart: 0,    breath: 0,    life: 0.55, float: 1 },
    thinking:   { spin: 1.15, apart: 0.56, breath: 0.16, life: 0.85, float: 0.8 },
    acting:     { spin: 2.70, apart: 0.05, breath: 0.04, life: 1.55, float: 0.45 },
    paused:     { spin: 0.07, apart: 0.62, breath: 0.02, life: 0.50, float: 0.35 },
    completed:  { spin: 0.85, apart: 0,    breath: 0,    life: 1.05, float: 1 },
    terminated: { spin: 0.24, apart: 0.16, breath: 0.02, life: 0.40, float: 0.5 },
  };

  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const unit = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  function dice(seed) {                // the same numbers every time for one seed
    let a = seed * 2654435761 >>> 0;
    return () => {
      a = a + 0x6D2B79F5 >>> 0;
      let t = Math.imul(a ^ a >>> 15, 1 | a);
      t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
      return ((t ^ t >>> 14) >>> 0) / 4294967296;
    };
  }

  // Facets as planes [nx, ny, nz, distance]: five rings of six from tip to tip, each a little off.
  function facets({ seed, size }) {
    const r = dice(seed), out = new Float32Array(FACETS * 4), S = [size[0], 1, size[1]];
    const rings = [[50, 0.80], [23, 0.90], [-3, 0.95], [-27, 0.89], [-53, 0.80]];
    rings.forEach(([lift, far], ring) => {
      for (let k = 0; k < 6; k++) {
        const turn = (k + ring * 0.5 + (r() - 0.5) * 0.62) / 6 * TAU, up = (lift + (r() - 0.5) * 17) * Math.PI / 180;
        const d = far * (1 + (r() - 0.5) * 0.17);
        const n = [Math.cos(up) * Math.cos(turn) / S[0], Math.sin(up) / S[1], Math.cos(up) * Math.sin(turn) / S[2]];
        const l = Math.hypot(...n), i = (ring * 6 + k) * 4;
        out[i] = n[0] / l; out[i + 1] = n[1] / l; out[i + 2] = n[2] / l; out[i + 3] = d / l;
      }
    });
    return out;
  }
  const CUTS = [unit([0.34, 1, 0.22]), unit([1, -0.28, 0.42])];
  const SIDES = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
  const AWAY = SIDES.map(([a, b]) => unit([0, 1, 2].map((i) => CUTS[0][i] * a * 1.1 + CUTS[1][i] * b)));

  /* --- small maths: quaternions [x, y, z, w] and 3x3 matrices (rows) ------------------ */
  const qmul = (a, b) => [
    a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]];
  const qnorm = (q) => { const l = Math.hypot(...q) || 1; return q.map((v) => v / l); };
  const qturn = (axis, angle) => { const s = Math.sin(angle / 2); return [axis[0] * s, axis[1] * s, axis[2] * s, Math.cos(angle / 2)]; };
  const qmat = ([x, y, z, w]) => [
    1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w),
    2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w),
    2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)];
  const mmul = (a, b) => [0, 1, 2].flatMap((r) => [0, 1, 2].map((c) => a[r * 3] * b[c] + a[r * 3 + 1] * b[c + 3] + a[r * 3 + 2] * b[c + 6]));
  const back = (m, v) => [0, 1, 2].map((c) => m[c] * v[0] + m[c + 3] * v[1] + m[c + 6] * v[2]);   // turned the other way

  /* --- the light, per pixel ------------------------------------------------------------ */
  const VERTEX = `#version 300 es
  void main() { vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2); gl_Position = vec4(p * 2. - 1., 0., 1.); }`;

  const LIGHT = `#version 300 es
  precision highp float; precision highp sampler3D;
  uniform vec4 uFacet[${FACETS}];
  uniform vec3 uCut[2];
  uniform mat3 uTurn[${PIECES}];       // from the room to the piece
  uniform vec3 uEye[${PIECES}];        // the eye, seen from the piece
  uniform vec2 uSide[${PIECES}];
  uniform int uPieces;
  uniform vec3 uGlass, uGlow, uVein;
  uniform float uPixels, uZoom, uTime, uLife, uApart, uFlash;
  uniform vec2 uShift;
  uniform sampler3D uNoise;
  out vec4 pixel;
  const float IOR = 1.72;

  // The room: a window high on the left, a strip on the right, a low light behind and three sparks.
  float panel(vec3 d, vec3 at, vec3 up, vec2 size, float soft) {
    float f = dot(d, at); if (f < .05) return 0.;
    vec3 u = normalize(cross(up, at)), v = cross(at, u);
    vec2 q = abs(vec2(dot(d, u), dot(d, v)) / f) - size;
    return (1. - smoothstep(0., soft, q.x)) * (1. - smoothstep(0., soft, q.y));
  }
  // blur: how rough the surface is that the light comes through.
  vec3 room(vec3 d, float blur) {
    vec3 c = mix(vec3(.010, .012, .020), vec3(.12, .15, .22), smoothstep(-.7, 1., d.y));
    vec3 a = normalize(vec3(-.55, .72, .52)), up = vec3(0., 1., 0.);
    vec3 u = normalize(cross(up, a)), v = cross(a, u);
    float win = panel(d, a, up, vec2(.30, .24), .10 + blur), keep = 1. / (1. + blur * 4.);
    vec2 cell = abs(fract(vec2(dot(d, u), dot(d, v)) / max(dot(d, a), .05) * 5.5) - .5);      // many small panes: many small glints
    win *= mix(.25 + .95 * smoothstep(.5, .34, cell.x) * smoothstep(.5, .34, cell.y), .8, min(1., blur * 5.));
    c += vec3(1., .97, .92) * 6.5 * keep * win;
    c += vec3(.78, .88, 1.) * 3.6 * keep * panel(d, normalize(vec3(.92, .12, .30)), up, vec2(.06, .70), .10 + blur);
    c += vec3(1., .86, .76) * 1.3 * keep * panel(d, normalize(vec3(.15, -.55, -.85)), up, vec2(.7, .18), .25 + blur);
    c += vec3(.8, .9, 1.) * 1.7 * keep * panel(d, normalize(vec3(-.35, .5, -.85)), up, vec2(.40, .30), .2 + blur);
    c += 40. * smoothstep(.9960, .9995, dot(d, normalize(vec3(.42, .66, .62))));
    c += 30. * smoothstep(.9960, .9995, dot(d, normalize(vec3(-.78, -.12, .61))));
    c += 26. * smoothstep(.9965, .9996, dot(d, normalize(vec3(.30, -.62, .72))));
    return c;
  }
  float noise(vec3 p) { return texture(uNoise, p).r; }

  vec4 wall(int i, int piece) {        // a facet, or one side of a cut
    if (i < ${FACETS}) return uFacet[i];
    int c = i - ${FACETS};
    return vec4(uCut[c] * uSide[piece][c], 0.);
  }
  bool enter(vec3 o, vec3 d, int piece, int walls, out float t, out int id) {
    float a = -1e9, b = 1e9; id = -1;
    for (int i = 0; i < walls; i++) {
      vec4 w = wall(i, piece);
      float n = dot(d, w.xyz), h = w.w - dot(o, w.xyz);
      if (n < -1e-6) { float s = h / n; if (s > a) { a = s; id = i; } }
      else if (n > 1e-6) b = min(b, h / n);
      else if (h < 0.) return false;
    }
    t = a;
    return a < b && a > 0.;
  }
  float leave(vec3 o, vec3 d, int piece, int walls, out int id) {
    float b = 1e9; id = 0;
    for (int i = 0; i < walls; i++) {
      vec4 w = wall(i, piece);
      float n = dot(d, w.xyz);
      if (n > 1e-5) { float s = (w.w - dot(o, w.xyz)) / n; if (s < b) { b = s; id = i; } }
    }
    return max(b, 0.);
  }
  // The light inside: a heart, and veins that light runs along.
  vec3 inside(vec3 p) {
    float r = dot(p, p);
    float warp = noise(p * .31 + vec3(0., uTime * .012, 0.));
    float a = abs(noise(p * .42 + warp * .35 + 3.1) - .5), b = abs(noise(p * .88 + warp * .5 + 7.7) - .5);
    float vein = exp(-a * 85.) + .7 * exp(-b * 70.);
    float run = .45 + .55 * pow(.5 + .5 * sin(p.y * 5. + warp * 14. - uTime * 2.6), 3.);
    float cloud = smoothstep(.36, .72, noise(p * .55 + 11.));
    return uGlow * (2.3 * exp(-r * 9.) + .26 * exp(-r * 2.6) * (.2 + 1.3 * cloud)) * (.35 + uLife) + uVein * vein * run * exp(-r * 1.1) * (.35 + 1.5 * uLife);
  }

  vec3 shade(vec3 p, vec3 d, int id, int piece, int walls) {
    vec4 w = wall(id, piece);
    vec3 n = w.xyz, n2 = n; float edge = 1e9;
    for (int i = 0; i < walls; i++) if (i != id) {
      vec4 o = wall(i, piece);
      // Only edges this facet really shares: the corner between the two has to be close by.
      float e = (o.w - dot(p, o.xyz)) / max(length(cross(o.xyz, n)), .15);
      if (e < edge) { edge = e; n2 = o.xyz; }
    }
    bool raw = id >= ${FACETS};
    vec3 g = vec3(noise(p * 1.7), noise(p * 1.7 + .37), noise(p * 1.7 + .71)) - .5;
    vec3 fine = vec3(noise(p * 4.3 + .2), noise(p * 4.3 + .53), noise(p * 4.3 + .87)) - .5;
    float worn = 1. - smoothstep(.0, .034, edge + g.x * .05);      // edges are never razor sharp
    vec3 nn = normalize(mix(n, n2, worn * .5) + g * (raw ? .18 : .055) + fine * (raw ? .22 : .022 + .14 * worn));
    if (dot(nn, d) > -.02) nn = n;
    float facing = -dot(nn, d), F = .06 + .50 * pow(1. - facing, 4.);
    mat3 M = uTurn[piece];
    vec3 mirror = room(reflect(d, nn) * M, worn * .12) * F;

    vec3 dir = refract(d, nn, 1. / IOR), at = p - n * 1e-4, through = vec3(1.), sum = vec3(0.);
    vec3 eat = -log(max(uGlass, vec3(.02))) * 1.7 + .22;
    for (int k = 0; k < 5; k++) {
      int out_; float t = leave(at, dir, piece, walls, out_);
      int steps = k == 0 ? 4 : k == 1 ? 3 : 1;
      for (int s = 0; s < steps; s++) {
        float f = (float(s) + .5) / float(steps) * t;
        sum += through * exp(-eat * f) * inside(at + dir * f) * t / float(steps) * .9;
      }
      through *= exp(-eat * t);
      at += dir * t;
      vec4 q = wall(out_, piece);
      vec3 m = normalize(q.xyz + (vec3(noise(at * 1.3 + .1), noise(at * 1.3 + .4), noise(at * 1.3 + .8)) - .5) * .035);
      if (out_ >= ${FACETS}) sum += through * uGlow * (.3 + uLife) * uApart * .7;      // the torn side glows
      vec3 r = refract(dir, -m, IOR * .985), gr = refract(dir, -m, IOR), b = refract(dir, -m, IOR * 1.022);
      float c = abs(dot(dir, m)), Fi = dot(gr, gr) < .5 ? 1. : .07 + .93 * pow(1. - clamp(dot(gr, m), 0., 1.), 5.);
      if (Fi < 1.) {
        vec3 leaves = vec3(room(r * M, .09).r, room(gr * M, .09).g, dot(b, b) < .5 ? 0. : room(b * M, .09).b);
        sum += through * (1. - Fi) * leaves;
      }
      through *= Fi;
      if (max(through.r, max(through.g, through.b)) < .012) break;
      dir = reflect(dir, q.xyz); at -= q.xyz * 1e-4;
    }
    // Crystal grain: the body is made of fine grown scales, and darkens towards its edges.
    float scales = noise(p * 2.9 + n * 1.7) * .6 + noise(p * 6.1 + n * 3.1) * .4;
    sum *= .80 + .42 * smoothstep(.30, .74, scales);
    sum *= .55 + .55 * smoothstep(.0, .55, facing);
    vec3 col = mirror * (.8 + .4 * scales) + (1. - F) * sum;
    // Weathered skin: faint scattered light, so it reads as mineral and not as plastic.
    float skin = smoothstep(.50, .70, noise(p * .9 + 5.)) * .5 + worn * .5;
    float lit = max(dot(nn * M, normalize(vec3(-.5, .75, .5))), 0.);
    if (raw) skin *= .3;
    col += (uGlass * .16 + .05) * skin * (.05 + .5 * lit);
    if (raw) col += (uGlow * .22 + uVein * 1.1 * exp(-abs(noise(p * .9 + 2.) - .5) * 34.)) * uApart * (.3 + uLife) * exp(-dot(p, p) * 1.2);
    return col + uGlow * uFlash * .9;
  }

  void main() {
    vec2 uv = (gl_FragCoord.xy / uPixels * 2. - 1.) / uZoom - uShift;
    vec3 ray = normalize(vec3(uv, -${CAMERA.toFixed(1)}));
    int walls = uPieces > 1 ? ${FACETS + 2} : ${FACETS};
    float best = 1e9, off = dot(uv, uv); int hit = -1, who = 0;
    if (off < (uPieces > 1 ? 4.6 : 1.75)) for (int c = 0; c < uPieces; c++) {
      float t; int id;
      if (enter(uEye[c], uTurn[c] * ray, c, walls, t, id) && t < best) { best = t; hit = id; who = c; }
    }
    vec3 col = vec3(0.); float solid = 0.;
    if (hit >= 0) { vec3 d = uTurn[who] * ray; col = shade(uEye[who] + d * best, d, hit, who, walls); solid = 1.; }
    // The heart, seen between the pieces.
    float heart = (exp(-off * 26.) + .35 * exp(-off * 6.)) * smoothstep(.02, .5, uApart) * (.45 + .45 * uLife);
    if (hit >= 0 && best < ${CAMERA.toFixed(1)}) heart *= .25;
    col += mix(uGlow, uVein, .6) * heart * 2.4; solid = max(solid, min(1., heart));
    col *= .62;
    col = clamp(col * (2.51 * col + .03) / (col * (2.43 * col + .59) + .14), 0., 1.);
    float grey = dot(col, vec3(.2125, .7154, .0721));
    col = pow(clamp(mix(vec3(grey), col, 1.06), 0., 1.), vec3(1. / 2.05));
    pixel = vec4(col * solid, solid);
  }`;

  window.VormirGemParts = { STONES, MOODS, VERTEX, LIGHT, facets, CUTS, SIDES, AWAY, FACETS, PIECES, CAMERA, clamp, dice, qmul, qnorm, qturn, qmat, mmul, back };
})();
