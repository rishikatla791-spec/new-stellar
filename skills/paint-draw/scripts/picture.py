"""Turns any picture into a stroke plan for paint.py, by itself: photo, painting, drawing, logo, cartoon, screenshot.

  py -3.12 picture.py plan IMAGE WORKDIR --hwnd H [--minutes 5] [--focus x0,y0,x1,y1]... [--crop x0,y0,x1,y1] [--paper]
  py -3.12 picture.py fix WORKDIR --hwnd H [--minutes 1.5] [--focus ...]        after drawing: repairs what differs

plan writes target.png (the picture at drawing size), plan.json (for paint.py draw), preview.png (what Paint will show) and
compare.jpg (target, preview, and where they differ), and prints how close they are. fix looks at the real canvas instead of
starting from white paper, says how close the drawing came, and writes fix.json, fix.png and compare.jpg. --hwnd is the
Paint window: the picture is made as big as its canvas shows (--size WxH instead works without Paint). --focus, up to
several times, gives a face, eyes or a sign three times the care. --focus and --crop are in the pixels of IMAGE. --paper
is for a photo or scan of a pencil drawing: the paper becomes white and the lines grey.

How: the picture is painted in coats, wide brush to fine. Each coat reduces it to a few colours, and every patch of one colour
becomes a long zigzag along the grain of the picture, then its edge. Last come thin lines along hair, outlines and folds. Every candidate
stroke is worth (how much nearer it brings the canvas to the picture) / (seconds it takes in Paint), and the best are
taken until the time is used up. So the minutes always go where the eye would see the difference.
"""
import argparse, json, os, sys

import cv2
import numpy as np

from strokes import Sketch, follow, grain, thin, tones, zigzag

SIZE = 1280, 765                                          # fits the canvas in view on a 1920x1080 screen at 125 %
COLOUR, WIDTH, STROKE, POINT = 1.14, .61, .0116, .00145   # seconds in Paint, measured (see paint.py)
POWER = 1.3                                               # above 1: one big mistake counts for more than many small ones
# what, brush, colours, share of the time; for a coat also the blur of the picture and the smallest patch in px
STEPS = (("ground", 16, 1, .05, 3, 1500), ("coat", 16, 12, .10, 5, 250), ("coat", 8, 18, .14, 2.5, 60), ("coat", 4, 24, .18, 1.1, 14), ("coat", 2, 28, .22, .4, 4),
         ("lines", 2, 14, .08), ("lines", 1, 18, .12), ("coat", 1, 28, .16, .01, 2))


def lab(im):
    return cv2.cvtColor(im.astype(np.float32) / 255, cv2.COLOR_BGR2LAB)

def apart(a, b):
    return np.sqrt(((a - b) ** 2).sum(-1))

def wrong(off):
    """How much a colour difference matters: a big one far more than many small ones, as to the eye."""
    return off ** POWER / 10 ** (POWER - 1)

def cost(p):
    return STROKE + POINT * len(p)

def load(path, crop=None, size=SIZE, white=255):
    """The picture as BGR at drawing size, see-through parts on white paper; and its scale and corner."""
    im = cv2.imdecode(np.fromfile(path, np.uint8), cv2.IMREAD_UNCHANGED)
    if im is None: sys.exit(f"STOPPED: {path} is not a picture OpenCV can read")
    if im.dtype == np.uint16: im = (im / 257).astype(np.uint8)
    if im.ndim == 2: im = cv2.cvtColor(im, cv2.COLOR_GRAY2BGR)
    if im.shape[2] == 4:
        a = im[..., 3:].astype(np.float32) / 255; im = (im[..., :3] * a + white * (1 - a)).round().astype(np.uint8)
    x0, y0, x1, y1 = crop or (0, 0, im.shape[1], im.shape[0]); im = im[max(0, y0):y1, max(0, x0):x1]; h, w = im.shape[:2]
    k = min(size[0] / w, size[1] / h); to = max(8, round(w * k)), max(8, round(h * k))
    return cv2.resize(im, to, interpolation=cv2.INTER_AREA if k < 1 else cv2.INTER_CUBIC), k, (max(0, x0), max(0, y0))


class Painter:
    def __init__(self, target, under=None, focus=(), seed=5):
        self.t, (self.h, self.w) = target, target.shape[:2]
        self.s = Sketch(self.w, self.h, under, seed); self.lab = lab(target)
        g = cv2.cvtColor(target, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255; self.fine = grain(g, .8, 2.5)
        c, s = grain(g, 1.5, 8); self.turn = np.stack([c * c - s * s, 2 * c * s], -1).astype(np.float32)     # doubled angle: can be averaged
        self.weight = np.ones((self.h, self.w), np.float32)
        for x0, y0, x1, y1 in focus:
            cv2.ellipse(self.weight, (int((x0 + x1) / 2), int((y0 + y1) / 2)), (max(1, int((x1 - x0) * .6)), max(1, int((y1 - y0) * .6))), 0, 0, 360, 3.0, -1)
        if focus: self.weight = cv2.GaussianBlur(self.weight, (0, 0), 15)
        self.spent = 0.

    def off(self, goal=None):
        return apart(self.lab if goal is None else goal, lab(self.s.view))

    def palette(self, px, n, weight=None):
        """The n colours that stand for these pixels best, pale to dark, in Lab, and as hex."""
        rng = self.s.rng; p = None if weight is None else weight / weight.sum(); cv2.setRNGSeed(3)
        px, p = (px, p) if len(px) > 1 else (px.repeat(2, 0), None); pick = px[rng.choice(len(px), min(len(px), 30000), p=p)].astype(np.float32); n = min(n, len(np.unique(pick.round(1), axis=0)))
        _, mine, cen = cv2.kmeans(pick, n, None, (3, 40, .2), 2, cv2.KMEANS_PP_CENTERS)
        for k in range(n):                                 # a flat colour, as in a logo, is taken exactly and not as an average
            own = pick[mine[:, 0] == k]; val, cnt = np.unique(own.round(1), axis=0, return_counts=True)
            if len(own) and cnt.max() > .25 * len(own): cen[k] = val[cnt.argmax()]
        cen = cen[np.argsort(-cen[:, 0])]
        rgb = (cv2.cvtColor(cen[None], cv2.COLOR_LAB2RGB)[0].clip(0, 1) * 255).round().astype(np.uint8)
        return lab(rgb[None, :, ::-1])[0], ["%02x%02x%02x" % tuple(c) for c in rgb]

    def take(self, name, width, names, offers, share):
        """offers: [(colour number, worth, seconds, strokes)]. Takes the best until the seconds are used; a colour only comes
        in if its strokes also pay for changing to it. Pale to dark."""
        left = share - WIDTH; best = {}
        for o in offers: best.setdefault(o[0], []).append(o)
        def pays(o): return o[1] / o[2]
        rank = sorted(offers, key=pays, reverse=True); used, floor = 0, 0
        seen = set()
        for o in rank:                                     # the price of a second: what the last thing that fits is worth
            used += o[2] + (COLOUR if o[0] not in seen else 0); seen.add(o[0])
            if used > left: floor = pays(o); break
        for k in sorted(best):
            keep = [o for o in best[k] if pays(o) >= floor]; t = sum(o[2] for o in keep)
            if not keep or sum(o[1] for o in keep) < floor * (t + COLOUR) or t + COLOUR > left * 1.05: continue
            self.s.lay(f"{name} {k}", width, [(q, names[k]) for o in keep for q in o[3]]); left -= t + COLOUR; self.spent += t + COLOUR
        self.spent += WIDTH

    def patch(self, m, width, angle):
        """One patch as strokes: round its edge with the brush inside it, then zigzags over the middle."""
        core = cv2.erode(m, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (width, width))) if width > 1 else m; out = []
        for c in cv2.findContours(core, cv2.RETR_CCOMP, cv2.CHAIN_APPROX_NONE)[0]:
            c = c[:, 0].astype(np.float32); out.append(thin(np.vstack([c, c[:1]])) if len(c) > 2 else np.vstack([c, c[-1:] + (1, 0)]))
        r = max(1, round(width * .6)); mid = cv2.erode(core, np.ones((2 * r + 1,) * 2, np.uint8))
        if mid.any(): out += [thin(q) for q in zigzag(mid, width, angle)]
        return out

    def ground(self, n, width, colours, share, blur, least):
        """One quick coat in the picture's middle colour under everything that isn't paper, so no white flecks show through."""
        goal = lab(cv2.GaussianBlur(self.t, (0, 0), blur)); m = ((apart(self.lab, lab(self.s.view)) > 6) & (apart(goal, lab(self.s.view)) > 6)).astype(np.uint8) * 255
        m = cv2.morphologyEx(m, cv2.MORPH_OPEN, np.ones((5, 5), np.uint8)); cnt, labels, stat, _ = cv2.connectedComponentsWithStats(m)
        m = np.isin(labels, [i for i in range(1, cnt) if stat[i, 4] >= least]).astype(np.uint8) * 255
        if not m.any(): return
        _, names = self.palette(np.median(self.lab[m > 0], 0)[None].repeat(9, 0), 1)
        m = cv2.copyMakeBorder(m, 1, 1, 1, 1, cv2.BORDER_CONSTANT); st = [q - 1 for q in self.patch(m, width, -58)]; t = sum(map(cost, st))
        if t < share: self.s.lay("ground", width, [(q, names[0]) for q in st]); self.spent += t + COLOUR + WIDTH

    def coat(self, n, width, colours, share, blur, least):
        goal = lab(cv2.GaussianBlur(self.t, (0, 0), blur)); off = self.off(goal); need = cv2.blur(off, (width, width)) > 2
        if not need.any(): return
        cen, names = self.palette(goal[need], colours, wrong(off * self.weight)[need]); d = np.stack([apart(goal, c) for c in cen]); near = d.argmin(0).astype(np.uint8)
        if width > 2: near = cv2.medianBlur(near, min(15, width | 1))          # specks go to their neighbours, so no holes are left
        # What a patch is worth is measured against the sharp picture, so a blurred edge can't smear over its neighbour.
        gain = (wrong(self.off()) - wrong(apart(self.lab, cen[near]))) * self.weight; need &= cv2.blur(gain, (3, 3)) > .5; free = self.off() > 1.5; offers = []; spread = max(0, width // 3)
        for k in range(len(names)):
            m = ((near == k) & need).astype(np.uint8)
            if width > 2: m = cv2.morphologyEx(m, cv2.MORPH_CLOSE, np.ones((width + 1,) * 2, np.uint8)) & (near == k) & free
            cnt, labels, stat, _ = cv2.connectedComponentsWithStats(m, connectivity=4); worth = np.bincount(labels.ravel(), gain.ravel(), cnt)
            for i in range(1, cnt):
                x, y, w, h, area = stat[i]
                if area >= least: offers.append((k, worth[i], STROKE * 1.5 + POINT * (8 + area / width / 12), i, labels, (x, y, w, h)))
        offers.sort(key=lambda o: -o[1] / o[2]); made, t = [], 0
        for k, worth, guess, i, labels, (x, y, w, h) in offers:
            if t > share * 1.6: break
            p = width + spread + 2; x0, y0, x1, y1 = max(0, x - p), max(0, y - p), min(self.w, x + w + p), min(self.h, y + h + p); cut = np.s_[y0:y1, x0:x1]
            m = (labels[cut] == i).astype(np.uint8); ax, ay = self.turn[cut][m > 0].mean(0); angle = np.degrees(np.arctan2(ay, ax)) / 2 if np.hypot(ax, ay) > .25 else -58
            if spread: m = cv2.dilate(m, np.ones((2 * spread + 1,) * 2, np.uint8)) & (near[cut] >= k) & free[cut]      # under its darker neighbours, never over what is right already
            m = cv2.copyMakeBorder(m.astype(np.uint8) * 255, 1, 1, 1, 1, cv2.BORDER_CONSTANT)
            st = [q + (x0 - 1, y0 - 1) for q in self.patch(m, width, angle)]
            if st: c = sum(map(cost, st)); made.append((k, worth, c, st)); t += c
        self.take(f"coat {n}", width, names, made, share)

    def lines(self, n, width, colours, share, weakest=5):
        """Thin lines where the canvas is still off, from the worst place on, each along the grain while the colour holds."""
        off = self.off() * self.weight; soft = cv2.blur(off, (width, width)) if width > 1 else off; used = np.zeros((self.h, self.w), np.uint8); found, t = [], 0
        peak = soft >= cv2.dilate(soft, np.ones((3, 3), np.uint8)) - .5; ys, xs = np.where(peak & (soft > weakest)); order = np.argsort(-soft[ys, xs]); L = self.lab
        for i in order:
            if t > share * 1.7: break
            x, y = int(xs[i]), int(ys[i])
            if used[y, x]: continue
            c = L[y, x]; ok = lambda a, b: not used[int(b), int(a)] and soft[int(b), int(a)] > weakest * .7 and abs(L[int(b), int(a)] - c).sum() < 16
            p = np.array(follow(x, y, self.fine, 1.5, 60, ok), np.float32)
            if len(p) < 3: continue
            cv2.polylines(used, [p.round().astype(np.int32)], False, 1, width); q = thin(p); ix = p[:, 1].astype(int), p[:, 0].astype(int)
            found.append((q, L[ix].mean(0), ix)); t += cost(q)
        if not found: return
        cen, names = self.palette(np.array([f[1] for f in found]), colours); offers = []; raw = off
        for q, c, ix in found:
            k = int(apart(cen, c).argmin()); worth = float((wrong(raw[ix]) - wrong(apart(L[ix], cen[k]) * self.weight[ix])).sum()) * 1.5 * width
            if worth > 0: offers.append((k, worth, cost(q), [q]))
        self.take(f"lines {n}", width, names, offers, share)

    def paint(self, seconds):
        self.few = min(1, (seconds / 300) ** .8)           # in a short drawing, changing colours would eat all the time
        for n, step in enumerate(STEPS):
            self.step(n, step, (seconds - self.spent) * step[3] / sum(q[3] for q in STEPS[n:]))      # what an easy step leaves over goes to the rest
        for n, step in enumerate((STEPS[4], STEPS[6], STEPS[7], STEPS[6]), len(STEPS)):             # and what is left at the end to more detail
            self.step(n, step, seconds - self.spent)

    def step(self, n, step, share):
        what, width, colours, _, *more = step
        if share < 4: return
        getattr(self, what)(n, width, max(3, round(colours * self.few)), share, *more)
        print(f"{what} {width} px: {self.spent:.0f} s, colour off by {self.off().mean():.2f}", flush=True)


def likeness(a, b):
    """(mean colour difference in Lab: 2 can just be seen, structure 0..1 where 1 is the same picture)"""
    x, y = [cv2.cvtColor(i, cv2.COLOR_BGR2GRAY).astype(np.float32) for i in (a, b)]; g = lambda i: cv2.GaussianBlur(i, (0, 0), 1.5)
    mx, my = g(x), g(y); sx, sy, sxy = g(x * x) - mx * mx, g(y * y) - my * my, g(x * y) - mx * my
    return float(apart(lab(a), lab(b)).mean()), float(((2 * mx * my + 6.5) * (2 * sxy + 58.5) / ((mx * mx + my * my + 6.5) * (sx + sy + 58.5))).mean())

def compare(path, target, view, focus=()):
    """target with the focus boxes, view and the difference (bright is wrong) in one picture, small enough to look at."""
    heat = cv2.applyColorMap((np.clip(cv2.blur(apart(lab(target), lab(view)), (5, 5)) / 40, 0, 1) * 255).astype(np.uint8), cv2.COLORMAP_INFERNO)
    target = target.copy()
    for b in focus: cv2.rectangle(target, (int(b[0]), int(b[1])), (int(b[2]), int(b[3])), (255, 0, 255), 2)
    im = (np.hstack if target.shape[1] < target.shape[0] * 1.2 else np.vstack)([target, view, heat]); k = min(1, 1900 / max(im.shape))
    cv2.imwrite(path, cv2.resize(im, None, fx=k, fy=k, interpolation=cv2.INTER_AREA), [cv2.IMWRITE_JPEG_QUALITY, 85])

def close(target, view):
    return "colour off by %.1f (2 can just be seen), structure %.0f %% the same" % (likeness(target, view)[0], likeness(target, view)[1] * 100)

def canvas(hwnd, size=None):
    """Without size: how big a picture the canvas in view has room for. With it: what the canvas shows where paint.py puts that picture."""
    import paint
    L = paint.layout(hwnd); x, y, w, h = L["canvas"]; h = L["bottom"] - y
    if size is None: return w - 6, h - 6
    if size[0] > w or size[1] > h: raise paint.Stop("the canvas in view is now smaller than the drawing: maximise Paint again")
    return paint.grab(hwnd, x + (w - size[0]) // 2, y + (h - size[1]) // 2, *size)

def main(o):
    o.about = ""; os.makedirs(o.folder, exist_ok=True); where = f"{o.folder}/target.json"; under = None
    if o.do == "plan":
        target, k, corner = load(o.image, o.crop, o.size or (canvas(o.hwnd) if o.hwnd else SIZE))
        o.about = f"One pixel of the picture is drawn as {k:.2f} px; focus and crop count in the picture's own pixels."
        if o.paper: target = cv2.cvtColor((tones(target) * 255).astype(np.uint8), cv2.COLOR_GRAY2BGR)
        cv2.imwrite(f"{o.folder}/target.png", target); json.dump(dict(scale=k, corner=corner), open(where, "w"))
    else:
        if not os.path.exists(where): sys.exit(f"STOPPED: {o.folder} holds no plan made by picture.py plan")
        target = cv2.imread(f"{o.folder}/target.png"); d = json.load(open(where)); k, corner = d["scale"], d["corner"]
        under = cv2.imread(o.canvas) if o.canvas else canvas(o.hwnd, target.shape[1::-1]) if o.hwnd else None
        if under is None or under.shape != target.shape: sys.exit("STOPPED: give --hwnd, or --canvas with a picture of the canvas exactly as big as target.png")
        cv2.imwrite(f"{o.folder}/canvas.png", under); print("The drawing in Paint now:", close(target, under), flush=True)
    focus = [((x0 - corner[0]) * k, (y0 - corner[1]) * k, (x1 - corner[0]) * k, (y1 - corner[1]) * k) for x0, y0, x1, y1 in o.focus]
    p = Painter(target, under, focus); p.paint(o.minutes * 60); name, picture = ("plan", "preview") if o.do == "plan" else ("fix", "fix")
    compare(f"{o.folder}/compare.jpg", target, p.s.view, focus)
    if not p.s.plan: sys.exit("STOPPED: the picture is blank, so there is nothing to draw" if o.do == "plan" else "DONE nothing left to repair that is worth the time")
    json.dump(dict(width=p.w, height=p.h, groups=p.s.plan), open(f"{o.folder}/{name}.json", "w")); cv2.imwrite(f"{o.folder}/{picture}.png", p.s.view)
    print(f"DONE {os.path.abspath(o.folder)}{os.sep}{name}.json: {len(p.s.plan)} groups, {sum(len(g['strokes']) for g in p.s.plan)} strokes, about {p.spent:.0f} s to draw. It will be {close(target, p.s.view)}. " + o.about)

if __name__ == "__main__":
    a = argparse.ArgumentParser(); box = lambda s: tuple(int(float(v)) for v in s.split(",")); sub = a.add_subparsers(dest="do", required=True)
    p = sub.add_parser("plan"); p.add_argument("image"); p.add_argument("folder"); p.add_argument("--crop", type=box); p.add_argument("--size", type=lambda s: tuple(map(int, s.lower().split("x")))); p.add_argument("--minutes", type=float, default=5); p.add_argument("--paper", action="store_true")
    f = sub.add_parser("fix"); f.add_argument("folder"); f.add_argument("--canvas"); f.add_argument("--minutes", type=float, default=1.5)
    for q in (p, f): q.add_argument("--focus", type=box, action="append", default=[]); q.add_argument("--hwnd", type=int)
    try: main(a.parse_args())
    except RuntimeError as e: sys.exit(f"STOPPED: {e}")
