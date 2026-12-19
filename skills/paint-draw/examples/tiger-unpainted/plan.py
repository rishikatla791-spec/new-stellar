"""Pass 1: the tiger as strokes. Writes plan.json and preview.png into the current folder."""
from target import *
from strokes import Sketch, shade, iris, there_and_back, at, follow, tidy, fill, hatch

b = build(); tone, tex, flow, long = b["tone"], b["tex"], b["flow"], b["long"]
s = Sketch(W, H); rng = s.rng
P = lambda pts, side: full(pts, side)
hairy = (b["body"] > .15) & (b["nose"] < .3) & (b["eye"] < .3)

# ------------------------------------------------ fur: hairs walk the way they grow, and keep the tone of their root
def walk(x, y, l, n=5, bend=0.):
    """Every hair at once: n points each, l pixels long, along the direction field."""
    out = [np.stack([x, y], 1)]; t0 = None
    for _ in range(n - 1):
        xi, yi = np.clip(x, 0, W - 1).astype(int), np.clip(y, 0, H - 1).astype(int); t = np.arctan2(flow[1][yi, xi], flow[0][yi, xi]) + bend * len(out) / n
        x = x + np.cos(t) * l / (n - 1); y = y + np.sin(t) * l / (n - 1); out.append(np.stack([x, y], 1))
    return np.stack(out, 1)

def scatter(weight, gap):
    """Random places, but never two on top of each other: a jittered grid, kept with the chance given by weight."""
    gx, gy = np.meshgrid(np.arange(gap / 2, W, gap), np.arange(gap / 2, H, gap)); x = (gx + rng.uniform(-.6, .6, gx.shape) * gap).ravel(); y = (gy + rng.uniform(-.6, .6, gy.shape) * gap).ravel()
    ok = (x > 1) & (x < W - 1) & (y > 1) & (y < H - 1); x, y = x[ok], y[ok]; k = rng.random(len(x)) < weight[y.astype(int), x.astype(int)]
    return x[k], y[k]

def fur(name, width, weight, gap, scale, value, pencils, dark_last=True, chain=0, n=5, part=1., jitter=.10, centre=True):
    """value(v, tex at the root, n) -> grey. part < 1 draws only the first share of each hair (a thick root)."""
    x, y = scatter(weight * hairy, gap); yi, xi = y.astype(int), x.astype(int); l = long[yi, xi] * scale * rng.uniform(.7, 1.25, len(x))
    if centre: x, y = x - flow[0][yi, xi] * l / 2, y - flow[1][yi, xi] * l / 2
    h = walk(x, y, l, n, rng.normal(0, jitter * 3, len(x))); c = value(tone[yi, xi], tex[yi, xi], len(x))
    inside = [(b["nose"][np.clip(h[:, j, 1], 0, H - 1).astype(int), np.clip(h[:, j, 0], 0, W - 1).astype(int)] < .4) & (b["eye"][np.clip(h[:, j, 1], 0, H - 1).astype(int), np.clip(h[:, j, 0], 0, W - 1).astype(int)] < .4) for j in range(n)]
    good = np.all(inside, 0); h, c = h[good], c[good]; h[..., 0] = h[..., 0].clip(0, W - 1); h[..., 1] = h[..., 1].clip(0, H - 1)
    if part < 1: h = h[:, :max(2, int(round(n * part)))]
    st = [(q, float(v)) for q, v in zip(h, np.clip(c, .05, 1))]
    if chain: pale = [q for q in st if at(tone, *q[0][0]) > .84]; st = zig([q for q in st if at(tone, *q[0][0]) <= .84]) + pale       # on white fur the little hops show
    s.lay(name, width, st, pencils, dark_last); return len(st)

def zig(st, cell=26, most=5, reach=10):
    """Neighbouring hairs of nearly the same grey as one stroke: up one, across to the next tip, down it."""
    st = sorted(st, key=lambda q: (round(q[1] * 14), q[0][0][1] // cell, q[0][0][0])); out, cur = [], []
    def close():
        if cur: out.append((np.vstack([q if i % 2 == 0 else q[::-1] for i, (q, _) in enumerate(cur)]), float(np.mean([v for _, v in cur]))))
    for q in st:
        if cur and (len(cur) >= most or np.hypot(*(q[0][0] - cur[-1][0][0])) > reach or abs(q[1] - cur[-1][1]) > .08): close(); cur = []
        cur.append(q)
    close(); return out

# 1. soft tone, pale to dark
under = G(tone, 1.2) * (1 - .0) + .02 * streak(noise(3.5, 40), flow, 14) * hairy; under = np.clip(under, 0, 1).astype(np.float32)
k_ = ss(.35, .6, G(under, 4)); near = np.clip(G(((b["nose"] > .1) | (b["eye"] > .1)).astype(np.float32), 8) * 3, 0, 1)
under = (G(under, 5) * k_ + G(under, 3) * (1 - k_)) * (1 - near) + under * near; under = under.astype(np.float32)      # the fur will cut the edges: soft shapes here mean far fewer patches
shade(s, under, blur=2.2, levels=(.965, .91, .84, .76, .68, .59, .49, .38, .26), widths=(9, 9, 8, 7, 6, 6, 5, 5, 4))

# 2. fur, in coats: dark locks, middle hairs, stripes, then light hairs on top
light = np.clip((tone - .30) / .3, 0, 1); dark = b["stripes"]
fur("fur under", 2, .9 * light * np.clip((1.0 - tex) * 5, 0, 1), 10.5, 1.3, lambda v, t, n: t * rng.uniform(.70, .92, n), 6, chain=1, jitter=.04)
fur("fur", 1, light * np.clip((1.02 - tex) * 5, 0, 1), 7.8, 1.2, lambda v, t, n: t * rng.uniform(.48, .86, n), 8, jitter=.06)
ears = (b["ear"] > .5) * np.clip((.8 - tone) * 3, 0, 1); fur("ear", 1, ears, 6, 1., lambda v, t, n: t * rng.uniform(.3, .9, n), 4)
fur("stripe", 2, np.clip(dark * 2 - .9, 0, 1), 4.4, .8, lambda v, t, n: rng.uniform(.07, .17, n), 3, chain=1)
rim_ = np.clip((G(dark, 2.) - .12) * 4, 0, 1) * (dark < .8); fur("stripe ends", 1, rim_, 5.4, .9, lambda v, t, n: rng.uniform(.05, .18, n), 2)
fur("fur light", 1, light * np.clip((tone - .42) * 3, 0, 1), 9.4, 1.2, lambda v, t, n: np.clip(t * rng.uniform(1.12, 1.45, n), 0, .99), 6, dark_last=False)
edge = np.clip(G(dark, 4) * 3, 0, 1) * (dark < .4) * light
fur("fur over stripes", 1, edge * .7, 8, 1.0, lambda v, t, n: np.clip(t * rng.uniform(1.0, 1.3, n), 0, .97), 4, dark_last=False, centre=False)

# 3. whisker roots
s.lay("whisker roots", 3, [(np.array([(MID + sd * S * (u - k), TOP + S * (y - 250)), (MID + sd * S * (u + k * .6), TOP + S * (y + k * .5 - 250))]), .15) for u, y in b["dots"] for sd in (-1, 1) for k in [rng.uniform(1, 3.4)]], 1)

# 4. the blacks that hold the face together: eye rims, nostrils, mouth
deep = (b["deep"] > .45).astype(np.uint8) * 255
s.lay("blacks", 3, [(q, .075) for q in fill(deep, 3, -50)], 1)
# fur grows out of the black rims, and the muzzle's hair hangs over the lip, so neither edge is a clean line
def edge_hairs(name, mask, out, l, value, count, back=2, ok=lambda x, y: True, width=1):
    m = (mask > .45).astype(np.uint8); y, x = np.where((cv2.dilate(m, np.ones((3, 3), np.uint8)) - m) > 0); st = []
    for i in rng.permutation(len(y)):
        fx, fy = flow[0][y[i], x[i]], flow[1][y[i], x[i]]; nx_, ny_ = x[i] + 5 * fx, y[i] + 5 * fy
        if not (2 < nx_ < W - 2 and 2 < ny_ < H - 2) or (m[int(ny_), int(nx_)] > 0) == out or b["eye"][int(ny_), int(nx_)] > .1 or b["eye"][y[i], x[i]] > .1 or b["nose"][y[i], x[i]] > .3 or not ok(x[i], y[i]): continue
        q = walk(np.array([x[i] - back * fx]), np.array([y[i] - back * fy]), l * rng.uniform(.6, 1.3), 4, rng.normal(0, .25))[0]; st.append((q, float(value())))
        if len(st) >= count: break
    s.lay(name, width, st, 3)
rims = b["deep"] * (1 - b["lips"]) * (Y < 420); edge_hairs("rim hairs", rims, True, 11, lambda: rng.uniform(.06, .16), 420, 3)
edge_hairs("lip hairs", b["lips"], False, 13, lambda: rng.uniform(.6, .98), 150, 6); edge_hairs("lip hairs", b["lips"], True, 10, lambda: rng.uniform(.07, .2), 130, 3)

# 5. ears: long pale hairs out of the inner edge
ear_ = []
for sd in (-1, 1):
    for _ in range(95):
        u0, y0 = 226 + 70 * rng.random(), 0; y0 = 40 + (u0 - 226) * .95 + rng.normal(0, 7); a = rng.normal(-1.05, .28); l = rng.uniform(38, 92)
        ear_.append((P(bezier((u0, y0), (u0 + l * .45 * np.cos(a), y0 + l * .6 * np.sin(a)), (u0 + l * np.cos(a + .45), y0 + l * np.sin(a + .45)), 7), sd), float(rng.uniform(.62, .98))))
ear_ = [(np.clip(q, [0, 0], [W - 1, H - 1]), v) for q, v in ear_]
s.lay("ear hair", 2, ear_[::4], 3, dark_last=False); s.lay("ear hair", 1, ear_, 4, dark_last=False)

# 6. nose: pebbled skin, a lit top edge, the groove
ny, nx = np.where((b["nose"] > .9) & (deep == 0)); peb = []
for i in rng.choice(len(ny), 420, replace=False):
    x, y = float(nx[i]), float(ny[i]); d = rng.uniform(1, 2.3); v = float(tone[ny[i], nx[i]]); a = rng.uniform(0, 6.28); q = ring(x, y, d, d * .8, a, a + rng.uniform(1.2, 3.4), 5); peb.append((q, float(np.clip(v * (rng.uniform(.5, .85) if rng.random() < .62 else rng.uniform(1.15, 1.5)), .1, .95))))
s.lay("nose skin", 1, peb, 5)
s.lay("nose edge", 2, [(P(spline([(0, 556), (0, 578), (0, 600), (0, 622)]), 1), .18)] + [(P(spline(NOSE[1:-1], 50), sd)[a:z], .25) for sd in (-1, 1) for a, z in ((16, 25), (30, 46))], 1)
s.lay("nose edge", 1, [(P(spline(NOSE[1:-1], 50), sd) + rng.normal(0, .3, (50, 2)), .22) for sd in (-1, 1)], 1)

# 7. eyes
for sd in (-1, 1):
    u, l = lids(sd); cx, cy, r = MID + sd * S * EX, TOP + S * (EY - 250), ER * S; xs = np.sort(MID + sd * S * np.array([90, 226.]))
    iris(s, cx, cy, r, u, l, pupil=.28, fibres=420, light=300, rim=.08, dark=(.30, .50))
    fib = [(np.stack([cx + r * np.linspace(p0, p1, 4) * np.cos(a), cy + r * np.linspace(p0, p1, 4) * np.sin(a)], 1), float(np.clip(g + .12 * np.sin(a), .08, .9))) for a, p0, p1, g in zip(rng.uniform(0, 6.28, 210), rng.uniform(.30, .34, 210), rng.uniform(.40, .66, 210), rng.choice([.16, .24, .5, .74], 210))]
    s.lay("iris heart", 1, [(q, v) for q, v in fib if (q[:, 1] > u(q[:, 0]) + 13).all() and (q[:, 1] < l(q[:, 0]) - 3).all() and not ((abs(q[:, 0] - cx - 5) < 11) & (q[:, 1] < cy - 10)).any()], 4)
    s.lay("wet lid", 1, [(along(lambda x: l(x) - k, *np.sort(MID + sd * S * np.array([112, 206.])), 30), v) for k, v in ((1, .62), (2, .80))], 2)
s.save("plan.json", "preview.png"); cv2.imwrite("stage_fur.png", s.view)
