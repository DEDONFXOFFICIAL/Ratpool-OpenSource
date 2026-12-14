/**
 * Bake the UI plate textures.
 *
 *   npm run plates          → writes public/assets/ui/*.png
 *
 * The plates are the game's signature surface: cast metal, semi-frosted, with
 * a bevelled rim, chipped corners, rust in the low places and a dark outline
 * holding it all in. CSS gradients cannot get there — a gradient has no grain,
 * no mottle and no broken edge, which is exactly why the old plates read as
 * flat. So the surface is *painted*, once, into a texture, and CSS wears it as
 * a nine-slice `border-image`.
 *
 * Nine-slice is what makes one texture fit a 44px bar and a 580px dialog
 * without distorting: the four corners are drawn at their true size and only
 * the four edge strips stretch. That imposes one rule on the artwork, and it
 * is absolute — **an edge strip must be uniform along its length**, because
 * whatever is in it gets smeared the width of the plate. Every chip, nick and
 * rust bloom therefore lives in a corner; the edges carry only a cross-section
 * (the bevel), which stretches perfectly because it does not vary.
 *
 * The middle of each texture is never used: the CSS deliberately omits `fill`
 * so each element keeps painting its own `--face`. That is what lets the
 * podium rows, the tier cards and the rank tiles go on recolouring themselves
 * exactly as they do now.
 *
 * Rendered in Chrome through Playwright rather than a node canvas binding:
 * playwright is already a devDependency and works on this machine, and npm
 * cannot currently add a new package to this tree at all (arborist crashes on
 * the pnpm store inside node_modules). The PNGs are committed, so nobody needs
 * to run this to build the game — only to change the look.
 *
 * Deterministic: the noise is seeded, so re-running produces byte-identical
 * files and the diff stays empty unless the art actually changed.
 */
import { chromium } from "playwright";
import { mkdirSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const OUT = join(ROOT, "public", "assets", "ui");

/** Logical plate size and the nine-slice geometry, in logical units. */
const L = 128;
const SLICE = 26; // corner size — everything interesting happens inside this
const SS = 1; // 1:1 — the frame is displayed at roughly half the slice size,
// so this is already ~2x the pixels it needs. At 2x the nine PNGs came to a
// megabyte to carry gradients the eye cannot resolve at a 14px border.

/**
 * One entry per surface the UI can wear.
 *
 * `body` is the metal itself, top colour to bottom colour. `trim` is an inlaid
 * band just inside the outline — the gold on a primary button, absent on plain
 * stone. `rust` scales how much corrosion collects in the corners.
 */
const VARIANTS = {
  // The default panel: cold, mid-grey cast metal.
  stone: { body: ["#9a927f", "#6f6759", "#453f36", "#2b2823"], trim: null, rust: 1 },
  // A button sits proud of a panel, so its metal is a shade brighter and its
  // bevel a little harder. Same family, read as interactive.
  btn: { body: ["#a89e88", "#7c7364", "#4e473c", "#332f28"], trim: null, rust: 0.8 },
  // Header strips and dialog titles: the same plate in shadow.
  header: { body: ["#6e6659", "#514a3f", "#332f28", "#211e1a"], trim: null, rust: 1.1 },
  // The primary action. Blood red under a gold band — the one surface in the
  // game that is allowed to shout.
  red: { body: ["#a8392b", "#7e281f", "#521a15", "#33100d"], trim: ["#e8c163", "#8a6520"], rust: 0.7 },
  // Equipped, selected, owned.
  gold: { body: ["#b9974a", "#8e7130", "#5e4a1c", "#3a2d12"], trim: ["#f2d488", "#8a6520"], rust: 0.5 },
  // Sunken: a text field is a slot cut into the plate, lit from below.
  slot: { body: ["#26221d", "#2e2a23", "#37322a", "#3d372e"], trim: null, rust: 0.6, sunken: true },
  // The podium. Only three rows in the whole game wear these.
  place1: { body: ["#d9b45f", "#a8842f", "#6f5518", "#43320c"], trim: ["#ffe9a8", "#7a5a1c"], rust: 0.4 },
  place2: { body: ["#c6c2b8", "#948f85", "#5f5b53", "#3a3733"], trim: ["#eae6dc", "#6a665e"], rust: 0.5 },
  place3: { body: ["#c07a44", "#8d5528", "#5c3618", "#38200e"], trim: ["#e0a468", "#6b3f1c"], rust: 0.9 },
};
/** The page-side painter. Everything below runs inside Chrome. */
const PAINT = /* js */ `
(function () {
  // --- a seeded RNG, so the textures never churn between runs -------------
  function rng(seed) {
    let s = seed >>> 0;
    return function () {
      s ^= s << 13; s >>>= 0;
      s ^= s >> 17;
      s ^= s << 5; s >>>= 0;
      return s / 4294967296;
    };
  }

  function mix(a, b, t) {
    const pa = [parseInt(a.slice(1,3),16), parseInt(a.slice(3,5),16), parseInt(a.slice(5,7),16)];
    const pb = [parseInt(b.slice(1,3),16), parseInt(b.slice(3,5),16), parseInt(b.slice(5,7),16)];
    return 'rgb(' + pa.map((v,i)=>Math.round(v+(pb[i]-v)*t)).join(',') + ')';
  }

  /**
   * The plate outline.
   *
   * Cut corners are the game's whole visual language, so the base shape is an
   * octagon — but a clean 45-degree octagon is what a CSS clip-path already
   * gave us and it read as a graphic, not as a casting. Each corner therefore
   * takes a *broken* bite: the 45 is stepped, so the corner looks knocked off
   * rather than mitred. The step sizes are fixed, not random, because the four
   * corners have to look like they came out of the same mould.
   */
  function outline(x, cut) {
    const p = new Path2D();
    const S = ${L};
    const k = cut, s = cut * 0.42;      // the step in the middle of the bite
    // top-left
    p.moveTo(k, 0);
    // top-right
    p.lineTo(S - k, 0);
    p.lineTo(S - k + s, s * 0.7);
    p.lineTo(S, k);
    // bottom-right
    p.lineTo(S, S - k);
    p.lineTo(S - s * 0.7, S - k + s);
    p.lineTo(S - k, S);
    // bottom-left
    p.lineTo(k, S);
    p.lineTo(k - s, S - s * 0.6);
    p.lineTo(0, S - k);
    // top-left again
    p.lineTo(0, k);
    p.lineTo(s * 0.8, k - s * 0.8);
    p.closePath();
    return p;
  }

  /**
   * Frosted metal.
   *
   * Three layers, and all three matter: a broad vertical value ramp so the
   * plate is lit from above; slow cloudy mottle so the casting is uneven; and
   * a fine per-pixel grain so it is frosted rather than polished. Only the
   * grain is expensive, and it is drawn once into a tile and reused.
   */
  function metal(x, body, rnd) {
    const S = ${L};
    const g = x.createLinearGradient(0, 0, 0, S);
    g.addColorStop(0, body[0]);
    g.addColorStop(0.30, body[1]);
    g.addColorStop(0.72, body[2]);
    g.addColorStop(1, body[3]);
    x.fillStyle = g;
    x.fillRect(0, 0, S, S);

    // Cloudy mottle: overlapping soft blobs, alternately lighter and darker.
    x.save();
    x.globalCompositeOperation = 'overlay';
    for (let i = 0; i < 54; i++) {
      const cx = rnd() * S, cy = rnd() * S, r = 6 + rnd() * 26;
      const light = rnd() < 0.5;
      const rg = x.createRadialGradient(cx, cy, 0, cx, cy, r);
      rg.addColorStop(0, light ? 'rgba(255,255,255,0.30)' : 'rgba(0,0,0,0.30)');
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = rg;
      x.beginPath();
      x.arc(cx, cy, r, 0, 6.2832);
      x.fill();
    }
    x.restore();

    // A few deep gouges only. The *fine* frost does not live here — it ships
    // once as a seamless grain tile the CSS repeats over the whole element,
    // frame included. Putting per-pixel noise in nine separate plate textures
    // as well cost a megabyte of PNG to say the same thing nine times.
    x.save();
    x.lineCap = 'round';
    for (let i = 0; i < 13; i++) {
      const sx = rnd() * S, sy = rnd() * S;
      const len = 4 + rnd() * 22, ang = (rnd() - 0.5) * 0.5;
      const ex = sx + Math.cos(ang) * len, ey = sy + Math.sin(ang) * len;
      x.strokeStyle = 'rgba(0,0,0,' + (0.10 + rnd() * 0.16).toFixed(3) + ')';
      x.lineWidth = 0.7 + rnd() * 0.9;
      x.beginPath(); x.moveTo(sx, sy); x.lineTo(ex, ey); x.stroke();
      x.strokeStyle = 'rgba(255,255,255,' + (0.06 + rnd() * 0.12).toFixed(3) + ')';
      x.lineWidth = 0.5;
      x.beginPath(); x.moveTo(sx, sy - 0.8); x.lineTo(ex, ey - 0.8); x.stroke();
    }
    x.restore();
  }

  /** Corrosion, pooling where water would sit: the corners and the bottom. */
  function rust(x, amount, rnd) {
    if (amount <= 0) return;
    const S = ${L};
    const spots = Math.round(18 * amount);
    x.save();
    x.globalCompositeOperation = 'multiply';
    for (let i = 0; i < spots; i++) {
      // Biased into the corners: squaring a centred coordinate pushes samples
      // outwards, which is where rust actually collects on a real plate.
      const bx = (rnd() * 2 - 1), by = (rnd() * 2 - 1);
      const cx = (Math.sign(bx) * bx * bx * 0.5 + 0.5) * S;
      const cy = (Math.sign(by) * by * by * 0.5 + 0.5) * S;
      const r = 3 + rnd() * 13;
      const rg = x.createRadialGradient(cx, cy, 0, cx, cy, r);
      rg.addColorStop(0, 'rgba(126,68,30,' + (0.30 + rnd() * 0.3).toFixed(2) + ')');
      rg.addColorStop(0.6, 'rgba(150,96,52,0.16)');
      rg.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = rg;
      x.beginPath(); x.arc(cx, cy, r, 0, 6.2832); x.fill();
    }
    x.restore();
  }

  /**
   * The bevel and the outline.
   *
   * Drawn by stroking the plate outline repeatedly, inwards, with the stroke
   * colour running from bone at the top of the plate to black at its foot.
   * That is what makes a plate read as *cast* rather than *drawn round*: the
   * rim catches the room along its top edge and goes to nothing underneath.
   */
  function bevel(x, path, sunken) {
    const S = ${L};
    x.save();
    x.clip(path);
    const lit = x.createLinearGradient(0, 0, 0, S);
    if (sunken) {
      lit.addColorStop(0, 'rgba(0,0,0,0.72)');
      lit.addColorStop(0.45, 'rgba(0,0,0,0.28)');
      lit.addColorStop(1, 'rgba(255,255,255,0.16)');
    } else {
      lit.addColorStop(0, 'rgba(255,255,255,0.62)');
      lit.addColorStop(0.22, 'rgba(255,255,255,0.16)');
      lit.addColorStop(0.62, 'rgba(0,0,0,0.30)');
      lit.addColorStop(1, 'rgba(0,0,0,0.72)');
    }
    x.strokeStyle = lit;
    x.lineWidth = 7;
    x.stroke(path);
    x.restore();

    // The hard outline last, so nothing bleeds past the silhouette.
    x.strokeStyle = 'rgba(14,12,10,0.96)';
    x.lineWidth = 3;
    x.stroke(path);
  }

  /** An inlaid band just inside the rim — the gold on a primary. */
  function trim(x, path, colours, cut) {
    const S = ${L};
    x.save();
    x.clip(path);
    const g = x.createLinearGradient(0, 0, 0, S);
    g.addColorStop(0, colours[0]);
    g.addColorStop(0.5, mix(colours[0], colours[1], 0.55));
    g.addColorStop(1, colours[1]);
    x.strokeStyle = g;
    x.lineWidth = 3.2;
    // Inset by the outline plus the bevel, so the band sits *in* the rim
    // rather than on top of it.
    const inner = outline(x, cut);
    x.save();
    x.translate(S / 2, S / 2);
    x.scale((S - 13) / S, (S - 13) / S);
    x.translate(-S / 2, -S / 2);
    x.stroke(inner);
    x.restore();
    x.restore();
  }

  window.__paint = function (name, v) {
    const S = ${L}, ss = ${SS};
    const c = document.createElement('canvas');
    c.width = S * ss; c.height = S * ss;
    const x = c.getContext('2d');
    x.scale(ss, ss);
    // Seeded per variant name so each surface has its own grain but neither
    // changes between runs.
    let seed = 0;
    for (let i = 0; i < name.length; i++) seed = (seed * 31 + name.charCodeAt(i)) >>> 0;
    const rnd = rng(seed || 1);

    const cut = 14;
    const path = outline(x, cut);

    x.save();
    x.clip(path);
    metal(x, v.body, rnd);
    rust(x, v.rust, rnd);
    x.restore();

    if (v.trim) trim(x, path, v.trim, cut);
    bevel(x, path, !!v.sunken);

    return c.toDataURL('image/png').split(',')[1];
  };

  /**
   * The frosted grain, as a separately tiled layer.
   *
   * The plate texture only supplies the frame; the middle of every element is
   * its own --face gradient, and a gradient with no grain is the flat look we
   * are trying to leave behind. So the grain also ships as a small seamless
   * tile that the CSS repeats across the whole face. Seamless by construction:
   * every dot is drawn again at each wrapped offset it overlaps.
   */
  window.__grain = function (size) {
    const c = document.createElement('canvas');
    c.width = c.height = size;
    const x = c.getContext('2d');
    const rnd = rng(0x9e3779b9);
    x.fillStyle = 'rgb(128,128,128)';   // neutral for overlay / soft-light
    x.fillRect(0, 0, size, size);
    const dot = (cx, cy, r, a) => {
      const rg = x.createRadialGradient(cx, cy, 0, cx, cy, r);
      rg.addColorStop(0, a > 0 ? 'rgba(255,255,255,' + a + ')' : 'rgba(0,0,0,' + (-a) + ')');
      rg.addColorStop(1, 'rgba(128,128,128,0)');
      x.fillStyle = rg;
      x.beginPath(); x.arc(cx, cy, r, 0, 6.2832); x.fill();
    };
    for (let i = 0; i < 2600; i++) {
      const cx = rnd() * size, cy = rnd() * size;
      const r = 0.6 + rnd() * 2.4;
      const a = (rnd() < 0.5 ? 1 : -1) * (0.05 + rnd() * 0.16);
      // Draw at every wrap so the tile has no seam.
      for (const ox of [-size, 0, size]) {
        for (const oy of [-size, 0, size]) {
          if (cx + ox > -r && cx + ox < size + r && cy + oy > -r && cy + oy < size + r) {
            dot(cx + ox, cy + oy, r, a);
          }
        }
      }
    }
    return c.toDataURL('image/png').split(',')[1];
  };
})();
`;

const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage();
await page.setContent("<!doctype html><body></body>");
await page.addScriptTag({ content: PAINT });

mkdirSync(OUT, { recursive: true });

let bytes = 0;
for (const [name, v] of Object.entries(VARIANTS)) {
  const b64 = await page.evaluate(([n, vv]) => window.__paint(n, vv), [name, v]);
  const buf = Buffer.from(b64, "base64");
  writeFileSync(join(OUT, `plate-${name}.png`), buf);
  bytes += buf.length;
  console.log(`    plate-${name}.png  ${(buf.length / 1024).toFixed(1)}KB`);
}

const grain = Buffer.from(await page.evaluate((s) => window.__grain(s), 128), "base64");
writeFileSync(join(OUT, "grain.png"), grain);
bytes += grain.length;
console.log(`    grain.png  ${(grain.length / 1024).toFixed(1)}KB`);

await browser.close();
console.log(`\nplates baked → public/assets/ui  (${(bytes / 1024).toFixed(0)}KB total)`);
console.log(`nine-slice: ${L}x${L} logical at ${SS}x, corner slice ${SLICE} logical = ${SLICE * SS}px`);
