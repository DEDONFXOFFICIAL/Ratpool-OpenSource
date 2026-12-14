import { shade } from "./appearance";

export interface Garment { color: string; style: string; sleeves?: boolean }

// Legacy hex values still resolve to their old carrier. Named garments add
// actual cuts without changing the persisted/network shape of CharacterTraits.
export const COATS: Record<string, Garment> = {
  scrap: { color: "#776e53", style: "scrap" },
  boiler: { color: "#886042", style: "boiler", sleeves: true },
  cropped: { color: "#743e42", style: "cropped", sleeves: true },
  longcoat: { color: "#3c555c", style: "longcoat", sleeves: true },
  harness: { color: "#765139", style: "harness" },
  tank: { color: "#b7b09a", style: "tank" },
  quilted: { color: "#59674e", style: "quilted" },
};
export const PANTS: Record<string, Garment> = {
  cargo: { color: "#58634b", style: "cargo" },
  denim: { color: "#526675", style: "denim" },
  shorts: { color: "#897454", style: "shorts" },
  knees: { color: "#484a4d", style: "knees" },
  track: { color: "#633b40", style: "track" },
  wraps: { color: "#a49b80", style: "wraps" },
};
export const SHOES: Record<string, string> = { boots: "#33302c", work: "#91633d", high: "#793f42", wraps: "#b3aa8f" };
export const coatOf = (value: string): Garment => COATS[value] ?? { color: value === "olive" ? "#4a4a2e" : value || "#4a4a2e", style: "plate" };
export const pantsOf = (value: string): Garment => PANTS[value] ?? { color: value || "#4b4b52", style: "legacy" };

/** Torso space is [-1,1] wide and [0,2] long. A side camera uses half the
 * width, keeping the collar, pockets, straps and hem at the same body landmarks. */
export function drawCoat(x: CanvasRenderingContext2D, value: string, side: boolean) {
  const { color, style } = coatOf(value);
  x.save();
  if (side) x.scale(.7, 1);
  const paint = (d: string, fill = color) => {
    const p = new Path2D(d);
    x.fillStyle = fill;
    x.strokeStyle = shade(color, -55);
    x.lineWidth = .065;
    x.lineJoin = "round";
    x.fill(p); x.stroke(p);
  };
  if (style === "harness") {
    paint("M-.75 0 L-.45 0 L.8 1.7 L.5 1.9Z");
    paint("M.75 0 L.45 0 L-.8 1.7 L-.5 1.9Z");
    paint("M-1 1.45 L1 1.45 L1 1.7 L-1 1.7Z");
  } else {
    const hem = style === "longcoat" ? 2.55 : style === "cropped" ? 1.3 : 1.95;
    paint(`M-.95 .1 L-.4 0 Q0 .45 .4 0 L.95 .1 L.85 .65 L1 ${hem} L.16 ${hem} L0 ${hem - .28} L-.16 ${hem} L-1 ${hem} L-.85 .65Z`);
    if (style === "tank") {
      paint("M-.9 1.65 L-.55 1.9 L-.45 1.68 L-.12 1.95 L.05 1.72 L.4 1.88 L.65 1.68 L.95 1.85 L.95 2 L-.95 2Z", shade(color, -22));
    } else {
      x.strokeStyle = shade(color, -45); x.lineWidth = .065;
      x.beginPath(); x.moveTo(0, .3); x.lineTo(0, hem - .2); x.stroke();
      if (["longcoat", "cropped", "boiler"].includes(style)) {
        paint("M-.4 0 L-.1 .3 L-.35 .72 L-.62 .2Z", shade(color, 28));
        paint("M.4 0 L.1 .3 L.35 .72 L.62 .2Z", shade(color, 28));
      }
      if (style === "quilted") {
        for (let y = .6; y < 1.9; y += .28) {
          x.beginPath(); x.moveTo(-.82, y); x.lineTo(.82, y); x.stroke();
        }
      } else {
        paint("M-.75 .75 L-.23 .75 L-.23 1.18 L-.75 1.18Z", shade(color, 15));
        paint("M.23 .75 L.75 .75 L.75 1.18 L.23 1.18Z", shade(color, 15));
      }
      if (style === "scrap") {
        paint("M-.82 .25 L-.3 .23 L-.25 .62 L-.9 .64Z", "#a9a59a");
        paint("M.3 1.28 L.88 1.15 L.92 1.8 L.28 1.82Z", "#a9a59a");
      }
    }
  }
  // Brass buckle ties the kit to the UI gold without noisy tiny ornament.
  if (style !== "tank") {
    x.save();
    if (style === "cropped") x.translate(0, -.4);
    paint("M-.13 1.42 L.13 1.42 L.13 1.65 L-.13 1.65Z", "#c2a064");
    x.restore();
  }
  x.restore();
}

/** Leg detailing is drawn over the garment silhouette, not as a floating badge. */
export function trouserDetail(x: CanvasRenderingContext2D, style: string) {
  x.save();
  x.strokeStyle = "rgba(20,20,18,.65)";
  x.fillStyle = "#b3aa8f";
  x.lineWidth = .09;
  if (style === "cargo") { x.fillStyle = "#748064"; x.fillRect(.18, .3, .32, .4); x.strokeRect(.18, .3, .32, .4); }
  if (style === "denim") { x.fillStyle = "#90a0a0"; x.fillRect(-.48, 1.35, .96, .22); }
  if (style === "shorts") { x.fillRect(-.3, .28, .45, .3); x.strokeRect(-.3, .28, .45, .3); }
  if (style === "knees") { x.fillStyle = "#9e998a"; x.fillRect(-.4, .65, .8, .4); x.strokeRect(-.4, .65, .8, .4); }
  if (style === "track") { x.fillRect(-.42, .08, .13, 1.45); }
  if (style === "wraps") for (let y = .1; y < 1.6; y += .25) { x.beginPath(); x.moveTo(-.45, y + .15); x.lineTo(.45, y); x.stroke(); }
  x.restore();
}
