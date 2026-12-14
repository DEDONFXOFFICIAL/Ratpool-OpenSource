# Cut a drawn parts sheet (parts on pure white, well separated) into transparent part images.
#   blender -b --factory-startup -P parts_cut.py -- <sheet.png> <out_dir>
# Background = near-white pixels connected to the border (so white eye-shines survive);
# parts = the separate islands that remain, saved largest first with a contact sheet.
import bpy, sys, os, json
import numpy as np

args = sys.argv[sys.argv.index("--") + 1:]
SHEET, OUT = args[0], args[1]
os.makedirs(OUT, exist_ok=True)
img = bpy.data.images.load(SHEET)
W, H = img.size
px = np.array(img.pixels[:], dtype=np.float32).reshape(H, W, 4)[::-1, :, :3]  # top-down
white = 1.0 - px.max(axis=2)          # 0 on white
dark = (1.0 - px.min(axis=2))         # distance from white, any channel
cand = dark < 0.07                    # near-white

# background: flood from the border at quarter resolution, then refine at full resolution
S = 4
h4, w4 = H // S, W // S
c4 = cand[:h4 * S, :w4 * S].reshape(h4, S, w4, S).all(axis=(1, 3))
bg4 = np.zeros_like(c4)
bg4[0, :] = c4[0, :]; bg4[-1, :] = c4[-1, :]; bg4[:, 0] = c4[:, 0]; bg4[:, -1] = c4[:, -1]
for _ in range(4000):
    grow = bg4.copy()
    grow[1:, :] |= bg4[:-1, :]; grow[:-1, :] |= bg4[1:, :]; grow[:, 1:] |= bg4[:, :-1]; grow[:, :-1] |= bg4[:, 1:]
    grow &= c4
    if (grow == bg4).all():
        break
    bg4 = grow
bg = np.zeros((H, W), bool)
bg[:h4 * S, :w4 * S] = np.repeat(np.repeat(bg4, S, 0), S, 1)
# soft edge: pixels next to the background that are near-white fade out
near = bg.copy()
for _ in range(S + 2):
    n2 = near.copy()
    n2[1:, :] |= near[:-1, :]; n2[:-1, :] |= near[1:, :]; n2[:, 1:] |= near[:, :-1]; n2[:, :-1] |= near[:, 1:]
    near = n2
alpha = np.where(bg, 0.0, 1.0)
edge = near & ~bg
alpha[edge] = np.clip((dark[edge] - 0.02) / 0.12, 0.0, 1.0)
alpha[bg & ~cand] = 1.0  # quarter-res flood can swallow thin dark lines: keep them

# islands at quarter resolution (4-connected), then crop at full resolution
fg4 = ~bg4
lab = np.zeros((h4, w4), np.int32)
n = 0
sizes = []
for yy in range(h4):
    row = fg4[yy]
    for xx in np.nonzero(row & (lab[yy] == 0))[0]:
        if lab[yy, xx]:
            continue
        n += 1
        stack = [(yy, xx)]
        lab[yy, xx] = n
        cnt = 0
        while stack:
            a, b = stack.pop()
            cnt += 1
            for da, db in ((1, 0), (-1, 0), (0, 1), (0, -1)):
                p, q = a + da, b + db
                if 0 <= p < h4 and 0 <= q < w4 and fg4[p, q] and not lab[p, q]:
                    lab[p, q] = n
                    stack.append((p, q))
        sizes.append((cnt, n))
sizes.sort(reverse=True)
parts = []
for k, (cnt, idn) in enumerate(s for s in sizes if s[0] > 150):
    ys, xs = np.nonzero(lab == idn)
    y0, y1 = max(ys.min() * S - 6, 0), min((ys.max() + 1) * S + 6, H)
    x0, x1 = max(xs.min() * S - 6, 0), min((xs.max() + 1) * S + 6, W)
    m = np.repeat(np.repeat(lab == idn, S, 0), S, 1)[:H, :W]
    grown = m.copy()
    for _ in range(6):
        g2 = grown.copy()
        g2[1:, :] |= grown[:-1, :]; g2[:-1, :] |= grown[1:, :]; g2[:, 1:] |= grown[:, :-1]; g2[:, :-1] |= grown[:, 1:]
        grown = g2
    a = (alpha * grown)[y0:y1, x0:x1]
    rgba = np.dstack([px[y0:y1, x0:x1], a])
    name = f"part_{k}.png"
    out = bpy.data.images.new(name, x1 - x0, y1 - y0, alpha=True)
    out.pixels[:] = rgba[::-1].astype(np.float32).ravel()
    out.filepath_raw = os.path.join(OUT, name)
    out.file_format = "PNG"
    out.save()
    parts.append({"file": name, "box": [int(x0), int(y0), int(x1), int(y1)], "px": int(cnt * S * S)})
json.dump(parts, open(os.path.join(OUT, "parts.json"), "w"), indent=1)
print("RESULT " + json.dumps(parts))
