// The front (menu) rat assembled as the game does: base tinted by zones, clothing layers on top.
//   node preview_front.cjs [out.png]   looks: every drawn set, then bare
if (process.argv.includes("--faces")) {
  require("./preview_faces.cjs")("front", process.argv[2]).catch(e => { console.error(e); process.exitCode = 1; });
} else {
const { chromium } = require("playwright");
const fs = require("fs");
const D = require("path").resolve(__dirname, "../../public/assets/ratfront") + "/";
const OUT = process.argv[2] || require("path").resolve(__dirname, "../../.smoke/art-review/front-preview.png");
const rig = JSON.parse(fs.readFileSync(D + "front.json"));
const src = {};
for (const f of fs.readdirSync(D).filter((f) => f.endsWith(".png"))) src[f.replace(".png", "")] = "data:image/png;base64," + fs.readFileSync(D + f).toString("base64");
const ORDER = ["trousers", "footwear", "outfit", "neckwear", "hairstyle", "glasses", "headwear"];
// one look per set found in the gear list, plus mixes and bare
const sets = {};
for (const g of rig.gear) { /* grouped by hand below */ }
const looks = [
  { fur: "#8a8580", chest: "#efe3d3", skin: "#f0a0a0", gear: ["headwear.helmet", "neckwear.scarf", "outfit.olive", "trousers.knees", "footwear.boots"] },
  { fur: "#5a4636", chest: "#d9c2a0", skin: "#e89a8c", gear: ["headwear.beanie", "neckwear.chain", "outfit.quilted", "trousers.denim", "footwear.high"] },
  { fur: "#2f2f33", chest: "#b9b2a8", skin: "#d98a8a", gear: ["headwear.cap", "neckwear.bandana", "outfit.tank", "trousers.shorts", "footwear.work"] },
  { fur: "#b07a4a", chest: "#f2e2c4", skin: "#f2a7a0", gear: ["outfit.longcoat", "trousers.track", "footwear.wraps"] },
  { fur: "#c9c4bd", chest: "#ffffff", skin: "#f4b0b8", gear: ["outfit.olive", "trousers.knees", "footwear.boots", "headwear.helmet"] },
  { fur: "#8a8580", chest: "#efe3d3", skin: "#f0a0a0", gear: [] },
].map((l) => ({ ...l, gear: l.gear.filter((g) => rig.gear.includes(g)).sort((a, b) => ORDER.indexOf(a.split(".")[0]) - ORDER.indexOf(b.split(".")[0])) }));
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  const W = 300, H = 440;
  const p = await b.newPage({ viewport: { width: W * looks.length, height: H } });
  await p.setContent(`<body style="margin:0;background:#3a3f38"><canvas id=c width=${W * looks.length} height=${H}></canvas></body>`);
  await p.evaluate(async ({ rig, src, looks, W, H }) => {
    const load = (s) => new Promise((r) => { const i = new Image(); i.onload = () => r(i); i.src = s; });
    const I = {}; for (const k in src) I[k] = await load(src[k]);
    const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
    const out = document.getElementById("c").getContext("2d");
    looks.forEach((l, n) => {
      const c = document.createElement("canvas"); c.width = rig.w; c.height = rig.h; const x = c.getContext("2d");
      x.drawImage(I["base-zones"], 0, 0); const z = x.getImageData(0, 0, c.width, c.height).data;
      x.clearRect(0, 0, c.width, c.height); x.drawImage(I.base, 0, 0);
      const px = x.getImageData(0, 0, c.width, c.height), d = px.data;
      const fur = hex(l.fur), chest = hex(l.chest), skin = hex(l.skin);
      for (let i = 0; i < d.length; i += 4) {
        const a = z[i + 3] / 255; if (!a) continue;
        const s = Math.max(1, z[i] + z[i + 1] + z[i + 2]);
        for (let k = 0; k < 3; k++) { const paint = (fur[k] * z[i] + chest[k] * z[i + 1] + skin[k] * z[i + 2]) / s; d[i + k] = d[i + k] * (1 - a) + d[i + k] * paint / 255 * a; }
      }
      x.putImageData(px, 0, 0);
      for (const g of l.gear) x.drawImage(I["base--" + g], 0, 0);
      const s = (H - 20) / rig.h;
      out.drawImage(c, n * W + W / 2 - rig.cx * s, 10, rig.w * s, rig.h * s);
    });
  }, { rig, src, looks, W, H });
  await p.screenshot({ path: OUT });
  await b.close();
  console.log(OUT);
})();
}
