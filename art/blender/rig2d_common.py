# Shared image helpers for the drawn 2D rat (parts_rig.py = side view for the match,
# front_rig.py = front view for the menus). Arrays are float32 RGBA, top-down.
import bpy, os
import numpy as np


def load_from(folder, name):
    im = bpy.data.images.load(os.path.join(folder, name))
    w, h = im.size
    a = np.array(im.pixels[:], dtype=np.float32).reshape(h, w, 4)[::-1]  # top-down
    bpy.data.images.remove(im)
    return a


def save(a, path):
    im = bpy.data.images.new(os.path.basename(path), a.shape[1], a.shape[0], alpha=True)
    im.pixels[:] = a[::-1].astype(np.float32).ravel()
    im.filepath_raw = path
    im.file_format = "PNG"
    im.save()
    bpy.data.images.remove(im)


def resize(a, w2, h2):
    """Area-average resize (premultiplied) so edges stay clean."""
    h, w = a.shape[:2]
    pre = a.copy(); pre[..., :3] *= pre[..., 3:4]
    ys = (np.arange(h2 + 1) * h / h2).astype(int); xs = (np.arange(w2 + 1) * w / w2).astype(int)
    cs = np.cumsum(np.cumsum(np.pad(pre, ((1, 0), (1, 0), (0, 0))), 0), 1)
    tot = cs[ys[1:]][:, xs[1:]] - cs[ys[:-1]][:, xs[1:]] - cs[ys[1:]][:, xs[:-1]] + cs[ys[:-1]][:, xs[:-1]]
    area = ((ys[1:] - ys[:-1])[:, None] * (xs[1:] - xs[:-1])[None, :])[..., None]
    out = tot / np.maximum(area, 1)
    out[..., :3] /= np.maximum(out[..., 3:4], 1e-4)
    return np.clip(out, 0, 1)


def ink(a, r=2, col=(0.12, 0.10, 0.09)):
    al = a[..., 3]
    d = al.copy()
    for dy in range(-r, r + 1):
        for dx in range(-r, r + 1):
            if dx * dx + dy * dy <= r * r:
                d = np.maximum(d, np.roll(np.roll(al, dy, 0), dx, 1))
    out = np.zeros_like(a)
    out[..., :3] = a[..., :3] * al[..., None] + np.array(col) * (1 - al[..., None])
    out[..., 3] = np.maximum(al, d * 0.9)
    return out


def box(img, r):
    """Mean over a (2r+1)^2 window (summed-area table), same shape."""
    pad = np.pad(img, [(r + 1, r), (r + 1, r)] + [(0, 0)] * (img.ndim - 2), mode="edge")
    cs = np.cumsum(np.cumsum(pad, 0), 1)
    k = 2 * r + 1
    return (cs[k:, k:] - cs[:-k, k:] - cs[k:, :-k] + cs[:-k, :-k]) / (k * k)


def zones(a):
    """R fur, G chest, B skin; alpha = painted share. Eyes, whiskers, outline stay as drawn."""
    al = a[..., 3]
    # classify on a softened copy, then let each pixel take the majority of its neighbours,
    # so fine fur strokes don't turn into speckles of the wrong colour
    rgb = box(a[..., :3], 2)
    mx, mn = rgb.max(-1), rgb.min(-1)
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    skin = (r - g > 0.12) & (r - b > 0.08) & (mx > 0.6)
    cream = ~skin & (mx > 0.74) & (mx - mn < 0.2) & (mx < 0.965)
    fur = ~skin & ~cream & (mx > 0.28) & (mx - mn < 0.16)
    votes = np.stack([box(m.astype(np.float32), 3) for m in (fur, cream, skin)], -1)
    win = votes.argmax(-1)
    painted = fur | cream | skin
    fur, cream, skin = painted & (win == 0), painted & (win == 1), painted & (win == 2)
    z = np.zeros_like(a)
    z[..., 0], z[..., 1], z[..., 2] = fur, cream, skin
    z[..., 3] = al * (fur | cream | skin)
    return z, (fur, cream, skin)


def shade(a, masks):
    """Zone pixels become light and shade only (the game multiplies the chosen colour in)."""
    out = a.copy()
    for m in masks:
        if m.sum() < 20:
            continue
        base = np.median(a[..., :3][m & (a[..., 3] > 0.9)], axis=0)
        out[..., :3][m] = np.clip(a[..., :3][m] / np.maximum(base, 1e-3), 0, 1)
    return out


def body_coloured(rgb):
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    mx, mn = rgb.max(-1), rgb.min(-1)
    fur = (mx - mn < 0.075) & (mx > 0.3) & (mx < 0.88)
    cream = (mx > 0.76) & (mx - mn < 0.2)
    # pink skin has green and blue about level; mustard, khaki and tan do not
    skin = (r > 0.7) & (g > 0.4) & (r - g > 0.12) & (r - b > 0.08) & (g - b < 0.12)
    return fur | cream | skin


def grow(m, n):
    for _ in range(n):
        g = m.copy()
        g[1:] |= m[:-1]; g[:-1] |= m[1:]; g[:, 1:] |= m[:, :-1]; g[:, :-1] |= m[:, 1:]
        m = g
    return m


def shrink(m, n):
    return ~grow(~m, n)


def added(base, dressed):
    """What a dressed copy adds over the bare drawing (body-coloured changes are redraw noise)."""
    diff = np.abs(dressed[..., :3] - base[..., :3]).max(-1)
    differs = (dressed[..., 3] > 0.5) & ((diff > 0.12) | (base[..., 3] < 0.5))
    new = differs & ~body_coloured(dressed[..., :3])
    new = shrink(grow(new, 4), 4)                   # close pinholes (straps, stitching)
    # white stripes, cream stitching, pale wraps: body-coloured, but inside the garment
    new |= differs & shrink(grow(new, 12), 12)
    new &= grow(shrink(new, 2), 2)                  # outline wobble from a redraw is a few px wide
    return new & (dressed[..., 3] > 0.3)


def changed(base, dressed):
    """Everything that differs, body colours included (shoes: white soles and toe caps)."""
    diff = np.abs(dressed[..., :3] - base[..., :3]).max(-1)
    new = (dressed[..., 3] > 0.5) & ((diff > 0.12) | (base[..., 3] < 0.5))
    return shrink(grow(new, 3), 3) & (dressed[..., 3] > 0.3)


def keep_main(m, frac=0.05, s=4):
    """Drop specks: keep the pieces of a layer at least `frac` the size of its largest piece.
    Pieces are found at 1/s resolution (a flood fill in Python), then applied at full size."""
    h, w = m.shape
    hs, ws = (h + s - 1) // s, (w + s - 1) // s
    small = np.zeros((hs * s, ws * s), bool)
    small[:h, :w] = m
    small = small.reshape(hs, s, ws, s).any(axis=(1, 3))
    lab = np.zeros(small.shape, np.int32)
    sizes = [0]
    for y0, x0 in zip(*np.nonzero(small)):
        if lab[y0, x0]:
            continue
        n = len(sizes)
        lab[y0, x0] = n
        stack, count = [(y0, x0)], 0
        while stack:
            y, x = stack.pop()
            count += 1
            for yy, xx in ((y + 1, x), (y - 1, x), (y, x + 1), (y, x - 1)):
                if 0 <= yy < hs and 0 <= xx < ws and small[yy, xx] and not lab[yy, xx]:
                    lab[yy, xx] = n
                    stack.append((yy, xx))
        sizes.append(count)
    if len(sizes) <= 2:
        return m
    big = max(sizes)
    ok = np.array([c >= frac * big for c in sizes])
    ok[0] = False
    keep = np.repeat(np.repeat(ok[lab], s, 0), s, 1)[:h, :w]
    return m & keep


def feet_rule(rule, base, dressed, rows, where=True):
    """Shoes for a rule "feet:<row>" or "feet:<row>:<colour>": everything the copy changed from
    that sheet row down (white soles and cloth wraps included), minus that colour (a trouser hem
    over the shoe's collar). `rows` gives each canvas row's sheet row."""
    parts = rule.split(":")
    m = changed(base, dressed) & where & (rows >= int(parts[1]))
    if len(parts) > 2:
        m &= ~colour_masks(dressed[..., :3])[parts[2]]
    return m


def colour_masks(rgb):
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    return {"red": (r - g > 0.25) & (g < 0.35),
            "gold": (r > 0.5) & (g > 0.35) & (b < 0.3) & (r - b > 0.28),
            "blue": (b - r > 0.1) & (b > 0.3)}
