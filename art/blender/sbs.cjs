// Side-by-side contact sheet of images: node sbs.cjs out.png a.png b.png ... (each scaled to 640px tall)
const { chromium } = require("playwright");
const fs = require("fs");
const [out, ...ins] = process.argv.slice(2);
const H = 640;
(async () => {
  const b = await chromium.launch({ channel: "chrome" });
  const p = await b.newPage({ viewport: { width: H * ins.length, height: H } });
  const imgs = ins.map((f) => `<img src="data:image/png;base64,${fs.readFileSync(f).toString("base64")}" style="height:${H}px;width:${H}px;object-fit:contain;background:#fff;outline:1px solid #999">`).join("");
  await p.setContent(`<body style="margin:0;display:flex">${imgs}</body>`);
  await p.waitForTimeout(300);
  await p.screenshot({ path: out });
  await b.close();
})();
