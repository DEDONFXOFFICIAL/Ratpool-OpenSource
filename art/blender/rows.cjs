// Crop a sheet region with a labelled row ruler: node rows.cjs out.png sheet.png x0 y0 x1 y1 [more sheets...]
const { chromium } = require("playwright");
const fs = require("fs");
const [out, ...rest] = process.argv.slice(2);
const sheets = []; for (let i = 0; i < rest.length; i += 5) sheets.push({ f: rest[i], box: rest.slice(i + 1, i + 5).map(Number) });
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  const H = 900, W = sheets.reduce((a, s) => a + (s.box[2] - s.box[0]) * H / (s.box[3] - s.box[1]) + 60, 0);
  const p = await b.newPage({ viewport: { width: Math.ceil(W), height: H } });
  await p.setContent(`<body style="margin:0;background:#fff"><canvas id=c width=${Math.ceil(W)} height=${H}></canvas></body>`);
  await p.evaluate(async (sheets) => {
    const c = document.getElementById("c").getContext("2d"); let x = 0;
    for (const s of sheets) {
      const img = await new Promise((r) => { const i = new Image(); i.onload = () => r(i); i.src = s.src; });
      const [x0, y0, x1, y1] = s.box, k = c.canvas.height / (y1 - y0), w = (x1 - x0) * k;
      c.drawImage(img, x0, y0, x1 - x0, y1 - y0, x + 60, 0, w, c.canvas.height);
      c.font = "14px monospace"; c.fillStyle = "#c00"; c.strokeStyle = "#c006";
      for (let y = Math.ceil(y0 / 25) * 25; y < y1; y += 25) { const yy = (y - y0) * k; c.beginPath(); c.moveTo(x + 60, yy); c.lineTo(x + 60 + w, yy); c.stroke(); if (y % 50 === 0) c.fillText(y, x + 2, yy + 5); }
      x += w + 60;
    }
  }, sheets.map((s) => ({ ...s, src: "data:image/png;base64," + fs.readFileSync(s.f).toString("base64") })));
  await p.screenshot({ path: out }); await b.close();
})();
