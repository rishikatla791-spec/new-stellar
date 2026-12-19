"""Pass 2, on top of preview.png: depth between the locks, lid light, whiskers. Writes finish.json, finish.png."""
from target import *
from strokes import Sketch, hatch, at
b = build(); tone, flow, body = b["tone"], b["flow"], G(b["body"], 2)
s = Sketch(W, H, under="preview.png", seed=11); rng = s.rng; clip = lambda q: np.clip(q, [0, 0], [W - 1, H - 1])

def walk(x, y, l, n=6, bend=0.):
    p = [(x, y)]
    for k in range(n - 1):
        a = np.arctan2(at(flow[1], x, y), at(flow[0], x, y)) + bend * k / n; x += np.cos(a) * l / (n - 1); y += np.sin(a) * l / (n - 1); p.append((x, y))
    return clip(np.array(p))
def scatter(weight, count):
    p = (weight / weight.sum()).ravel(); i = rng.choice(len(p), count, p=p, replace=False); return zip((i % W).astype(float), (i // W).astype(float))

free = (b["nose"] < .1) & (cv2.dilate(b["eye"], np.ones((31, 31))) < .1) & (b["head"] > .6)
# 1. depth: long dark hairs in the hollows (beside the nose, under the cheek, under the lip), long pale ones on the crests
hollow = free * (np.clip(blob(68, 400, 18, 80, .1) + blob(212, 600, 26, 80, .3) + .9 * blob(60, 694, 130, 12) + .8 * blob(300, 690, 90, 40) + .6 * blob(372, 330, 24, 140), 0, 1) ** 1.5)
s.lay("hollows", 1, [(walk(x, y, rng.uniform(16, 34), bend=rng.normal(0, .3)), rng.uniform(.16, .40)) for x, y in scatter(hollow, 420)], 4)
crest = free * (np.clip(blob(0, 400, 22, 110) + blob(240, 470, 70, 60, .5) + blob(330, 480, 50, 110) + .7 * blob(290, 650, 60, 50) + .8 * blob(0, 722, 90, 14) + .5 * blob(120, 130, 120, 60), 0, 1) ** 1.5)
s.lay("crests", 1, [(walk(x, y, rng.uniform(16, 40), bend=rng.normal(0, .35)), rng.uniform(.90, 1.)) for x, y in scatter(crest, 420)], 2, dark_last=False)

# 2. the lids: a soft light on the black rim makes it skin, not ink
for sd in (-1, 1):
    u, l = lids(sd)
    s.lay("lid light", 1, [(along(lambda x: u(x) - k, *np.sort(MID + sd * S * np.array(r_)), 24), v) for k, r_, v in ((5, (122, 196), .36), (6, (134, 186), .46))], 2)

# 3. whiskers: white where they cross the face, with a thin shadow; grey once they leave it for the paper
over, fine, shadow, paper = [], [], [], []
def whisker(root, pull, tip, thin_=False):
    q = bezier(root, pull, tip, 40); on = np.array([0 <= x < W and 0 <= y < H and at(body, x, y) > .35 for x, y in q]); q = q[(q[:, 0] > 2) & (q[:, 0] < W - 3) & (q[:, 1] > 2) & (q[:, 1] < H - 3)]
    if len(q) < 8: return
    last = max([i for i in range(len(q)) if at(body, *q[i]) > .35] + [0])
    (fine if thin_ else over).append(q[1:last + 2]); shadow.append(q[4:last + 1] + (0, 2.2))
    if len(q) - last > 3: paper.append(q[last:])
for u, y in b["dots"]:
    if u < 104: continue
    for sd in (-1, 1):
        if rng.random() < .12: continue
        row = np.interp(y, [560, 625], [-.16, .52]) + rng.normal(0, .05); L = rng.uniform(250, 400) * np.interp(u, [100, 200], [1.05, .85])
        tip = (u + L * np.cos(row), y + L * np.sin(row) + rng.uniform(16, 46)); pull = (u + L * .5 * np.cos(row - .22), y + L * .5 * np.sin(row - .22)); whisker(*[tuple(full([p], sd)[0]) for p in ((u, y), pull, tip)])
for sd in (-1, 1):                                        # a few over the eyes
    for k in range(5):
        u, y = 122 + 13 * k + rng.normal(0, 3), 184 - 3 * (k % 3) * 2; L = rng.uniform(80, 140); a = -1.45 + .2 * k + rng.normal(0, .06); whisker(*[tuple(full([p], sd)[0]) for p in ((u, y), (u + L * .3 * np.cos(a), y + L * .6 * np.sin(a)), (u + L * np.cos(a + .25), y + L * np.sin(a + .25)))], thin_=True)
s.lay("whisker shadow", 1, [(q, .20) for q in shadow if len(q) > 3], 1)
s.lay("whiskers", 2, [(q[:int(len(q) * .6)], 1.) for q in over if len(q) > 5], 1); s.lay("whiskers", 1, [(q, 1.) for q in over + fine], 1)
s.lay("whiskers on paper", 1, [(q, .42) for q in paper], 1)
s.save("finish.json", "finish.png")
v = s.view; big = lambda a: cv2.resize(a, None, fx=2.1, fy=2.1, interpolation=cv2.INTER_CUBIC); cv2.imwrite("z_eyes.png", big(v[130:400, 340:940])); cv2.imwrite("z_nose.png", big(v[470:760, 360:920]))
