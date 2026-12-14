"""Isolate the drawn accessories and place them on exact copies of the originals.

Run in Blender, after saving the drafts in art-drop/face-polish.
Coordinates below refer to the 1254px draft canvas. Only colour-selected pixels
inside the reviewed accessory bounds are copied; the rat is never regenerated.
"""
import os, sys
import bpy
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from rig2d_common import load_from, save, grow, shrink, keep_main

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
DRAFT = os.path.join(ROOT, "art-drop", "face-polish")
ONLY = set(sys.argv[sys.argv.index("--") + 1:]) if "--" in sys.argv else set()
ITEMS = {
    "side": [
        ("quiff", "side-quiff-draft.png", "hair", (250, 35, 440, 142)),
        ("spikes", "side-b-draft.png", "hair", (250, 30, 385, 132)),
        ("handlebar", "side-a-draft.png", "red", (408, 245, 496, 302)),
        ("walrus", "side-b-draft.png", "red", (418, 255, 497, 313)),
        ("round", "side-a-draft.png", "blue", (245, 152, 428, 247)),
        ("shades", "side-b-draft.png", "blue", (231, 161, 443, 245)),
    ],
    "front": [
        ("quiff", "front-a-draft.png", "hair", (531, 40, 711, 147)),
        ("spikes", "front-b-draft.png", "hair", (523, 47, 711, 150)),
        ("handlebar", "front-a-draft.png", "red", (544, 244, 696, 280)),
        ("walrus", "front-b-draft.png", "red", (535, 242, 707, 320)),
        ("round", "front-a-draft.png", "blue", (502, 149, 738, 234)),
        ("shades", "front-b-draft.png", "blue", (496, 162, 743, 236)),
    ],
}
for view, items in ITEMS.items():
    folder = os.path.join(ROOT, "art", "parts" if view == "side" else "front")
    base = load_from(folder, "parts-sheet.png" if view == "side" else "front-base.png")
    h, w = base.shape[:2]
    for name, source, colour, bounds in items:
        if ONLY and f"{view}:{name}" not in ONLY:
            continue
        a = load_from(DRAFT, source)
        dh, dw = a.shape[:2]
        r, g, b = a[..., 0], a[..., 1], a[..., 2]
        if colour == "hair":
            m = (r < .53) & (r > b * 1.25) & (r - g > .025)
        elif colour == "red":
            m = (r - g > .12) & (g < .29) & (b < .28) & (r < .79)
        else:
            m = (b > r * 1.18) & (b - r > .035)
        x0, y0, x1, y1 = [round(v * dw / 1254) for v in bounds]
        region = np.zeros_like(m); region[y0:y1, x0:x1] = True
        m = keep_main(shrink(grow(m & region, 2), 2) & region, .01, 1)
        if colour in ("hair", "red"):
            # Bright painted highlights belong to the accessory, too. Fill only
            # enclosed holes; open space between locks remains transparent.
            local = m[y0:y1, x0:x1]
            free = ~local
            flood = np.zeros_like(free)
            flood[0], flood[-1], flood[:, 0], flood[:, -1] = free[0], free[-1], free[:, 0], free[:, -1]
            while True:
                expanded = grow(flood, 1) & free
                if np.array_equal(expanded, flood):
                    break
                flood = expanded
            m[y0:y1, x0:x1] = ~flood
        if colour == "red":
            # The colour key must never include the original nose or mouth.
            # Reviewed polygons trace the gaps between the two moustache lobes.
            if view == "front":
                polygons = [[(597, 228), (648, 228), (646, 252), (625, 273), (617, 273), (599, 253)],
                            [(611, 276), (628, 276), (651, 284), (660, 302), (580, 302), (585, 286)]]
            else:
                polygons = [[(470, 237), (514, 237), (514, 269), (493, 281), (483, 276), (479, 263)]]
            yy, xx = np.indices(m.shape)
            xx = xx * 1254 / dw; yy = yy * 1254 / dh
            for polygon in polygons:
                inside = np.zeros_like(m)
                for (xa, ya), (xb, yb) in zip(polygon, polygon[1:] + polygon[:1]):
                    if ya != yb:
                        inside ^= ((ya > yy) != (yb > yy)) & (xx < (xb - xa) * (yy - ya) / (yb - ya) + xa)
                m &= ~inside
        # One pixel of the original ink edge, never a broad redraw crop.
        m = grow(m, 1) & region
        layer = a.copy(); layer[..., 3] = m
        temp = bpy.data.images.new("accessory", dw, dh, alpha=True)
        temp.pixels[:] = layer[::-1].ravel()
        temp.scale(w, h)
        layer = np.array(temp.pixels[:], np.float32).reshape(h, w, 4)[::-1]
        bpy.data.images.remove(temp)
        out = base.copy()
        alpha = layer[..., 3:4]
        out[..., :3] = base[..., :3] * (1 - alpha) + layer[..., :3] * alpha
        prefix = "parts" if view == "side" else "front"
        save(out, os.path.join(folder, f"{prefix}-face-{name}.png"))
        assert np.array_equal(out[alpha[..., 0] == 0], base[alpha[..., 0] == 0])
        print("EXACT BASE PRESERVED", view, name, "accessory pixels", int((alpha > 0).sum()))
