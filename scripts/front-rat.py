"""The menu rat, painted and dressed as the game does it (dressDrawing in
src/arena/bakedRat.ts), as a PNG for graphics:

    python scripts/front-rat.py <out.png> <fur hex> <gear,gear,...>
    e.g. python scripts/front-rat.py site/blog/social/rats/gold.png c8913f outfit.utility,headwear.helmet

Each channel of the white drawing becomes shade x (1 - a + a x paint / 255),
the paint mixed from fur (R), chest (G) and skin (B) by the zone map; gear
sits over the body in dressing order with its own colours.
"""
import sys

import numpy as np
from PIL import Image

ART = "public/assets/ratfront/"
ORDER = ["trousers", "footwear", "outfit", "neckwear", "moustache", "hairstyle", "glasses", "headwear"]


def rgb(h):
    h = h.lstrip("#")
    return np.array([int(h[i : i + 2], 16) for i in (0, 2, 4)], dtype=np.float64)


def main(out, fur, gear, chest="e6dcc4", skin="e8a0a0"):
    base = np.asarray(Image.open(ART + "base.png").convert("RGBA"), dtype=np.float64)
    zones = np.asarray(Image.open(ART + "base-zones.png").convert("RGBA"), dtype=np.float64)
    a = zones[..., 3:4] / 255
    w = zones[..., :3]
    k = a / (255 * np.maximum(1, w.sum(axis=2, keepdims=True)))
    paint = w[..., 0:1] * rgb(fur) + w[..., 1:2] * rgb(chest) + w[..., 2:3] * rgb(skin)
    rgbs = base[..., :3] * (1 - a + paint * k)
    img = Image.fromarray(np.dstack([np.clip(rgbs, 0, 255), base[..., 3:4]]).astype(np.uint8), "RGBA")
    covered = any(g in ("headwear.helmet", "headwear.beanie", "headwear.cap") for g in gear)
    for g in sorted(gear, key=lambda g: ORDER.index(g.split(".")[0])):
        if covered and g.startswith("hairstyle."):
            continue
        img.alpha_composite(Image.open(ART + "base--" + g + ".png").convert("RGBA"))
    img.save(out)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], [g for g in sys.argv[3].split(",") if g])
