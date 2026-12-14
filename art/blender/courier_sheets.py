"""Put only the drawn Courier garments onto untouched copies of the base sheets.

Drafts and originals live in art-drop/face-polish. Run with headless Blender.
The colour keys exclude the rat; enclosed zipper/eyelet highlights are retained.
"""
import bpy, os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from rig2d_common import load_from, save, grow, shrink, keep_main
ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DRAFT = os.path.join(ROOT, "art-drop", "face-polish")


def scaled(a, w, h):
    image = bpy.data.images.new("garment", a.shape[1], a.shape[0], alpha=True)
    image.pixels[:] = a[::-1].ravel()
    image.scale(w, h)
    out = np.array(image.pixels[:], np.float32).reshape(h, w, 4)[::-1]
    bpy.data.images.remove(image)
    return out


def mask(a, colour, boxes):
    h, w = a.shape[:2]
    r, g, b = a[..., 0], a[..., 1], a[..., 2]
    key = ((r > b * 1.6) & (r - g > .025)) if colour == "warm" else ((b > r * 1.2) & (b - r > .025))
    m = np.zeros((h, w), bool)
    for bounds in boxes:
        x0, y0, x1, y1 = [round(v * w / 1254) for v in bounds]
        local = keep_main(shrink(grow(key[y0:y1, x0:x1], 2), 2), .01, 1)
        free = ~local
        flood = np.zeros_like(free)
        flood[0], flood[-1], flood[:, 0], flood[:, -1] = free[0], free[-1], free[:, 0], free[:, -1]
        while True:
            expanded = grow(flood, 1) & free
            if np.array_equal(expanded, flood):
                break
            flood = expanded
        m[y0:y1, x0:x1] = grow(~flood, 1)
    out = a.copy(); out[..., 3] = m
    return out


for view in ("side", "front"):
    folder = os.path.join(ROOT, "art", "parts" if view == "side" else "front")
    prefix = "parts" if view == "side" else "front"
    base = load_from(folder, "parts-sheet.png" if view == "side" else "front-base.png")
    h, w = base.shape[:2]
    for half in ("top", "bottom"):
        draft = load_from(DRAFT, f"{view}-courier-{half}-draft.png")
        if half == "top":
            boxes = [(660, 125, 924, 474)] if view == "side" else [(493, 310, 748, 677)]
            layers = [mask(draft, "warm", boxes)]
        else:
            pants = [(649, 362, 893, 645), (431, 685, 662, 1102)] if view == "side" else [(443, 569, 796, 1092)]
            shoes = [(458, 1054, 726, 1213)] if view == "side" else [(336, 1060, 539, 1214), (698, 1060, 895, 1214)]
            trouser = mask(draft, "blue", pants)
            shoe = mask(draft, "warm", shoes)
            if view == "side":
                # The drawn toe stops slightly short of the original toes.
                # Fit the shoe to the original foot, never shrink the foot.
                x0, x1 = round(458 * draft.shape[1] / 1254), round(726 * draft.shape[1] / 1254)
                patch = shoe[:, x0:x1].copy()
                fitted = scaled(patch, round(patch.shape[1] * 1.045), patch.shape[0])
                shoe[:] = 0
                shoe[:, x0:x0 + fitted.shape[1]] = fitted
            layers = [trouser, shoe]
        out = base.copy()
        touched = np.zeros((h, w), bool)
        for layer in layers:
            layer = scaled(layer, w, h)
            alpha = layer[..., 3:4]
            out[..., :3] = out[..., :3] * (1 - alpha) + layer[..., :3] * alpha
            touched |= alpha[..., 0] > 0
        assert np.array_equal(out[~touched], base[~touched])
        save(out, os.path.join(folder, f"{prefix}-courier-{half}.png"))
        print("EXACT BASE PRESERVED", view, half, int(touched.sum()), flush=True)
