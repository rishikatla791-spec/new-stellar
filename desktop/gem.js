/* The six Helios stones as real 3D objects: how each looks and how light falls on it (bar.html).

   A stone is a solid (gem-skins.js) with two skins: its face, and its sides and back. Its
   own pictures give the rock, the veins and the glow. On top comes light that stays still
   while the stone turns: a soft window that slides over its broken faces, small sparks, a
   rim where light leaks through the thin edges, and a glow that lies deeper than the skin.

   One stone turns into the next as a burning line climbs it; switched off, it blows away as dust. */
(function () {
  "use strict";

  // Which stone each state shows, the light it gives off, and the colour of its hottest part.
  const STONES = {
    ready:      { stone: "space",   glow: [0.07, 0.38, 1.00], hot: [0.45, 0.80, 1.00] },
    thinking:   { stone: "mind",    glow: [1.00, 0.66, 0.05], hot: [1.00, 0.93, 0.55] },
    acting:     { stone: "soul",    glow: [1.00, 0.33, 0.04], hot: [1.00, 0.78, 0.40] },
    paused:     { stone: "power",   glow: [0.66, 0.10, 1.00], hot: [1.00, 0.62, 1.00] },
    completed:  { stone: "time",    glow: [0.04, 0.85, 0.38], hot: [0.60, 1.00, 0.80] },
    terminated: { stone: "reality", glow: [1.00, 0.05, 0.04], hot: [1.00, 0.55, 0.42] },
  };

  /* How each state moves. spin: radians a second. life: the light inside. beat: how fast the
     light breathes. drift: how far it floats. motes: sparks circling it, and their speed. */
  const MOODS = {
    ready:      { spin: 0.55, life: 0.92, beat: 0.9, drift: 1,    motes: 0,    rush: 1 },
    thinking:   { spin: 1.00, life: 1.00, beat: 2.2, drift: 0.8,  motes: 1,    rush: 2.1 },
    acting:     { spin: 2.10, life: 1.25, beat: 4.2, drift: 0.5,  motes: 0.75, rush: 4.6 },
    paused:     { spin: 0.12, life: 0.45, beat: 0.6, drift: 0.45, motes: 0,    rush: 0.4 },
    completed:  { spin: 0.75, life: 0.95, beat: 1.2, drift: 1,    motes: 0,    rush: 1 },
    terminated: { spin: 0.20, life: 0.38, beat: 0.5, drift: 0.5,  motes: 0,    rush: 0.4 },
  };

  const HEAD = "#version 300 es\nprecision highp float;\n";
  const CAMERA = 7.0;                  // how far the eye is, in stone sizes

  const SOLID_VERTEX = `${HEAD}
  layout(location=0) in vec3 aFrom; layout(location=1) in vec3 aFromN;
  layout(location=2) in vec3 aTo;   layout(location=3) in vec3 aToN;
  layout(location=4) in vec3 aWay;                       // where on the stone: a point of a ball
  uniform mat3 uTurn; uniform vec3 uPlace; uniform float uMix;
  out vec3 vFrom, vTo, vP, vN, vWay;
  void main() {
    vFrom = aFrom; vTo = aTo; vWay = aWay;
    vP = mix(aFrom, aTo, uMix); vN = mix(aFromN, aToN, uMix);
    vec3 p = uTurn * vP;
    gl_Position = vec4((p.xy + uPlace.xy * (1. - p.z / ${CAMERA.toFixed(1)})) * uPlace.z, -p.z * .1, 1. - p.z / ${CAMERA.toFixed(1)});
  }`;

  const SOLID = `${HEAD}
  in vec3 vFrom, vTo, vP, vN, vWay;
  uniform mat3 uTurn;
  uniform sampler2D uFaceA, uSkinA, uFaceB, uSkinB;
  uniform vec3 uAtA, uAtB, uGlowA, uGlowB, uHotA, uHotB, uCoreA, uCoreB;
  uniform float uWipe, uTime, uLife, uFlash, uDust;
  out vec4 pixel;
  const float TAU = 6.2831853;

  vec2 around(vec3 w) { return vec2(atan(w.x, w.z) / TAU, acos(clamp(w.y, -1., 1.)) / 3.14159265); }
  // The stone's own picture at a point. blur: 0 sharp, 4 only where it is light and dark.
  vec3 paint(sampler2D face, sampler2D skin, vec3 at, vec3 p, vec3 w, float blur) {
    vec2 u = around(w);
    vec2 dx = dFdx(u), dy = dFdy(u); dx.x = fract(dx.x + .5) - .5; dy.x = fract(dy.x + .5) - .5;      // no seam at the back
    float b = exp2(blur);
    vec3 s = textureGrad(skin, u, dx * b + vec2(b - 1., 0.) / 640., dy * b + vec2(0., b - 1.) / 320.).rgb;
    vec3 f = textureLod(face, at.xy + vec2(p.x, -p.y) * at.z, textureQueryLodOr(blur, p, at.z)).rgb;
    vec3 c = mix(s, f, smoothstep(.02, .42, w.z));
    return c * c;                                        // to light
  }
  float soft(vec3 d, vec3 at, vec2 size, float blur) {   // a lit panel in the room
    float f = dot(d, at); if (f < .05) return 0.;
    vec3 u = normalize(cross(vec3(0., 1., 0.), at)), v = cross(at, u);
    vec2 q = abs(vec2(dot(d, u), dot(d, v)) / f) - size;
    return (1. - smoothstep(-blur, blur, q.x)) * (1. - smoothstep(-blur, blur, q.y));
  }
  void main() {
    vec3 N = normalize(vN), w = normalize(vWay);
    vec3 eye = normalize(transpose(uTurn) * vec3(0., 0., ${CAMERA.toFixed(1)}) - vP);

    // Which of the two stones this spot is: the line between them climbs, ragged and burning.
    float rag = textureLod(uSkinA, around(w) * 1.7, 2.).g * .5 + textureLod(uSkinB, around(w).yx * 2.3, 2.).r * .4;
    float line = uWipe * 3.4 - 1.7 - (vP.y + (rag - .35) * 1.1);
    bool next = line > 0.;
    float burn = uWipe > 0. && uWipe < 1. ? exp(-abs(line) * 7.) : 0.;

    float dust = uDust * 3.6 - 1.5 - (vP.x * .5 - vP.y * .7 + rag * 1.5);
    if (uDust > 0. && dust > 0.) discard;
    burn += uDust > 0. ? exp(dust * 9.) : 0.;

    vec3 p = next ? vTo : vFrom, glow = next ? uGlowB : uGlowA, hot = next ? uHotB : uHotA, core = next ? uCoreB : uCoreA;
    #define PAINT(P, W, BLUR) (next ? paint(uFaceB, uSkinB, uAtB, P, W, BLUR) : paint(uFaceA, uSkinA, uAtA, P, W, BLUR))
    vec3 c = PAINT(p, w, 0.);

    // Its own relief: light parts stand out, cracks lie deep.
    vec3 T = normalize(cross(vec3(0., 1., .001), N)), B = cross(N, T);
    const vec3 L = vec3(.3, .55, .15); float e = .035, h = dot(c, L);
    float hT = dot(PAINT(p + T * e, normalize(w + T * e), .5), L) - h, hB = dot(PAINT(p + B * e, normalize(w + B * e), .5), L) - h;
    vec3 n = normalize(N - clamp((T * hT + B * hB) * 1.8, -.5, .5));
    float facing = max(dot(n, eye), 0.), edge = pow(1. - max(dot(N, eye), 0.), 2.6);

    // Light from the room, which does not turn with the stone.
    vec3 R = uTurn * n, S = reflect(-(uTurn * eye), R);
    float day = max(dot(R, normalize(vec3(-.5, .72, .48))), 0.), fill = max(dot(R, normalize(vec3(.8, -.1, .35))), 0.);
    vec3 col = c * (.46 + .74 * day + .16 * fill);

    // The glow lies deeper than the skin: seen from the side it shifts, as it would inside.
    vec3 in1 = p - eye * .30, in2 = p - eye * .62;
    vec3 deep = PAINT(in1, normalize(w - eye * .22), 2.5) * .7 + PAINT(in2, normalize(w - eye * .42), 3.8) * .9;
    float r = length(in2 - core * vec3(1., 1., .4));
    float breath = .86 + .14 * sin(uTime);
    float lum = max(c.r, max(c.g, c.b)), vein = smoothstep(.10, .62, lum);
    float run = .55 + .45 * sin(dot(p, vec3(1.3, 3.1, .9)) * 2.2 - uTime * 1.6 + rag * 7.);      // light running along the veins
    col += deep * glow * .62 * uLife * breath * (.3 + .7 * facing);
    col += (glow * .42 * exp(-r * r * 3.4) + hot * .22 * exp(-r * r * 12.)) * uLife * breath * (.12 + .88 * vein);
    col += c * (glow * .9 + hot * .35) * vein * run * uLife;
    col += glow * edge * (.05 + .20 * uLife) * (.4 + rag);                            // through the thin edges

    // Reflections: a window, a strip of light, two sparks. Rough rock shines less than broken faces.
    float shine = .22 + .78 * smoothstep(.04, .26, h), F = .04 + .45 * pow(1. - facing, 4.);
    float window_ = soft(S, normalize(vec3(-.52, .70, .50)), vec2(.34, .26), .42), strip = soft(S, normalize(vec3(.93, .10, .28)), vec2(.05, .7), .30);
    col += (vec3(1., .97, .93) * window_ * (.10 + 1.1 * F) + vec3(.75, .86, 1.) * strip * (.07 + .9 * F)) * shine;
    col += vec3(1., .98, .95) * (pow(max(dot(S, normalize(vec3(.42, .60, .68))), 0.), 260.) + .7 * pow(max(dot(S, normalize(vec3(-.70, .05, .71))), 0.), 260.)) * .9 * shine;

    col += (hot * 2.6 + glow) * burn * 1.6 + (glow * .55 + hot * .3) * uFlash * (.3 + vein);
    col *= .92;
    col = col * (2.51 * col + .03) / (col * (2.43 * col + .59) + .14);
    pixel = vec4(sqrt(clamp(col, 0., 1.)), 1.);
  }`.replace("textureQueryLodOr(blur, p, at.z)", "max(blur, lodOf(p, at.z))")
    .replace("  vec2 around(vec3 w)", "  float lodOf(vec3 p, float k) { vec2 q = p.xy * k * 256.; return .5 * log2(max(max(dot(dFdx(q), dFdx(q)), dot(dFdy(q), dFdy(q))), 1.)) - .35; }\n  vec2 around(vec3 w)");

  // The air round it: a haze of its light, the star on its hottest point, the ring when it lands.
  const AIR_VERTEX = `${HEAD}
  uniform vec4 uBox; out vec2 vAt;                       // middle and half size, in the picture
  void main() { vAt = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2. - 1.; gl_Position = vec4(uBox.xy + vAt * uBox.zw, 0., 1.); }`;
  const AIR = `${HEAD}
  in vec2 vAt; uniform vec3 uColour, uHot; uniform float uPower; uniform int uKind; out vec4 pixel;
  void main() {
    float d = length(vAt), rim = 1. - smoothstep(.55, 1., d); vec3 c;
    if (uKind == 0) c = uColour * (exp(-d * d * 5.) * .55 + exp(-d * d * 18.) * .5) * rim;
    else {
      float ray = exp(-vAt.y * vAt.y * 1500.) * exp(-abs(vAt.x) * 5.) + .4 * exp(-vAt.x * vAt.x * 1800.) * exp(-abs(vAt.y) * 9.);
      c = (uHot * (exp(-d * d * 420.) * 1.2 + ray * .55) + uColour * exp(-d * d * 34.) * .4) * rim;
    }
    c *= uPower; pixel = vec4(c, clamp(max(c.r, max(c.g, c.b)), 0., 1.) * (uKind == 0 ? .85 : 1.));
  }`;

  // Sparks that circle it, each drawing a fading tail; behind the stone they are hidden by it.
  const MOTES = 3, TAIL = 36;
  const MOTE_VERTEX = `${HEAD}
  uniform vec3 uPlace; uniform float uClock, uShow, uSize; out float vLight;
  void main() {
    float who = float(gl_VertexID / ${TAIL}), back = float(gl_VertexID % ${TAIL});
    float t = uClock * (.8 + .13 * who) + who * 2.094 - back * .030, tilt = who * 2.09 + .35, rise = .35 + .16 * sin(who * 2.4);
    vec3 p = vec3(cos(t), sin(t) * rise, sin(t)) * (1.42 + .12 * sin(who * 5. + uClock * .6));
    p.xy = mat2(cos(tilt * .5), -sin(tilt * .5), sin(tilt * .5), cos(tilt * .5)) * p.xy;
    float age = back / ${TAIL}.;
    vLight = uShow * pow(1. - age, 2.4) * .42 * (.55 + .45 * smoothstep(-1.2, 1.2, p.z));
    gl_Position = vec4((p.xy + uPlace.xy * (1. - p.z / ${CAMERA.toFixed(1)})) * uPlace.z, -p.z * .1, 1. - p.z / ${CAMERA.toFixed(1)});
    gl_PointSize = uSize * (1. - age * .75) * (1. + p.z * .18);
  }`;
  const MOTE = `${HEAD}
  in float vLight; uniform vec3 uColour, uHot; out vec4 pixel;
  void main() { float d = length(gl_PointCoord * 2. - 1.); vec3 c = (uColour * exp(-d * d * 4.) + uHot * exp(-d * d * 22.)) * vLight * (1. - smoothstep(.7, 1., d)); pixel = vec4(c, max(c.r, max(c.g, c.b))); }`;

  window.VormirGemParts = { STONES, MOODS, CAMERA, MOTES, TAIL, SOLID_VERTEX, SOLID, AIR_VERTEX, AIR, MOTE_VERTEX, MOTE };
})();
