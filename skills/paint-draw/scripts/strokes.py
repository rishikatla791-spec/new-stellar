"""Turns a picture, or an idea, into brush strokes for paint.py, with a preview of exactly what Paint will show.

Everything works in picture pixels. A stroke is a list of (x, y). Colours are a grey 0..1 (0 black, 1 paper)
or "rrggbb". A Sketch keeps the plan and paints the preview as you go, so later strokes cover earlier ones,
as they will in Paint. `py -3.12 strokes.py grid REF OUT --crop x0,y0,x1,y1 --width 1280` enlarges a reference and draws a
grid on it for reading coordinates.
"""
import argparse, json

import cv2
import numpy as np
from scipy.interpolate import CubicSpline


def thin(p):
    """Drops points that bend the line by less than half a pixel, as paint.py does before it draws."""
    return cv2.approxPolyDP(np.asarray(p, np.float32)[:, None], .45, False)[:, 0]

def brush(view, p, colour, width):
    """Paints one stroke the way Paint's round brush does, into a BGR picture. Fitted to a real canvas of 6,465 strokes: 94 % of
    its pixels come out exactly. Points land on whole pixels; up to 5 px the edge is hard and the line half a pixel wider than
    its number; from 6 px the edge is blended; odd widths sit half a pixel up and left."""
    hard = width < 6; q = np.floor(thin(p) + .5)
    if len(q) == 1: q = np.vstack([q, q + (1, 0)])
    pad = width // 2 + 2; h, w = view.shape[:2]; x0, y0 = q.min(0).astype(int) - pad; x1, y1 = q.max(0).astype(int) + pad + 1; S = 4
    m = np.zeros(((y1 - y0) * S, (x1 - x0) * S), np.uint8); at_ = (q - (x0, y0) + (0 if width % 2 else .5)) * S - .5
    cv2.polylines(m, [np.round(at_ * 16).astype(np.int32)], False, 255, width * S + (2 if hard else 0), cv2.LINE_8, 4)
    a0, b0, a1, b1 = max(0, x0), max(0, y0), min(w, x1), min(h, y1)
    if a1 <= a0 or b1 <= b0: return
    cut, t = np.s_[b0 - y0:b1 - y0, a0 - x0:a1 - x0], view[b0:b1, a0:a1]
    if hard: t[(m[2::S, 2::S] > 0)[cut]] = colour
    else:
        a = cv2.resize(m, (x1 - x0, y1 - y0), interpolation=cv2.INTER_AREA)[cut]; on = a > 0; k = a[on][:, None] / 255.
        t[on] = np.round(t[on] * (1 - k) + np.array(colour) * k)

class Sketch:
    def __init__(self, w, h, under=None, seed=5):
        """under: a preview (image or path) this plan is drawn on top of, for a second pass."""
        self.w, self.h, self.plan, self.rng = w, h, [], np.random.default_rng(seed)
        self.view = np.full((h, w, 3), 255, np.uint8) if under is None else (cv2.imread(under) if isinstance(under, str) else under.copy())

    def mirror(self, points, side, middle=None):
        """Half a symmetric subject: points as (distance out from the middle line, y), side -1 left or +1 right."""
        p = np.array(points, float); return np.stack([(self.w / 2 if middle is None else middle) + side * p[:, 0], p[:, 1]], 1)

    def closeup(self, path, x0, y0, x1, y1, zoom=2.5):
        """Saves an enlarged piece of the preview: look at the focal point before drawing."""
        cv2.imwrite(path, cv2.resize(self.view[y0:y1, x0:x1], None, fx=zoom, fy=zoom, interpolation=cv2.INTER_CUBIC))

    def lay(self, name, width, strokes, pencils=10, dark_last=True):
        """strokes: [(points, colour)]. Greys are gathered into at most `pencils` shades, since every colour
        change costs about 1.1 s in Paint, and laid from pale to dark; for pale hairs over dark ones pass dark_last=False. Hex colours keep their given order."""
        groups, greys = {}, np.array([c for _, c in strokes if not isinstance(c, str)])
        if len(greys):
            shades = np.unique(np.quantile(greys, np.linspace(0, 1, pencils * 2 + 1)[1::2]))
        for p, c in strokes:
            if not isinstance(c, str):
                v = int(round(float(shades[np.argmin(abs(shades - c))]) * 255)); c = "%02x%02x%02x" % (v, v, min(255, v + 2))   # a breath of blue: graphite
            groups.setdefault(c, []).append(p)
        order = sorted(groups, key=lambda c: int(c[:2], 16), reverse=dark_last) if len(greys) else list(groups)
        for c in order:
            bgr = tuple(int(c[i:i + 2], 16) for i in (4, 2, 0))
            for p in groups[c]:
                brush(self.view, p, bgr, int(width))
            self.plan.append(dict(layer=name, size=int(width), color=c, strokes=[[[round(float(x), 1), round(float(y), 1)] for x, y in p] for p in groups[c]]))

    def save(self, plan, preview):
        json.dump(dict(width=self.w, height=self.h, groups=self.plan), open(plan, "w")); cv2.imwrite(preview, self.view)
        print(len(self.plan), "groups", sum(len(g["strokes"]) for g in self.plan), "strokes")


# ---------------------------------------------------------------- reading a reference
def tones(image, cut=.035, contrast=1.22):
    """A photo of a drawing as 0..1 darkness with the paper at exactly 1: divides by the local paper shade, so
    uneven light goes, forgives the first `cut` of grey (paper grain), and strengthens the rest."""
    g = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY).astype(np.float32) if image.ndim == 3 else image.astype(np.float32)
    h, w = g.shape
    paper = cv2.morphologyEx(cv2.resize(g, (w // 4, h // 4)), cv2.MORPH_CLOSE, np.ones((61, 61)))
    paper = cv2.resize(cv2.GaussianBlur(paper, (0, 0), 30), (w, h))
    t = np.clip(g / paper * 1.02, 0, 1); t = 1 - np.clip((1 - t) - cut, 0, 1) * contrast
    return cv2.bilateralFilter(np.clip(t, .05, 1).astype(np.float32), 9, .10, 4)

def grain(tone, fine=1.2, broad=5):
    """The direction hair, fur or wood runs at every pixel (structure tensor): (cos, sin)."""
    b = cv2.GaussianBlur(tone, (0, 0), fine); gx, gy = cv2.Sobel(b, cv2.CV_32F, 1, 0), cv2.Sobel(b, cv2.CV_32F, 0, 1)
    s = lambda a: cv2.GaussianBlur(a, (0, 0), broad)
    a, b, c = s(gx * gx), s(gx * gy), s(gy * gy); th = .5 * np.arctan2(2 * b, a - c) + np.pi / 2
    return np.cos(th), np.sin(th)

def at(a, x, y):
    return a[min(a.shape[0] - 1, max(0, int(y))), min(a.shape[1] - 1, max(0, int(x)))]

def follow(x, y, flow, step, n, ok):
    """Walks both ways from (x, y) along a direction field: at most n steps each way, stops where ok(x, y) fails
    or the line would turn sharply. Half of each new direction is the old one, so it never jitters."""
    h, w = flow[0].shape
    def go(sign):
        p, px, py = [], x, y; dx, dy = sign * at(flow[0], x, y), sign * at(flow[1], x, y)
        for _ in range(n):
            a, b = at(flow[0], px, py), at(flow[1], px, py)
            if a * dx + b * dy < 0: a, b = -a, -b
            if a * dx + b * dy < .6: break
            dx, dy = .5 * dx + .5 * a, .5 * dy + .5 * b; m = np.hypot(dx, dy); dx, dy = dx / m, dy / m
            px, py = px + dx * step, py + dy * step
            if not (1 <= px < w - 1 and 1 <= py < h - 1) or not ok(px, py): break
            p.append((px, py))
        return p
    return go(-1)[::-1] + [(x, y)] + go(1)

def region(w, h, *polygons):
    m = np.zeros((h, w), np.uint8); cv2.fillPoly(m, [np.array(p, np.int32) for p in polygons], 255); return m

def oval(w, h, *ovals):
    """ovals: (cx, cy, rx, ry)"""
    m = np.zeros((h, w), np.uint8)
    for cx, cy, rx, ry in ovals: cv2.ellipse(m, (int(cx), int(cy)), (int(rx), int(ry)), 0, 0, 360, 255, -1)
    return m


# ---------------------------------------------------------------- tone: the soft underpainting
def zigzag(mask, width, angle=-58, gap=None):
    """Fills a mask with as few strokes as possible: long back-and-forth lines at a pencil's slant. A row joins the
    row above only where the link stays inside the mask (90 % of 12 samples), otherwise a new stroke starts."""
    h, w = mask.shape; gap = gap or width * .86
    M = cv2.getRotationMatrix2D((w / 2, h / 2), angle, 1); r = int(np.hypot(w, h)) + 8; M[:, 2] += (r / 2 - w / 2, r / 2 - h / 2)
    m = cv2.warpAffine(mask, M, (r, r), flags=cv2.INTER_NEAREST); back = cv2.invertAffineTransform(M); live, done = [], []
    for y in np.arange(1, r - 1, gap):
        d = np.diff(np.concatenate([[0], (m[int(y)] > 0).astype(np.int8), [0]])); runs = list(zip(np.where(d == 1)[0], np.where(d == -1)[0] - 1)); new = []
        for q, (x0, x1) in live:
            joined = None
            for i, (u, v) in enumerate(runs):
                if u > x1 or v < x0: continue
                to = u if q[-1][2] == 0 else v                # carry on from the side the pencil is already on
                link = np.linspace(q[-1][0], to, 12).astype(int)
                if (m[np.linspace(q[-1][1], y, 12).astype(int), link] > 0).mean() > .9: joined = i; break
            if joined is None: done.append(q); continue
            u, v = runs.pop(joined); q += [(u, y, 0), (v, y, 1)] if q[-1][2] == 0 else [(v, y, 1), (u, y, 0)]; new.append((q, (u, v)))
        live = new + [([(u, y, 0), (v, y, 1)], (u, v)) for u, v in runs]
    out = [np.array([(x, y) for x, y, _ in q], float) for q in done + [q for q, _ in live]]
    return [t @ back[:, :2].T + back[:, 2] for t in out]

def fill(mask, width, angle=-58):
    """A mask filled with zigzags and then drawn round its edge, with the brush kept inside the shape."""
    core = cv2.erode(mask, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (width, width))); out = zigzag(core, width, angle)
    for c in cv2.findContours(core, cv2.RETR_LIST, cv2.CHAIN_APPROX_NONE)[0]:
        c = c[:, 0].astype(float); out.append(np.vstack([c[::2], c[:1]]))
    return [q for q in out if len(q) > 1]

def tidy(mask, least):
    """Removes specks: the small islands that cost a stroke and read as dirt."""
    mask = cv2.morphologyEx(mask, cv2.MORPH_OPEN, np.ones((3, 3), np.uint8)); n, lab, stat, _ = cv2.connectedComponentsWithStats(mask)
    small = [i for i in range(1, n) if stat[i, 4] < least]
    return np.where(np.isin(lab, small), 0, mask).astype(np.uint8)

LEVELS = (.972, .945, .915, .88, .84, .80, .75, .69, .62, .54, .45, .35, .25)
WIDTHS = (9, 9, 8, 7, 6, 6, 5, 5, 4, 4, 3, 3, 3)

def shade(sketch, tone, levels=LEVELS, widths=WIDTHS, blur=2.2, least=(260, 110, 60), last=.16):
    """The underpainting: for each level from pale to dark, everything at least that dark is filled again. Each
    level covers the middle of the one before, so there are no gaps and the steps read as soft shading.
    least: the smallest patch kept, in px, for levels 0-2, 3-6 and the rest. Striped or furry tone breaks into thousands
    of patches: raise these, blur the tone first, or use fewer levels. last: the level after the last, for its grey."""
    r = cv2.GaussianBlur(tone, (0, 0), blur)
    for k, (t, w) in enumerate(zip(levels, widths)):
        m = tidy((r < t).astype(np.uint8) * 255, least[0] if k < 3 else least[1] if k < 7 else least[2])
        v = (t + (levels[k + 1] if k + 1 < len(levels) else last)) / 2
        sketch.lay(f"shade {k}", w, [(q, v) for q in fill(m, w, -58 + (k % 2) * 9)], 1)

def _lab(im):
    return cv2.cvtColor(im.astype(np.float32) / 255, cv2.COLOR_BGR2LAB)

def _palette(sketch, px, colours):
    cv2.setRNGSeed(3); pick = px[sketch.rng.choice(len(px), min(len(px), 40000), replace=False)]; colours = min(colours, len(pick))
    _, _, cen = cv2.kmeans(pick.astype(np.float32), colours, None, (3, 40, .2), 2, cv2.KMEANS_PP_CENTERS); cen = cen[np.argsort(-cen[:, 0])]
    rgb = (cv2.cvtColor(cen[None], cv2.COLOR_LAB2RGB)[0].clip(0, 1) * 255).round().astype(int)
    return cen, ["%02x%02x%02x" % tuple(c) for c in rgb]

# (colours, brush, blur, spread, smallest patch, wrongness in Lab that still needs paint)
COATS = ((8, 14, 7, 9, 200, 0), (22, 6, 2, 3, 60, 3), (26, 3, .8, 1, 14, 5), (26, 2, .01, 0, 6, 8))

def flats(sketch, image, coats=COATS, keep=None):
    """A colour picture as paint, wide brush to fine. Each coat reduces the picture to a few colours (k-means in
    Lab) and fills each colour's own patches, light to dark, only where the canvas is still that far off. Patches
    spread a little under their darker neighbours, so no white shows between them. keep: a mask to stay inside.
    Reads sketch.view, so call it first, or after what it should sit on."""
    h, w = image.shape[:2]
    for n, (colours, width, blur, spread, least, wrong) in enumerate(coats):
        lab = _lab(cv2.GaussianBlur(image, (0, 0), blur)); off = np.linalg.norm(lab - _lab(sketch.view), axis=2); need = cv2.blur(off, (width, width)) > wrong
        if keep is not None: need &= keep > 0
        if not need.any(): continue
        cen, names = _palette(sketch, lab[need], colours); near = np.argmin(np.stack([((lab - c) ** 2).sum(2) for c in cen]), 0); disc = np.ones((2 * spread + 1,) * 2, np.uint8)
        for k, name in enumerate(names):
            m = tidy(((near == k) & need).astype(np.uint8) * 255, least) if least > 20 else ((near == k) & need).astype(np.uint8) * 255
            if spread: m = cv2.dilate(m, disc) & ((near >= k).astype(np.uint8) * 255)
            if keep is not None: m &= keep
            st = fill(m, width, -58 + (k % 2) * 9)
            if st: sketch.lay(f"coat {n} {k}", width, [(q, name) for q in st])

def hatch(sketch, tone, inside, count=850, lo=.50, hi=.955, angle=-1.02, darker=(-.05, -.035, -.02), pencils=7):
    """Short parallel 1 px lines over the skin, each a little darker than what is under it. They melt the steps of
    the shading and give it the look of pencil. Only darker ones: paler ones read as scratches."""
    r, rng, st = cv2.GaussianBlur(tone, (0, 0), 4), sketch.rng, []; inside = cv2.erode((inside > 0).astype(np.uint8), np.ones((9, 9))) > 0
    for _ in range(count * 8):
        if len(st) >= count: break
        x, y = rng.uniform(4, sketch.w - 4), rng.uniform(4, sketch.h - 4); v = float(at(r, x, y))
        if not at(inside, x, y) or not lo < v < hi: continue
        a, l = angle + rng.normal(0, .05), rng.uniform(9, 20); p = [(x - l * np.cos(a) * k, y - l * np.sin(a) * k) for k in (-.5, 0, .5)]
        if any(not at(inside, *q) or abs(at(r, *q) - v) > .07 for q in p): continue
        st.append((p, float(np.clip(v + rng.choice(darker), .3, .98))))
    sketch.lay("hatching", 1, st, pencils)


# ---------------------------------------------------------------- line
def ridges(sketch, tone, skip=None, blur=2.4, strong=.07, weak=.045, shortest=9):
    """Finds the drawn outlines of a reference and traces each as one smooth line, twice: 2 px, then a darker 1 px
    with a slight shake, as a hand goes over a line. skip: a mask of places that get their own treatment."""
    h, w = tone.shape; skip = np.zeros((h, w), np.uint8) if skip is None else skip; b = cv2.GaussianBlur(tone, (0, 0), blur)
    xx, yy, xy = [cv2.Sobel(b, cv2.CV_32F, *k, ksize=5) for k in ((2, 0), (0, 2), (1, 1))]
    lam = (xx + yy) / 2 + np.sqrt(((xx - yy) / 2) ** 2 + xy ** 2); th = .5 * np.arctan2(2 * xy, xx - yy)
    nx, ny = np.cos(th).astype(np.float32), np.sin(th).astype(np.float32); flow = (-np.sin(th), np.cos(th)); gy, gx = np.mgrid[0:h, 0:w].astype(np.float32)
    s1, s2 = [cv2.remap(lam, gx + k * nx, gy + k * ny, cv2.INTER_LINEAR) for k in (1.5, -1.5)]; peak = lam.max()
    ys, xs = np.where((lam >= s1) & (lam >= s2) & (lam > peak * strong) & (skip == 0)); used = np.zeros((h, w), np.uint8); first, second = [], []
    for i in np.argsort(-lam[ys, xs]):
        x, y = float(xs[i]), float(ys[i])
        if used[int(y), int(x)]: continue
        p = follow(x, y, flow, 3, 90, lambda a, c: at(lam, a, c) > peak * weak and not at(used, a, c) and not at(skip, a, c))
        if len(p) < shortest: continue
        e = np.pad(np.array(p), ((2, 2), (0, 0)), "edge"); q = np.stack([np.convolve(e[:, j], np.ones(5) / 5, "valid") for j in (0, 1)], 1)
        cv2.polylines(used, [np.round(q).astype(np.int32)], False, 255, 9); v = float(np.mean([at(tone, *t) for t in q])); q = q[::2]
        first.append((q, max(.12, v * .62))); second.append((q + sketch.rng.normal(0, .35, q.shape), max(.10, v * .5)))
    sketch.lay("outlines", 2, first, 6); sketch.lay("outlines", 1, second, 5)

def strands(sketch, tone, mask, count=760, flow=None, shine=70, longest=26, pale=.93):
    """Hair: long lines along the grain, each darker than the tone under it by its own amount, some 2 px wide, and
    last a few near-white ones for shine."""
    flow = flow or grain(tone); ys, xs = np.where(mask > 0); rng = sketch.rng; thin_, thick = [], []
    for _ in range(count):
        i = rng.integers(len(ys)); x, y = float(xs[i]), float(ys[i]); v = at(tone, x, y)
        if v > pale and rng.random() < .8: continue
        p = follow(x, y, flow, 5, int(rng.integers(8, longest)), lambda a, c: at(mask, a, c) > 0)
        if len(p) < 6: continue
        (thin_ if rng.random() < .8 else thick).append((p[::2], float(np.clip(v * rng.uniform(.45, .95) - .04, .08, .8))))
    n = max(0, len(thick) - shine) if len(thick) > shine else len(thick)
    sketch.lay("hair", 1, thin_, 9); sketch.lay("hair", 2, [(p, min(.9, v + .08)) for p, v in thick[:n]], 5); sketch.lay("hair light", 1, [(p, .93) for p, _ in thick[n:]], 1)

def growth(w, h, hints, reach=30, wander=.1, seed=4):
    """A direction field from a few arrows you place by hand: hints = [(x, y, dx, dy), ...], each saying which way hair
    grows there. Every pixel follows its nearest arrows. wander (radians) lets locks drift apart."""
    y, x = np.mgrid[0:h, 0:w].astype(np.float32); a, b = np.zeros((h, w), np.float32), np.zeros((h, w), np.float32)
    for hx, hy, dx, dy in hints:
        k = 1 / (((x - hx) ** 2 + (y - hy) ** 2) / reach ** 2 + 1) ** 2; n = np.hypot(dx, dy); a += k * dx / n; b += k * dy / n
    drift = cv2.GaussianBlur(np.random.default_rng(seed).standard_normal((h, w)).astype(np.float32), (0, 0), 20)
    t = np.arctan2(b, a) + wander * drift / drift.std(); return np.cos(t), np.sin(t)

def fur(sketch, name, width, where, flow, gap, length, value, pencils=6, dark_last=True, points=5, bend=.2):
    """Short hairs that grow one way from a root, unlike strands(), which are long lines centred on a point. where: the
    chance of a hair, 0..1, per pixel; about one root every `gap` px; length: px, a number or an array; value(x, y): the
    grey of the hair rooted there. For a coat: darker hairs first, then paler ones with dark_last=False."""
    rng, w, h = sketch.rng, sketch.w, sketch.h; gx, gy = np.meshgrid(np.arange(gap / 2, w, gap), np.arange(gap / 2, h, gap)); st = []
    for x, y in zip((gx + rng.uniform(-.6, .6, gx.shape) * gap).ravel(), (gy + rng.uniform(-.6, .6, gy.shape) * gap).ravel()):
        if not (1 <= x < w - 1 and 1 <= y < h - 1) or rng.random() > at(where, x, y): continue
        l = (length if np.isscalar(length) else at(length, x, y)) * rng.uniform(.7, 1.25) / (points - 1); b = rng.normal(0, bend); p = [(x, y)]
        for k in range(1, points):
            t = np.arctan2(at(flow[1], *p[-1]), at(flow[0], *p[-1])) + b * k / points
            p.append((float(np.clip(p[-1][0] + l * np.cos(t), 0, w - 1)), float(np.clip(p[-1][1] + l * np.sin(t), 0, h - 1))))
        st.append((p, float(np.clip(value(x, y), .04, 1))))
    sketch.lay(name, width, st, pencils, dark_last)

def ribbon(w, h, points, widths, n=70):
    """A mask of one tapering band along a spline: a tiger's stripe, a lip, a ribbon. widths are px, spread evenly
    along it. Fill it with fill(), or use it as `where` for fur()."""
    q = spline(points, n); d = np.gradient(q, axis=0); d /= np.hypot(*d.T)[:, None] + 1e-6; side = np.stack([-d[:, 1], d[:, 0]], 1)
    r = np.interp(np.linspace(0, 1, n), np.linspace(0, 1, len(widths)), widths)[:, None] / 2; return region(w, h, np.round(np.vstack([q + side * r, (q - side * r)[::-1]])))

def bezier(a, b, c, n=8):
    t = np.linspace(0, 1, n)[:, None]; a, b, c = map(np.array, (a, b, c)); return (1 - t) ** 2 * a + 2 * t * (1 - t) * b + t * t * c

def curve(points):
    """y as a smooth function of x through the points, left to right: eyelids, horizons, brows."""
    p = np.array(points, float); return CubicSpline(p[:, 0], p[:, 1], bc_type="natural")

def along(f, x0, x1, n=26):
    x = np.linspace(x0, x1, n); return np.stack([x, f(x)], 1)

def spline(points, n=40):
    """A smooth line through points in any direction: fingers, nails, petals, jaws."""
    p = np.array(points, float); t = np.r_[0, np.cumsum(np.hypot(*np.diff(p, axis=0).T))]; q = np.linspace(0, t[-1], n)
    return np.stack([CubicSpline(t, p[:, j])(q) for j in (0, 1)], 1)

def ring(cx, cy, rx, ry=None, a0=0, a1=2 * np.pi, n=90):
    t = np.linspace(a0, a1, n); return np.stack([cx + rx * np.cos(t), cy + (ry or rx) * np.sin(t)], 1)

def there_and_back(lines):
    """Many hairs as one stroke: up each hair, back down the same way, on to the next root. The way back hides
    under the way out, so only the short hops between roots show: use it where those fall on something dark."""
    return np.vstack([h for p in lines for h in (p, p[::-1])])

def tufts(sketch, mask, tone, angle, count=1150, length=(13, 25), bend=.3, pale=.80, shortest=.06):
    """Brows, fur, grass: short curved hairs scattered in a mask. angle(x, y) gives the direction in radians (y down).
    For dark hair on lighter ground: greys stop at .6. Pale or longer coats are fur().
    Five neighbours at a time become one there-and-back stroke, a ninth are gone over again at 2 px."""
    rng = sketch.rng; ys, xs = np.where(mask > 0); st = []
    for _ in range(count):
        i = rng.integers(len(ys)); x, y = float(xs[i]), float(ys[i]); v = at(tone, x, y)
        if v > pale: continue
        a, l = angle(x, y) + rng.normal(0, .10), rng.uniform(*length); k = np.sign(bend) * rng.uniform(.05, abs(bend))
        st.append((bezier((x - l * .4 * np.cos(a), y - l * .4 * np.sin(a)), (x + l * .1 * np.cos(a), y + l * .1 * np.sin(a)), (x + l * .6 * np.cos(a + k), y + l * .6 * np.sin(a + k)), 5), float(np.clip(v * rng.uniform(.35, .85), shortest, .6))))
    st.sort(key=lambda s: (s[0][0][0] // 14, s[0][0][1])); out = []
    for i in range(0, len(st), 5):
        g = st[i:i + 5]
        if len(g) < 5 or max(np.hypot(*(g[j + 1][0][0] - g[j][0][0])) for j in range(4)) > 22: out += g[::2]; continue
        out.append((there_and_back([s[0] for s in g]), float(np.mean([s[1] for s in g]))))
    sketch.lay("tufts", 1, out, 6); sketch.lay("tufts", 2, st[::9], 3)

def lashes(sketch, lid, x0, x1, outward, count=74, lengths=(13, 25, 34, 36), leans=(-.35, .05, .45, 1.0), grey=.07, down=False, sweep=1.0):
    """Lashes on a lid curve from x0 to x1. outward: -1 if the outer corner is on the left, +1 on the right. Lengths
    (px) and leans (radians from upright) are given from inner corner to outer. They gather in threes, like real ones."""
    rng, out = sketch.rng, []; up = 1 if down else -1
    for i in range(count):
        x = float(np.clip(x0 + (x1 - x0) * (i + rng.uniform(-.3, .3)) / (count - 1), x0, x1)); t = (x - x0) / (x1 - x0); o = 1 - t if outward < 0 else t; g = i // 3
        lean = np.interp(o, (0, .3, .6, 1), leans) + (i % 3 - 1) * .10 + .10 * np.sin(g * 2.2); l = np.interp(o, (0, .3, .7, 1), lengths) * (.8 + .2 * np.sin(g * 1.7)) * rng.uniform(.88, 1.05); y = float(lid(x))
        out.append(bezier((x, y), (x + outward * l * (.5 * np.sin(lean) + .16) * sweep, y + up * l * .16), (x + outward * l * np.sin(lean * .8), y + up * l * np.cos(lean * .8)), 8))
    if down:
        sketch.lay("lower lashes", 1, [(p, grey) for p in out], 1); return
    for w, e in ((2, 5), (1, 8)):                             # roots thick, whole lash thin: it tapers
        sketch.lay("lashes", w, [(there_and_back([p[:e] for p in out[i:i + 12]]), grey) for i in range(0, count, 12)], 1)

def iris(sketch, cx, cy, r, upper=None, lower=None, pupil=.34, fibres=230, light=120, rim=.12, dark=(.26, .40), glint=True):
    """An iris in the order that worked: dark fibres at the rim and mid ones inside, the rim, the pupil, pale fibres
    brightest at the bottom, the lid's shadow across the top, and the white reflection last. upper, lower: lid curves."""
    rng = sketch.rng; hi = lambda q, m: upper is not None and (q[:, 1] < upper(q[:, 0]) + m).any(); lo = lambda q, m: lower is not None and (q[:, 1] > lower(q[:, 0]) - m).any()
    ray = lambda t, a, b, n=4: np.stack([cx + r * np.linspace(a, b, n) * np.cos(t), cy + r * np.linspace(a, b, n) * np.sin(t)], 1); st = []
    for i in range(fibres):
        t = rng.uniform(0, 2 * np.pi); a, b = (rng.uniform(pupil + .06, pupil + .16), rng.uniform(.62, .86)) if i % 2 else (rng.uniform(.62, .74), 1.0); q = ray(t, a, b)
        if hi(q, 2) or lo(q, 1): continue
        st.append((q, float(np.clip(dark[i % 2] + rng.normal(0, .09) + .16 * np.sin(t) * (i % 2), .1, .72))))
    sketch.lay("iris", 1, st, 7); arcs = []
    for d in (0, -1.4):
        q = ring(cx, cy, r + d); k = np.ones(len(q), bool)
        if upper is not None: k &= q[:, 1] > upper(q[:, 0]) + 1
        if lower is not None: k &= q[:, 1] < lower(q[:, 0])
        arcs += [(q[s], rim) for s in np.split(np.arange(len(q)), np.where(np.diff(k.astype(int)))[0] + 1) if k[s[0]] and len(s) > 3]
    sketch.lay("iris rim", 2, arcs, 1); pr = r * pupil
    sketch.lay("pupil", 4, [(ring(cx, cy, q, n=26, a1=6.6), .04) for q in np.arange(2, max(3, pr - 1), 3)], 1); st = []
    for i in range(light):
        t = rng.uniform(0, 2 * np.pi); a = rng.uniform(pupil + .08, pupil + .26); q = ray(t, a, a + rng.uniform(.15, .32), 3)
        if hi(q, 12) or lo(q, 3) or ((abs(q[:, 0] - cx) < .2 * r).any() and (q[:, 1] < cy - .25 * r).any()): continue
        st.append((q, float(np.clip(.60 + .24 * np.sin(t) + rng.normal(0, .07), .4, .95))))
    sketch.lay("iris light", 1, st, 5)
    if upper is not None:
        x = np.linspace(cx - r * .86, cx + r * .86, 30); sh = []
        for k in range(5, 15, 2):
            q = np.stack([x, upper(x) + k], 1); q = q[np.hypot(q[:, 0] - cx, q[:, 1] - cy) < r * .97]
            if len(q) > 3: sh.append((q, .10 + .012 * k))
        sketch.lay("lid shadow", 2, sh, 2)
    if glint:
        s = r / 47; sketch.lay("glint", max(2, round(6 * s)), [(np.array([(cx + 1 * s, cy - 18 * s), (cx + 9 * s, cy - 16 * s)]), 1.)], 1); sketch.lay("glint", max(1, round(3 * s)), [(np.array([(cx - 13 * s, cy + 17 * s), (cx - 11 * s, cy + 18 * s)]), 1.)], 1)


# ---------------------------------------------------------------- the reference, enlarged
def enlarge(path, crop=None, width=1280):
    im = cv2.imread(path)
    if crop: x0, y0, x1, y1 = crop; im = im[y0:y1, x0:x1]
    return cv2.resize(im, (width, int(width * im.shape[0] / im.shape[1])), interpolation=cv2.INTER_LANCZOS4)

def grid(im, every=80):
    g = im.copy(); h, w = g.shape[:2]
    for v, n, line, text in ((range(0, w, every), w, lambda q: ((q, 0), (q, h)), lambda q: (q + 2, 10)), (range(0, h, every), h, lambda q: ((0, q), (w, q)), lambda q: (2, q + 12))):
        for q in v: cv2.line(g, *line(q), (0, 0, 255) if q % (every * 5) == 0 else (200, 160, 120), 1); cv2.putText(g, str(q), text(q), 0, .35, (0, 0, 255), 1)
    return g

if __name__ == "__main__":
    a = argparse.ArgumentParser(); a.add_argument("do", choices=("grid",)); a.add_argument("ref"); a.add_argument("out"); a.add_argument("--crop"); a.add_argument("--width", type=int, default=1280); o = a.parse_args()
    im = enlarge(o.ref, tuple(map(int, o.crop.split(","))) if o.crop else None, o.width); cv2.imwrite(o.out + "/ref.png", im); cv2.imwrite(o.out + "/grid.png", grid(im)); print("ref.png and grid.png", im.shape[1], "x", im.shape[0])
