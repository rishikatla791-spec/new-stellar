"""The tiger as arrays: tone (0 black .. 1 paper), direction the fur grows, hair length, masks.
Half-face coordinates: u = distance outward from the middle line, y down. 1280 x 760."""
import os, sys; sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "scripts"))
import numpy as np, cv2
from scipy.interpolate import PchipInterpolator
from scipy.ndimage import gaussian_filter as G
from strokes import spline, curve, along, ring, bezier

W, H, MID = 1280, 760, 640
S, TOP = 1.08, 238                                  # how close up: scale of the face, and where the eye line (y = 250 in face units) sits
PY, X = np.mgrid[0:H, 0:W].astype(np.float32); Y = (PY - TOP) / S + 250; U = np.abs(X - MID) / S; SIDE = np.where(X < MID, -1, 1)
ss = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
def noise(s, seed):
    n = G(np.random.default_rng(seed).standard_normal((H, W)).astype(np.float32), s); return n / n.std()
def blob(u, y, ru, ry, ang=0., side=0):
    """A soft spot in half-face coordinates, on both sides (or one)."""
    c, s = np.cos(ang), np.sin(ang); a, b = U - u, Y - y
    m = np.exp(-(((a * c + b * s) / ru) ** 2 + ((-a * s + b * c) / ry) ** 2))
    return m if not side else m * (SIDE == side)
def full(p, side): p = np.array(p, float); return np.stack([MID + side * S * p[:, 0], TOP + S * (p[:, 1] - 250)], 1)
def poly(p):
    m = np.zeros((H, W), np.uint8); cv2.fillPoly(m, [np.round(np.array(p) * 16).astype(np.int32)], 255, cv2.LINE_AA, 4); return m.astype(np.float32) / 255
def ribbon(p, w, n=70):
    """A line whose width changes along it: the shape of one stripe."""
    q = spline(p, n); d = np.gradient(q, axis=0); d /= np.hypot(*d.T)[:, None] + 1e-6; k = np.linspace(0, len(w) - 1, n)
    r = PchipInterpolator(range(len(w)), np.array(w) * S)(k)[:, None] / 2 * (1 + .16 * np.sin(np.arange(n) * .9 + len(p)))[:, None]
    nrm = np.stack([-d[:, 1], d[:, 0]], 1); return poly(np.vstack([q + nrm * r, (q - nrm * r)[::-1]]))

# ---------------------------------------------------------------- measured once, used everywhere
EX, EY, ER = 159, 250, 53
UP = [(90, 292), (99, 263), (120, 233), (148, 213), (178, 205), (205, 209), (226, 227)]
LO = [(90, 292), (110, 294), (134, 299), (158, 299), (184, 288), (208, 263), (226, 227)]
NOSE = [(0, 507), (34, 500), (66, 501), (88, 513), (91, 532), (78, 552), (54, 566), (30, 575), (12, 588), (0, 592)]
MOUTH = [(0, 620), (12, 638), (40, 657), (88, 669), (134, 668), (168, 673), (190, 689)]
# stripes: points, widths, darkness
STRIPES = [
 ([(16, 205), (44, 176), (92, 146), (150, 134), (212, 146), (252, 172)], (3, 9, 13, 13, 9, 1)),
 ([(10, 158), (48, 124), (104, 98), (170, 88), (236, 102), (282, 132)], (4, 14, 17, 15, 10, 1)),
 ([(8, 108), (50, 76), (110, 52), (178, 44), (240, 56)], (4, 15, 18, 13, 1)),
 ([(8, 58), (54, 28), (116, 8), (180, 2)], (4, 15, 17, 10)),
 ([(60, 196), (92, 176), (134, 163), (172, 163)], (1, 6, 6, 1)),
 ([(70, 126), (112, 114), (150, 110)], (1, 5, 1)),
 ([(74, 78), (120, 66), (160, 64)], (1, 5, 1)),
 ([(26, 318), (20, 280), (24, 244), (40, 214)], (1, 6, 6, 1)),
 ([(44, 262), (50, 236), (64, 214)], (1, 5, 1)),
 ([(230, 222), (266, 208), (308, 214), (346, 240), (368, 274)], (12, 10, 12, 10, 1)),
 ([(256, 250), (300, 260), (340, 292), (362, 336), (366, 378)], (1, 10, 15, 12, 1)),
 ([(226, 290), (276, 308), (318, 350), (338, 404), (336, 462)], (1, 9, 16, 15, 1)),
 ([(236, 346), (272, 376), (294, 424), (296, 478), (280, 524)], (1, 9, 14, 11, 1)),
 ([(204, 356), (232, 392), (244, 432), (240, 470)], (1, 6, 7, 1)),
 ([(398, 296), (418, 350), (420, 408), (404, 458)], (1, 15, 16, 1)),
 ([(386, 452), (394, 506), (376, 560), (340, 608)], (1, 17, 17, 1)),
 ([(332, 512), (330, 562), (304, 612), (264, 646)], (1, 14, 14, 1)),
 ([(344, 636), (312, 682), (268, 716), (226, 732)], (1, 15, 13, 1)),
 ([(264, 566), (256, 606), (230, 640)], (1, 8, 1)),
 ([(288, 172), (330, 178), (368, 204), (392, 244)], (1, 13, 13, 1)),
 ([(268, 120), (316, 128), (356, 146)], (1, 11, 2)),
 ([(318, 400), (322, 440), (312, 486)], (1, 5, 1)),
 ([(356, 392), (376, 440), (374, 486)], (1, 9, 1)),
 ([(246, 190), (282, 188), (318, 196)], (1, 5, 1)),
]
CENTRE = [([(0, 214), (0, 170), (0, 120)], (1, 8, 2)), ([(0, 108), (0, 70), (0, 24)], (1, 9, 3)), ([(-9, 300), (0, 268), (9, 300)], (1, 4, 1))]
# which way the fur grows: (u, y) -> (outward, down)
FLOW = [(0,480,0,-1),(40,430,.15,-1),(0,380,0,-1),(45,340,.2,-1),(0,200,0,-1),(60,170,.35,-1),(0,40,0,-1),(150,110,.55,-1),(90,40,.35,-1),(240,110,.9,-.8),(200,20,.5,-1),
 (150,185,.4,-1),(70,262,.1,-1),(240,212,1,-.35),(150,318,1,.22),(205,318,1,.3),(96,330,.7,-.15),(270,290,1,.28),(330,200,1,-.15),(400,240,1,.15),(300,400,.95,.6),(230,440,1,.5),(380,330,1,.5),
 (400,470,.8,.9),(330,560,.7,1),(250,620,.7,1),(270,710,.5,1),(200,700,.5,1),(110,440,.9,.2),(150,400,1,.25),(120,510,1,.1),(60,600,.5,.9),(110,590,.95,.5),(170,570,1,.45),(150,630,.8,.8),(0,700,0,1),(60,690,.35,1),(0,650,0,1),(120,700,.5,1)]

def grow():
    """The direction field: each measured direction counts by closeness."""
    w = np.zeros((H, W), np.float32); a, b = w.copy(), w.copy()
    for u, y, du, dy in FLOW:
        k = 1 / (((U - u) ** 2 + (Y - y) ** 2) / 900 + 1) ** 2; n = np.hypot(du, dy); a += k * du / n; b += k * dy / n
    a, b = G(a, 6) * np.where(U < 1, 0, 1), G(b, 6); t = np.arctan2(b, a) + .13 * noise(26, 4) + .07 * noise(8, 5)
    return (np.cos(t) * SIDE).astype(np.float32), np.sin(t).astype(np.float32)

def streak(n, flow, steps=11, d=1.6):
    """Noise smeared along the fur: locks and gaps."""
    out = n.copy()
    for s in (-1, 1):
        px, py = X.copy(), PY.copy()
        for _ in range(steps):
            fx, fy = [cv2.remap(f, px, py, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REPLICATE) for f in flow]; px += s * d * fx; py += s * d * fy
            out += cv2.remap(n, px, py, cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
    return out / out.std()

def lids(side):
    f = [PchipInterpolator(*np.array(p, float).T) for p in (UP, LO)]
    return [lambda x, g=g: TOP + S * (g(np.clip(side * (np.asarray(x, float) - MID) / S, 90, 226)) - 250) for g in f]

EDGE = PchipInterpolator([-10, 90, 170, 250, 340, 430, 520, 610, 690, 770], [330, 372, 404, 428, 446, 448, 428, 378, 306, 226])   # half width of the head

def build():
    rng = np.random.default_rng(8); flow = grow()
    e_ = poly(full([(196, 12), (214, -60), (420, -60), (420, 10), (404, 84), (368, 138), (320, 150), (250, 90)], 1)) + poly(full([(196, 12), (214, -60), (420, -60), (420, 10), (404, 84), (368, 138), (320, 150), (250, 90)], -1)); e_ = G(e_, 5); ax, ay = U - 268, Y - 128; m = np.hypot(ax, ay) + 1
    flow = tuple(f * (1 - e_) + e_ * g for f, g in zip(flow, (SIDE * ax / m, ay / m))); m = np.hypot(*flow) + 1e-6; flow = tuple((f / m).astype(np.float32) for f in flow)
    warp = [5 * noise(22, 1), 5 * noise(22, 2)]
    head = np.clip((EDGE(Y) + 6 * noise(14, 9) - U) / 26, 0, 1).astype(np.float32)
    # ---- where the coat is white
    white = np.zeros((H, W), np.float32)
    for q, a in ((blob(158, 182, 70, 27, -.06), 1.3), (blob(150, 330, 80, 24, .12), 1.1), (blob(236, 470, 96, 88, .5), 1.), (blob(116, 596, 112, 74), 1.3), (blob(0, 700, 150, 70), 1.3), (blob(292, 640, 110, 100), 1.), (blob(318, 316, 70, 40, .3), .7), (blob(380, 430, 50, 60), .6), (blob(400, 540, 70, 100), .6), (blob(330, 210, 60, 16, .3), .6), (blob(0, 150, 14, 60), .0)):
        white = 1 - (1 - white) * (1 - np.clip(a * q, 0, 1))
    white = ss(.28, .78, white + .05 * streak(noise(1.2, 3), flow))
    t = .64 + .325 * white
    # ---- form: light from the upper left
    sh = np.zeros_like(t)
    for q, a in ((blob(66, 400, 18, 95, .10), .42), (blob(78, 316, 24, 44, .2), .34), (blob(112, 478, 40, 34, -.6), .16), (blob(150, 203, 84, 16, -.12), .12), (blob(206, 600, 26, 74, .30), .42), (blob(60, 692, 130, 15), .50), (blob(150, 520, 60, 16, .5), .22), (blob(330, 470, 40, 90, .2), .16), (blob(270, 250, 50, 40), .12), (blob(250, 700, 90, 40), .25),
                 (blob(0, 610, 14, 30), .34), (blob(236, 236, 46, 34), .16), (blob(150, 760, 130, 34), .32), (blob(0, 240, 34, 70), .10), (blob(118, 300, 60, 12, .05), .22)): sh = 1 - (1 - sh) * (1 - a * q)
    sh = 1 - (1 - sh) * (1 - .24 * ss(90, 0, EDGE(Y) - U)); sh = 1 - (1 - sh) * (1 - .12 * ss(40, 360, X - MID))
    li = .50 * blob(0, 400, 24, 130) + .12 * blob(60, 130, 120, 70) + .16 * blob(210, 380, 60, 40) + .35 * blob(96, 590, 66, 40) + .3 * blob(160, 182, 50, 14) + .25 * blob(150, 330, 50, 12)
    t = np.clip(t * (1 - sh) + li * (1 - t), 0, 1)
    # ---- ears, behind the head
    ear = np.zeros_like(t)
    for s in (-1, 1):
        ear = np.maximum(ear, poly(full(spline([(196, 12), (214, -60), (300, -110), (390, -70), (420, 10), (404, 84), (368, 138), (320, 150)], 80), s)))
    inner = poly(full(spline([(238, 40), (250, -20), (310, -60), (368, -20), (382, 30), (362, 86), (322, 112), (280, 96)], 80), 1)) + poly(full(spline([(238, 40), (250, -20), (310, -60), (368, -20), (382, 30), (362, 86), (322, 112), (280, 96)], 80), -1))
    earhair = np.clip(blob(262, 62, 46, 80, .5) * 1.2, 0, 1)
    te = .58 + .0 * t; te = te * (1 - inner) + (.15 + .6 * earhair) * inner; te = G(te, 2.5)
    brow = np.clip((138 - .18 * 0 - Y) / 1, 0, 1)                                       # only above the skull
    skull = np.clip((PchipInterpolator([0, 120, 200, 260, 310, 350, 420, 700], [-90, -70, -20, 40, 100, 140, 200, 420])(U) - Y) / -14, 0, 1).astype(np.float32)
    head = head * skull; body = np.maximum(head, ear)
    # ---- stripes
    st = np.zeros_like(t)
    for p, w in STRIPES:
        for s in (-1, 1):
            j = np.array(p, float); j[1:] += rng.normal(0, 3.2, j[1:].shape); st = np.maximum(st, ribbon(full(j, s), np.array(w) * rng.uniform(1.0, 1.25)))
    for p, w in CENTRE: st = np.maximum(st, ribbon(full(np.array(p, float) + rng.normal(0, 2, (len(p), 2)), 1), w))
    jag = 1.6 * streak(noise(1.1, 12), flow, 9); st = cv2.remap(st, (X + warp[0] + jag * flow[0]).astype(np.float32), (PY + warp[1] + jag * flow[1]).astype(np.float32), cv2.INTER_LINEAR); st = G(st, .9)
    t = t * (1 - st) + (.13 + .05 * noise(5, 13).clip(-1, 2)) * st
    # ---- whisker rows on the muzzle
    dots = []
    for r, (y0, n) in enumerate(((562, 4), (582, 5), (602, 5), (621, 4))):
        for k in range(n): dots.append((88 + 23 * k + 7 * (r % 2) + rng.normal(0, 2), y0 + .0 * k + 5 * np.sin(k * .8) + rng.normal(0, 1.5)))
    for u, y in dots: t = t * (1 - .62 * blob(u, y, 5.5, 3.6, .3))
    t = t * head + te * (1 - head) * ear + (1 - head) * (1 - ear); t = t * (1 - .5 * blob(330, 138, 70, 16, .72) * body)
    # ---- nose, mouth
    nm = np.maximum(poly(full(NOSE, 1)), poly(full(NOSE, -1))); n_ = .50 + .30 * blob(0, 522, 40, 12) + .24 * blob(52, 512, 24, 6) + .22 * blob(80, 546, 14, 7, -.8) - .20 * ss(540, 590, Y) + .02 * noise(1.6, 20)
    nost = sum(ribbon(full([(22, 560), (38, 558), (58, 550), (74, 536), (82, 522), (76, 514)], s), (8, 20, 17, 11, 6, 1)) for s in (-1, 1)); n_ = n_ * (1 - G(nost, 1.2)) + .06 * G(nost, 1.2)
    deep = (nost > .5).astype(np.float32); nm = G(nm, 1.); t = t * (1 - nm) + n_ * nm
    for s in (-1, 1): m = G(ribbon(full(MOUTH, s), (3, 6, 9, 11, 10, 6, 1)), 1.); t = t * (1 - m) + .08 * m; deep = np.maximum(deep, m); lips = np.maximum(m, lips) if s == 1 else m
    # ---- eyes: the black surround, the ball is drawn by hand
    eye = np.zeros_like(t)
    for s in (-1, 1):
        u, l = lids(s); xs = np.linspace(90, 226, 60); xs = MID + s * S * xs; a = np.stack([xs, u(xs)], 1); b = np.stack([xs, l(xs)], 1)[::-1]; e = poly(np.vstack([a, b])); eye = np.maximum(eye, e)
        rim = G(cv2.dilate(e, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (21, 21))), 1.2); tear = G(ribbon(full([(108, 286), (88, 300), (75, 322), (70, 350), (74, 384)], s), (14, 16, 13, 7, 1)), 1.2); tail = G(ribbon(full([(214, 228), (236, 216), (262, 206)], s), (16, 13, 3)), 1.)
        rim = np.maximum(np.maximum(rim, tear), tail); t = t * (1 - rim) + .09 * rim; deep = np.maximum(deep, rim * (1 - e))
        e = G(e, .7); t = t * (1 - e) + (.34 - .22 * np.exp(-np.clip(PY - u(X), 0, None) / 9).astype(np.float32)) * e
    lock = streak(noise(1.5, 30), flow, 12); fine = streak(noise(.8, 31), flow, 8); hairy = body * (1 - np.maximum(nm, eye))
    tex = t * (1 + (.10 * lock + .07 * fine) * hairy) - .035 * np.clip(lock, 0, 2) * hairy
    # ---- how long the hair is: short on the nose, long in the ruff
    long = 12 + 20 * ss(120, 430, U) + 10 * ss(430, 720, Y) * ss(120, 300, U) + 6 * ss(220, 40, Y) - 3 * blob(0, 420, 70, 90) + (14 * ss(430, 280, U) + 10) * ear * (1 - head)
    return dict(tone=np.clip(t, .04, 1).astype(np.float32), tex=np.clip(tex, .04, 1).astype(np.float32), flow=flow, long=long.astype(np.float32), body=body, head=head, ear=ear * (1 - head), inner=inner * (1 - head), nose=nm, eye=eye, stripes=st, deep=deep, lips=lips, dots=np.array(dots))

if __name__ == "__main__":
    b = build(); cv2.imwrite("target.png", (b["tex"] * 255).astype(np.uint8))
