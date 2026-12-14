// Shared contact sheets for preview2d.cjs / preview_front.cjs --faces.
// Executes the actual dressDrawing/dressingOrder source, not a copy of its tint code.
const fs = require("fs");
const path = require("path");
const ts = require("typescript");
const { chromium } = require("playwright");
const ROOT = path.resolve(__dirname, "../..");
module.exports = async function previewFaces(view, output) {
  const dir = path.join(ROOT, "public/assets", view === "side" ? "rat2d" : "ratfront");
  const rig = JSON.parse(fs.readFileSync(path.join(dir, view === "side" ? "rig.json" : "front.json")));
  const src = Object.fromEntries(fs.readdirSync(dir).filter(f => f.endsWith(".png")).map(f =>
    [f.slice(0, -4), "data:image/png;base64," + fs.readFileSync(path.join(dir, f)).toString("base64")]));
  const compile = file => ts.transpileModule(fs.readFileSync(path.join(ROOT, file), "utf8")
    .replaceAll("import.meta.env.BASE_URL", '"/"'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }
  }).outputText;
  const b = await chromium.launch({ channel: "chrome" });
  try {
    const traitExports = {};
    new Function("exports", compile("src/state/traits.ts"))(traitExports);
    const wardrobe = process.argv.includes("--wardrobe");
    const W = 310, H = 350, cols = 1 + traitExports.SETS.length, rows = wardrobe ? 5 : 9;
    const p = await b.newPage({ viewport: { width: W * cols, height: H * rows } });
    await p.setContent(`<body style="margin:0;background:#3a3f38"><canvas id=c width=${W * cols} height=${H * rows}></canvas></body>`);
    await p.addScriptTag({ content: `var exports={};${compile("src/arena/bakedRat.ts")}\nwindow.art=exports;` });
    await p.addScriptTag({ content: `exports={};${compile("src/state/traits.ts")}\nwindow.traits=exports;` });
    const checked = await p.evaluate(async ({ rig, src, view, W, H, wardrobe }) => {
      const I = {};
      for (const [k, s] of Object.entries(src)) I[k] = await new Promise((resolve, reject) => {
        const i = new Image(); i.onload = () => resolve(i); i.onerror = reject; i.src = s;
      });
      const { dressDrawing, dressingOrder } = window.art;
      const crews = [{ label: "Bare", traits: {} }, ...window.traits.SETS];
      const items = wardrobe ? [[], ["outfit.utility"], ["trousers.utility"], ["footwear.trainers"],
        ["outfit.utility", "trousers.utility", "footwear.trainers"]] : [[], ["hairstyle.quiff"], ["hairstyle.spikes"], ["moustache.handlebar"],
        ["moustache.walrus"], ["glasses.round"], ["glasses.shades"],
        ["hairstyle.quiff", "moustache.handlebar", "glasses.round"],
        ["hairstyle.spikes", "moustache.walrus", "glasses.shades"]];
      const out = document.getElementById("c").getContext("2d");
      const colourways = ["#241f1b", "#6b4a2e", "#c9a75a", "#ddd6c8", "#6f9a45", "#a9502a"];
      let checked = 0;
      items.forEach((face, row) => crews.forEach((crew, col) => {
        const replaced = face.map(k => k.split(".")[0]);
        const gear = [...Object.entries(crew.traits).filter(([k]) => !replaced.includes(k))
          .map(([k, v]) => `${k}.${v}`).filter(k => !k.endsWith(".none")), ...face];
        const allGear = view === "side" ? Object.values(rig.parts).flatMap(p => p.gear) : rig.gear;
        for (const key of face) if (!allGear.includes(key)) throw new Error(`Missing ${view} ${key}`);
        const colours = { fur: "#8d877c", chest: "#e6dcc4", skin: "#e8a0a0", hair: colourways[col] };
        const part = name => {
          const available = view === "side" ? rig.parts[name].gear : rig.gear;
          return dressDrawing(I[name], I[name + "-zones"], dressingOrder(gear.filter(g => available.includes(g)))
            .map(g => [g, I[name + "--" + g]]), colours);
        };
        const x = col * W, y = row * H;
        out.fillStyle = (row + col) % 2 ? "#363d37" : "#41483f";
        out.fillRect(x, y, W, H);
        out.fillStyle = "#fff"; out.font = "15px sans-serif";
        out.fillText(`${crew.label} / ${face.length > 1 ? "combined" : face[0] || "baseline"}`, x + 10, y + 21);
        const draw = (ctx, scale, cx, cy) => {
          ctx.save(); ctx.translate(cx, cy); ctx.scale(scale, scale);
          for (const [slot, n, dx] of [["tail", "tail", 0], ["backLeg", "leg", rig.backLegDx ?? -7],
            ["torso", "torso", 0], ["frontLeg", "leg", 0], ["head", "head", 0], ["arm", "arm", 0]]) {
            const P = rig.parts[n], c = part(n), w = c.width / rig.pxPerLogical, h = c.height / rig.pxPerLogical;
            ctx.save(); ctx.translate(P.x + dx, P.y - (slot === "head" ? 4 : 0));
            if (slot === "backLeg") ctx.filter = "brightness(0.8)";
            ctx.drawImage(c, -P.ox * w, -P.oy * h, w, h); ctx.restore();
          }
          ctx.restore();
        };
        if (view === "side") {
          draw(out, 3.15, x + 119, y + 198);
          const head = part("head");
          out.drawImage(head, x + 193, y + 50, head.width * 1.05, head.height * 1.05);
          // Actual match-size sample, alongside the enlarged assembly.
          draw(out, 1, x + 244, y + 278);
        } else {
          const c = part("base"), s = 300 / rig.h;
          out.drawImage(c, x + 103 - rig.cx * s, y + 35, rig.w * s, rig.h * s);
          // Head detail at native output resolution.
          out.drawImage(c, rig.cx - 72, 0, 144, 170, x + 164, y + 44, 144, 170);
        }
        checked++;
      }));
      return checked;
    }, { rig, src, view, W, H, wardrobe });
    fs.mkdirSync(path.dirname(output), { recursive: true });
    await p.screenshot({ path: output });
    console.log(`${view}: ${checked} combinations -> ${output}`);
  } finally { await b.close(); }
};
