// Assemble the 2D rat exactly as src/arena/ratFigure.ts figureRig() + bakedRat do, in a few colourings.
if (process.argv.includes("--faces")) {
  require("./preview_faces.cjs")("side", process.argv[2]).catch(e => { console.error(e); process.exitCode = 1; });
} else {
const { chromium } = require("playwright");
const fs = require("fs");
const D = require("path").resolve(__dirname, "../../public/assets/rat2d") + "/";
const OUT = process.argv[2] || require("path").resolve(__dirname, "../../.smoke/art-review/rat2d-preview.png");
const rig = JSON.parse(fs.readFileSync(D + "rig.json"));
const src = {};
for (const f of fs.readdirSync(D).filter((f) => f.endsWith(".png"))) src[f.replace(".png", "")] = "data:image/png;base64," + fs.readFileSync(D + f).toString("base64");
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  const p = await b.newPage({ viewport: { width: 1400, height: 1000 } });
  await p.setContent(`<body style="margin:0;background:#3a3f38"><canvas id=c width=1400 height=1000></canvas></body>`);
  await p.evaluate(async ({ rig, src }) => {
    const load = (s) => new Promise((r) => { const i = new Image(); i.onload = () => r(i); i.src = s; });
    const I = {}; for (const k in src) I[k] = await load(src[k]);
    const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    function part(n, col) {
      const img = I[n], z = I[n + "-zones"];
      const c = document.createElement("canvas"); c.width = img.width; c.height = img.height; const x = c.getContext("2d");
      x.drawImage(z, 0, 0); const zd = x.getImageData(0, 0, c.width, c.height).data;
      x.clearRect(0, 0, c.width, c.height); x.drawImage(img, 0, 0);
      const px = x.getImageData(0, 0, c.width, c.height); const d = px.data;
      for (let i = 0; i < d.length; i += 4) {
        const a = zd[i + 3] / 255; if (!a) continue; const s = Math.max(1, zd[i] + zd[i + 1] + zd[i + 2]);
        for (let k = 0; k < 3; k++) { const paint = (col.fur[k] * zd[i] + col.chest[k] * zd[i + 1] + col.skin[k] * zd[i + 2]) / s; d[i + k] = d[i + k] * (1 - a) + d[i + k] * paint / 255 * a; }
      }
      x.putImageData(px, 0, 0);
      const ord = ["trousers", "footwear", "outfit", "neckwear", "headwear"];
      for (const g of (rig.parts[n].gear || []).filter(g => (col.gear || []).includes(g)).sort((a, b) => ord.indexOf(a.split(".")[0]) - ord.indexOf(b.split(".")[0]))) x.drawImage(I[n + "--" + g], 0, 0);
      return c;
    }
    const ctx = document.getElementById("c").getContext("2d");
    const order = [["tail", "tail", 0], ["backLeg", "leg", rig.backLegDx ?? -7], ["torso", "torso", 0], ["frontLeg", "leg", 0], ["head", "head", 0], ["arm", "arm", 0]];
    const draw = (cx, cy, S, col, armAngle) => {
      ctx.save(); ctx.translate(cx, cy); ctx.scale(S, S);
      for (const [slot, n, dx] of order) {
        const P = rig.parts[n], c = part(n, col), w = c.width / 4, h = c.height / 4;
        ctx.save(); ctx.translate(P.x + dx, P.y - (slot === "head" ? 4 : 0));
        if (slot === "arm") ctx.rotate(armAngle);
        if (slot === "backLeg") ctx.filter = "brightness(0.8)";
        ctx.drawImage(c, -P.ox * w, -P.oy * h, w, h); ctx.restore();
      }
      ctx.restore();
    };
    // every drawn set, then mixes (a top from one set, trousers and shoes from others)
    const looks = [
      { fur: hex("#8d877c"), chest: hex("#e6dcc4"), skin: hex("#e8a0a0"), gear: ["headwear.helmet", "neckwear.scarf", "outfit.olive", "trousers.knees", "footwear.boots"] },
      { fur: hex("#5a4636"), chest: hex("#d9c2a0"), skin: hex("#e89a8c"), gear: ["headwear.beanie", "neckwear.chain", "outfit.quilted", "trousers.denim", "footwear.high"] },
      { fur: hex("#2f2f33"), chest: hex("#b9b2a8"), skin: hex("#d98a8a"), gear: ["headwear.cap", "neckwear.bandana", "outfit.tank", "trousers.shorts", "footwear.work"] },
      { fur: hex("#b07a4a"), chest: hex("#f2e2c4"), skin: hex("#f2a7a0"), gear: ["outfit.longcoat", "trousers.track", "footwear.wraps"] },
      { fur: hex("#c9c4bd"), chest: hex("#ffffff"), skin: hex("#f4b0b8"), gear: ["outfit.tank", "trousers.knees", "footwear.high"] },
      { fur: hex("#6e6a64"), chest: hex("#e6dcc4"), skin: hex("#e8a0a0"), gear: ["headwear.cap", "outfit.quilted", "trousers.shorts", "footwear.wraps"] },
      { fur: hex("#8d6a4a"), chest: hex("#e6dcc4"), skin: hex("#e8a0a0"), gear: ["neckwear.scarf", "outfit.longcoat", "trousers.denim", "footwear.work"] },
    ];
    looks.forEach((col, k) => draw(150 + (k % 4) * 340, k < 4 ? 440 : 900, 4.4, col, 0));
    // game size (about how it shows in a match)
    looks.forEach((col, k) => draw(1150 + (k % 3) * 80, k < 4 ? 0 : 900, 0, col, 0)); // (game size shown in the match shots)
  }, { rig, src });
  await p.screenshot({ path: OUT });
  await b.close();
})();
}
