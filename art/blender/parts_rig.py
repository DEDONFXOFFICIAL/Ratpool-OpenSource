# Build the in-match rat from the DRAWN parts sheet (art/parts/cut/part_*.png):
# scale to the game's 4 px per rig unit, ink outline, fur/chest/skin zone maps, joints -> rig.json.
# Joint points were picked on art/parts/parts-sheet.png (sheet pixels, y down).
import bpy, json, os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from rig2d_common import load_from, save, resize, ink, zones, shade, added, changed, colour_masks, feet_rule, keep_main, grow, shrink

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
ART = os.path.join(ROOT, "art")
CUT = os.path.join(ART, "parts", "cut")
OUT = os.path.join(ROOT, "public", "assets", "rat2d")
boxes = {p["file"]: p["box"] for p in json.load(open(CUT + r"\parts.json"))}
FILES = {"torso": "part_0.png", "head": "part_1.png", "leg": "part_2.png", "tail": "part_3.png", "arm": "part_4.png"}

# joints on the sheet
HIP = (1137, 860)            # torso: hip joint = the rig root
NECK_SOCKET = (1208, 183)    # torso: where the head's neck stump sits (a little inside the socket)
SHOULDER = (1137, 328)       # torso: shoulder ball
TAIL_ROOT = (1062, 900)      # torso: back of the rump
PIVOT = {
    "torso": HIP,
    "head": (458, 625),      # bottom of the neck stump
    "leg": (788, 1188),      # hip ball of the leg
    "tail": (1262, 1638),    # thick root of the tail (sheet coords before the flip)
    "arm": (174, 906),       # shoulder ball of the arm
}
LEG_AT = (1185, 900)         # torso: under the middle of the pelvis, where the thighs join
AT = {"torso": HIP, "head": NECK_SOCKET, "leg": LEG_AT, "tail": TAIL_ROOT, "arm": SHOULDER}
FIST = (778, 942)            # arm: centre of the gripping fist
HEIGHT_UNITS = 70.0          # ear tip to toe, in rig units (the old rat stood ~67)
PX = 4                       # pixels per rig unit
SHEET_HEIGHT = (PIVOT["head"][1] - boxes["part_1.png"][1]) + (LEG_AT[1] - NECK_SOCKET[1]) + \
               (boxes["part_2.png"][3] - PIVOT["leg"][1])
F = HEIGHT_UNITS * PX / SHEET_HEIGHT   # sheet px -> output px


def load(name):
    return load_from(CUT, name)


for f in os.listdir(OUT):  # the gear layers belonged to the 3D body
    if "--" in f:
        os.remove(os.path.join(OUT, f))
rig = {"pxPerLogical": PX, "parts": {}, "source": "drawn parts sheet"}
# ---- clothing: copies of the parts sheet drawn dressed, cut into art/parts/cut-<name>/
# Each sheet says, per body part, which trait layers its additions become and how to split them:
#   "all"  everything this sheet adds to that part
#   "red" / "gold" / "blue"  additions of that colour (a scarf, a chain, a bandana on a top)
#   "rest" whatever the other rules on that part did not take
#   "feet" additions below the ankle (shoes); "above" the rest of the leg (trousers)
#   "feet:<row>[:<colour>]" shoes from that sheet row down, leaving out that colour (see feet_rule)
DRESSED = [
    ("cut-face-" + name, {"head": {slot + "." + name: "face"}})
    for slot, names in (("hairstyle", ("quiff", "spikes")),
                        ("moustache", ("handlebar", "walrus")),
                        ("glasses", ("round", "shades"))) for name in names
] + [
    ("cut-courier-top", {"torso": {"outfit.utility": "all"}}),
    ("cut-courier-bottom", {"torso": {"trousers.utility": "all"},
                            "leg": {"footwear.trainers": "feet:1730:blue", "trousers.utility": "above"}}),
    ("cut-soldier", {"head": {"headwear.helmet": "all"},
                     "torso": {"neckwear.scarf": "red", "outfit.olive": "rest"},
                     "arm": {"outfit.olive": "all"},
                     "leg": {"footwear.boots": "feet:1660", "trousers.knees": "above"}}),
    ("cut-trousers", {"torso": {"trousers.knees": "all"}}),
    ("cut-street-top", {"head": {"headwear.beanie": "all"},
                        "torso": {"neckwear.chain": "gold", "outfit.quilted": "rest"}}),
    ("cut-street-bottom", {"torso": {"trousers.denim": "all"},
                           "leg": {"footwear.high": "feet:1715:blue", "trousers.denim": "above"}}),
    ("cut-worker-top", {"head": {"headwear.cap": "all"},
                        "torso": {"neckwear.bandana": "blue", "outfit.tank": "rest"}}),
    ("cut-worker-bottom", {"torso": {"trousers.shorts": "all"},
                           "leg": {"footwear.work": "feet:1635", "trousers.shorts": "above"}}),
    ("cut-drifter-top", {"torso": {"outfit.longcoat": "all"}, "arm": {"outfit.longcoat": "all"},
                         "leg": {"outfit.longcoat": "all"}}),
    ("cut-drifter-bottom", {"torso": {"trousers.track": "all"},
                            "leg": {"footwear.wraps": "feet:1735", "trousers.track": "above"}}),
]
SHEETS = []
for folder, rules in DRESSED:
    pj = os.path.join(ART, "parts", folder, "parts.json")
    if os.path.exists(pj):
        SHEETS.append((os.path.join(ART, "parts", folder), {p["file"]: p["box"] for p in json.load(open(pj))}, rules))
print("SHEETS", [os.path.basename(s_[0]) for s_ in SHEETS])


def matching(boxes_, base_box):
    """The island in a dressed sheet that overlaps this base part most."""
    best, best_area = None, 0
    for fn, b in boxes_.items():
        ix = max(0, min(b[2], base_box[2]) - max(b[0], base_box[0]))
        iy = max(0, min(b[3], base_box[3]) - max(b[1], base_box[1]))
        if ix * iy > best_area:
            best, best_area = fn, ix * iy
    return best


def place(a, box, U):
    """Put a cut part (cropped at `box`) onto a canvas covering box U."""
    out = np.zeros((U[3] - U[1], U[2] - U[0], 4), np.float32)
    out[box[1] - U[1]:box[1] - U[1] + a.shape[0], box[0] - U[0]:box[0] - U[0] + a.shape[1]] = a
    return out


def ankle_row(base):
    """Top of the pink foot in a bare leg (rows are sheet pixels in the part canvas)."""
    rgb, al = base[..., :3], base[..., 3]
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    pink = (al > 0.5) & (r > 0.7) & (g > 0.4) & (r - g > 0.12)
    rows = np.nonzero(pink.sum(1) > 6)[0]
    h = base.shape[0]
    rows = rows[rows > h * 0.6]
    return int(rows.min()) if len(rows) else int(h * 0.82)


def split(name, base, dressed, rules, y0):
    if "face" in rules.values():
        # These sheets are exact base copies with one isolated accessory added.
        # Keep fine frames and ink: the clothing noise filters would erase them.
        m = (dressed[..., 3] > .01) & ((np.abs(dressed[..., :3] - base[..., :3]).max(-1) > .015) |
                                     (dressed[..., 3] > base[..., 3] + .01))
        return {key: np.dstack([dressed[..., :3], dressed[..., 3] * m]) for key in rules}
    keep = added(base, dressed)
    colour = colour_masks(dressed[..., :3])
    taken = np.zeros_like(keep)
    out = {}
    for key, rule in rules.items():
        if rule in colour:
            m = keep & shrink(grow(keep & colour[rule], 3), 3)
        elif rule.startswith("feet:"):
            m = feet_rule(rule, base, dressed, np.arange(base.shape[0])[:, None] + y0)
        elif rule == "feet":
            low = np.zeros_like(keep); low[max(0, ankle_row(base) - 14):] = True
            m = changed(base, dressed) & low  # shoes keep their white soles
        else:
            continue
        out[key] = m
        taken |= m
    # below a shoe line, nothing belongs to the trousers (a closed-over fleck of the foot would)
    rows = np.arange(keep.shape[0])[:, None] + y0
    lines = [int(r_.split(":")[1]) for r_ in rules.values() if r_.startswith("feet:")]
    upper = rows < (min(lines) + 60) if lines else True
    for key, rule in rules.items():
        if rule in ("all", "rest", "above"):
            out[key] = keep & ~taken & upper
    out = {k: keep_main(v) for k, v in out.items()}
    return {k: np.dstack([dressed[..., :3], dressed[..., 3] * v]) for k, v in out.items() if v.sum() > 200}


def cover_hip(layer, base):
    """A trouser leg is drawn from below the hip ball, which the game draws over the seat of the
    trousers: carry the cloth up over it, in the trouser's own colour and the bare leg's shading."""
    la, ba = layer[..., 3] > 0.5, base[..., 3] > 0.5
    rows = np.arange(la.shape[0])[:, None]
    full = np.nonzero(la.sum(1) > 0.5 * np.maximum(ba.sum(1), 1))[0]
    if not len(full):
        return layer
    top = int(full.min())
    first = int(np.nonzero(la.any(1))[0].min())
    leg_h = int(ba.any(1).sum())
    hip = ba & ~la & (rows < max(top + 25, first + int(0.3 * leg_h)))
    band = la & (rows >= top) & (rows < top + 120)
    if hip.sum() < 50 or band.sum() < 50:
        return layer
    col = np.median(layer[..., :3][band], axis=0)
    lum = base[..., :3].mean(-1)
    lift = np.clip(lum / max(float(np.median(lum[hip])), 1e-3), 0.6, 1.25)
    out = layer.copy()
    out[..., :3][hip] = col[None, :] * lift[hip][:, None]
    out[..., 3][hip] = base[..., 3][hip]
    return out


PAD = 4
for name, fn in FILES.items():
    base_box = boxes[fn]
    a = load(fn)
    found = []
    if name != "tail":
        for folder, bxs, rules in SHEETS:
            if name in rules:
                d = matching(bxs, base_box)
                if d:
                    found.append((folder, bxs, d, rules[name]))
    U = list(base_box)
    for folder, bxs, d, _ in found:
        db = bxs[d]
        U = [min(U[0], db[0]), min(U[1], db[1]), max(U[2], db[2]), max(U[3], db[3])]
    base = place(a, base_box, U)
    layers = {}
    for folder, bxs, d, rules in found:
        dressed = place(load_from(folder, d), bxs[d], U)
        for k, v in split(name, base, dressed, rules, U[1]).items():
            if k in layers:  # the same item drawn on two sheets: keep both strokes
                keep_a = np.maximum(layers[k][..., 3], v[..., 3])
                rgb_ = np.where((v[..., 3] > layers[k][..., 3])[..., None], v[..., :3], layers[k][..., :3])
                layers[k] = np.dstack([rgb_, keep_a])
            else:
                layers[k] = v
    if name == "leg":
        for k in layers:
            if k.startswith("trousers."):
                layers[k] = cover_hip(layers[k], base)
    x0, y0 = U[0], U[1]
    px_, py_ = PIVOT[name][0] - x0, PIVOT[name][1] - y0
    if name == "tail":  # drawn curling forward; the tail trails behind a rat facing right
        base = base[:, ::-1]
        px_ = base.shape[1] - 1 - px_
    h, w = base.shape[:2]
    w2, h2 = max(1, round(w * F)), max(1, round(h * F))

    def prep(img):
        s_ = resize(img, w2, h2)
        return ink(np.pad(s_, ((PAD, PAD), (PAD, PAD), (0, 0))))

    small = prep(base)
    z, masks = zones(small)
    final = shade(small, masks)
    save(final, os.path.join(OUT, f"{name}.png"))
    save(z, os.path.join(OUT, f"{name}-zones.png"))
    for key, img in layers.items():
        if key.startswith(("hairstyle.", "moustache.")):
            # Neutral light/shade for the existing multiply hair dye renderer.
            lum = img[..., :3].max(-1)
            bright = np.percentile(lum[img[..., 3] > .5], 90)
            img[..., :3] = np.clip(lum / max(bright, .01), 0, 1)[..., None]
        save(prep(img), os.path.join(OUT, f"{name}--{key}.png"))
    H2, W2 = final.shape[:2]
    at = AT[name]
    rig["parts"][name] = {
        "w": W2, "h": H2,
        "ox": round((px_ * F + PAD) / W2, 4), "oy": round((py_ * F + PAD) / H2, 4),
        "x": round((at[0] - HIP[0]) * F / PX, 2),
        # the game lifts the head 4 units for the old art; this art needs none
        "y": round((at[1] - HIP[1]) * F / PX + (4 if name == "head" else 0), 2),
        "gear": sorted(layers),
    }
rig["pawDist"] = round(np.hypot(FIST[0] - PIVOT["arm"][0], FIST[1] - PIVOT["arm"][1]) * F / PX, 2)
rig["backLegDx"] = -2.0  # far leg just behind the near one, both under the pelvis
json.dump(rig, open(os.path.join(OUT, "rig.json"), "w"), indent=1)
print("RESULT " + json.dumps({"F": round(F, 4), **{k: (v["w"], v["h"]) for k, v in rig["parts"].items()}, "pawDist": rig["pawDist"]}))
