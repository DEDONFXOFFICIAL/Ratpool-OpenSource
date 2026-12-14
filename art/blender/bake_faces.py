"""Cut accepted face/Courier sheets, then bake both views, in one Blender process."""
import bpy, os, runpy, sys
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
for view, prefix in (("parts", "parts"), ("front", "front")):
    folder = os.path.join(ROOT, "art", view)
    names = ["face-" + n for n in ("quiff", "spikes", "handlebar", "walrus", "round", "shades")]
    names += ["courier-top", "courier-bottom"]
    for name in names:
        sheet = os.path.join(folder, f"{prefix}-{name}.png")
        if not os.path.exists(sheet):
            continue
        out = os.path.join(folder, "cut-" + name)
        manifest = os.path.join(out, "parts.json")
        if os.path.exists(manifest) and os.path.getmtime(manifest) > os.path.getmtime(sheet):
            continue
        sys.argv = ["blender", "--", sheet, out]
        runpy.run_path(os.path.join(HERE, "parts_cut.py"), run_name="__main__")
        for image in list(bpy.data.images):
            bpy.data.images.remove(image)
        print("CUT", view, name, flush=True)
for script in ("parts_rig.py", "front_rig.py"):
    runpy.run_path(os.path.join(HERE, script), run_name="__main__")
