# Build the menu rat (facing the viewer, arms at its sides) from the DRAWN front view:
#   art/front/front-base.png cut by parts_cut.py into art/front/cut-base/, and each dressed copy
#   (art/front/front-<name>.png) into art/front/cut-<name>/.
# Writes public/assets/ratfront/: base.png (light and shade), base-zones.png (R fur, G chest,
# B skin), base--<slot>.<value>.png clothing layers, front.json.
import bpy, json, os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from rig2d_common import load_from, save, resize, ink, zones, shade, added, changed, colour_masks, feet_rule, keep_main, grow, shrink

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
FRONT = os.path.join(ROOT, "art", "front")
OUT = os.path.join(ROOT, "public", "assets", "ratfront")
os.makedirs(OUT, exist_ok=True)

# rows and columns on the 2048 sheet
CHIN_ROW = 400     # neckwear colours are looked for from here down (caps and beanies sit above)
NECK_ROW = 520     # headwear is whatever else is added above this
WAIST_ROW = 1000   # the chest rises above this when the rat breathes
CENTRE_X = 980     # the nose; the rat sways about the line from here to between its feet
FACE = (845, 265, 1115, 480)  # eyes, nose and mouth: a redraw moves them a little, never clothing
HANDS = [(545, 1110, 705, 1375), (1245, 1110, 1400, 1375)]  # below the wrists: never clothing
BOTTOM_FROM = 850  # a "-bottom" copy only dresses from the belly down
OUT_H = 720        # output height of the bare rat, ear tip to sole, in pixels

# Which trait layers each dressed copy becomes:
#   "head"  additions above NECK_ROW          "red" / "gold" / "blue"  additions of that colour
#   "feet:<row>[:<colour>]"  everything changed below that sheet row (shoes; the row is the
#                 shoe's top), leaving out that colour (a trouser hem over a sneaker's collar)
#   "rest"  whatever the other rules did not take
DRESSED = [
    ("face-" + name, {slot + "." + name: "face"})
    for slot, names in (("hairstyle", ("quiff", "spikes")),
                        ("moustache", ("handlebar", "walrus")),
                        ("glasses", ("round", "shades"))) for name in names
] + [
    ("courier-top", {"outfit.utility": "rest"}),
    ("courier-bottom", {"footwear.trainers": "feet:1730:blue", "trousers.utility": "rest"}),
    ("soldier-top", {"neckwear.scarf": "red", "headwear.helmet": "head", "outfit.olive": "rest"}),
    ("soldier-bottom", {"footwear.boots": "feet:1640", "trousers.knees": "rest"}),
    ("street-top", {"neckwear.chain": "gold", "headwear.beanie": "head", "outfit.quilted": "rest"}),
    ("street-bottom", {"footwear.high": "feet:1685:blue", "trousers.denim": "rest"}),
    ("worker-top", {"neckwear.bandana": "blue", "headwear.cap": "head", "outfit.tank": "rest"}),
    ("worker-bottom", {"footwear.work": "feet:1630", "trousers.shorts": "rest"}),
    ("drifter-top", {"outfit.longcoat": "rest"}),
    ("drifter-bottom", {"footwear.wraps": "feet:1718", "trousers.track": "rest"}),
]
for f in os.listdir(OUT):
    if "--" in f:
        os.remove(os.path.join(OUT, f))


def cut(name):
    d = os.path.join(FRONT, "cut-" + name)
    pj = os.path.join(d, "parts.json")
    if not os.path.exists(pj):
        return None
    p = json.load(open(pj))[0]  # the largest island is the rat
    return load_from(d, p["file"]), p["box"]


def place(a, bx, U):
    out = np.zeros((U[3] - U[1], U[2] - U[0], 4), np.float32)
    out[bx[1] - U[1]:bx[1] - U[1] + a.shape[0], bx[0] - U[0]:bx[0] - U[0] + a.shape[1]] = a
    return out


def split(base, dressed, rules, x0, y0, bottom):
    """Cut what a dressed copy adds into its trait layers; (x0, y0) = sheet pixel of canvas (0, 0)."""
    if "face" in rules.values():
        # Only exact-copy accessory sheets may bypass the clothing face guard.
        m = (dressed[..., 3] > .01) & ((np.abs(dressed[..., :3] - base[..., :3]).max(-1) > .015) |
                                     (dressed[..., 3] > base[..., 3] + .01))
        return {key: np.dstack([dressed[..., :3], dressed[..., 3] * m]) for key in rules}
    rows = np.arange(base.shape[0])[:, None] + y0
    cols = np.arange(base.shape[1])[None, :] + x0
    inside = lambda r: (cols >= r[0]) & (cols < r[2]) & (rows >= r[1]) & (rows < r[3])
    where = ~inside(FACE)
    for r in HANDS:
        where &= ~inside(r)
    if bottom:
        where &= rows >= BOTTOM_FROM
    keep = added(base, dressed) & where
    keep &= grow(shrink(keep, 2), 2)  # outline wobble from the redraw is only a few px wide
    colour = colour_masks(dressed[..., :3])
    taken = np.zeros_like(keep)
    out = {}
    for key, rule in rules.items():
        if rule in colour:
            m = keep & (rows >= CHIN_ROW) & shrink(grow(keep & colour[rule], 3), 3)
        elif rule == "head":
            m = keep & (rows < NECK_ROW)
        elif rule.startswith("feet:"):
            m = feet_rule(rule, base, dressed, rows, where)
        else:
            continue
        m &= ~taken
        out[key] = m
        taken |= m
    lines = [int(r_.split(":")[1]) for r_ in rules.values() if r_.startswith("feet:")]
    upper = rows < (min(lines) + 60) if lines else True
    for key, rule in rules.items():
        if rule == "rest":
            out[key] = keep & ~taken & upper
    out = {k: keep_main(v) for k, v in out.items()}
    return {k: np.dstack([dressed[..., :3], dressed[..., 3] * v]) for k, v in out.items() if v.sum() > 200}


a, bx = cut("base")
found = [(n, r, c) for n, r in DRESSED for c in [cut(n)] if c]
print("SHEETS", [n for n, _, _ in found])
U = list(bx)
for _, _, (_, db) in found:
    U = [min(U[0], db[0]), min(U[1], db[1]), max(U[2], db[2]), max(U[3], db[3])]
base = place(a, bx, U)
layers = {}
for n, rules, (d, db) in found:
    for k, v in split(base, place(d, db, U), rules, U[0], U[1], n.endswith("-bottom")).items():
        if k in layers:  # the same item drawn on two sheets: keep both strokes
            rgb_ = np.where((v[..., 3] > layers[k][..., 3])[..., None], v[..., :3], layers[k][..., :3])
            layers[k] = np.dstack([rgb_, np.maximum(layers[k][..., 3], v[..., 3])])
        else:
            layers[k] = v

F = OUT_H / (bx[3] - bx[1])
PAD = 4
h, w = base.shape[:2]
w2, h2 = max(1, round(w * F)), max(1, round(h * F))


def prep(img):
    return ink(np.pad(resize(img, w2, h2), ((PAD, PAD), (PAD, PAD), (0, 0))))


def reach(free):
    """Pixels of `free` connected to the image border through `free`."""
    r = np.zeros_like(free)
    r[0], r[-1], r[:, 0], r[:, -1] = free[0], free[-1], free[:, 0], free[:, -1]
    while True:
        g = grow(r, 1) & free
        if (g == r).all():
            return r
        r = g


small = prep(base)
z, (fur, cream, skin) = zones(small)
# shaded pockets inside the chest patch read as fur: anything fur-classified that the chest
# encloses, below the chin, is chest
below_chin = (np.arange(small.shape[0])[:, None] - PAD) / F + U[1] >= NECK_ROW
flip = fur & ~reach(~cream) & below_chin
fur, cream = fur & ~flip, cream | flip
z[..., 0], z[..., 1] = fur, cream
masks = (fur, cream, skin)
print("chest pockets filled:", int(flip.sum()))
save(shade(small, masks), os.path.join(OUT, "base.png"))
save(z, os.path.join(OUT, "base-zones.png"))
for key, img in layers.items():
    if key.startswith(("hairstyle.", "moustache.")):
        lum = img[..., :3].max(-1)
        bright = np.percentile(lum[img[..., 3] > .5], 90)
        img[..., :3] = np.clip(lum / max(bright, .01), 0, 1)[..., None]
    save(prep(img), os.path.join(OUT, f"base--{key}.png"))
sy = lambda y: round((y - U[1]) * F + PAD, 1)
rig = {
    "w": small.shape[1], "h": small.shape[0],
    "feet": sy(bx[3] - 8),            # the soles (the cut adds a few px of margin)
    "waist": sy(WAIST_ROW),
    "cx": round((CENTRE_X - U[0]) * F + PAD, 1),
    "gear": sorted(layers),
    "source": "drawn front view",
}
json.dump(rig, open(os.path.join(OUT, "front.json"), "w"), indent=1)
print("RESULT " + json.dumps({"F": round(F, 4), **rig}))
