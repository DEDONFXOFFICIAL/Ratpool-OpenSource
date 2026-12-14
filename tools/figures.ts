/**
 * Figure inspector — a dev-only page for looking at the arena rat properly.
 *
 * In the fight a fighter is about fifty pixels tall, which is far too small to
 * judge. Every art problem so far (the rat that read as a teddy bear, the white
 * sock on the muzzle, the arm buried under the gun) was invisible at gameplay
 * scale and obvious the moment the figure was drawn large. This renders the
 * exact same rig the arena uses — same canvases, same offsets, same z-order —
 * blown up, across every build and weapon, so silhouettes can be compared.
 *
 * It is not part of the game and ships with nothing: `vite dev`, then open
 * /tools/figures.html. `npm run figures` screenshots it.
 */

import { buildFigureCanvases, drawFigure, FIGURE_RIG } from "@/arena/ratFigure";
import { WEAPONS } from "@/arena/shared";
import { defaultTraits } from "@/state/traits";
import type { BodyFrame, CharacterTraits } from "@/state/types";

const out = document.getElementById("out")!;

/** How much bigger than life. The arena draws this rig at 1:1, and a rat is
 *  roughly 60 logical units tall, so the cell has to fit ZOOM x 60 plus the
 *  gun's reach or the figure simply overflows and looks broken. */
const ZOOM = 2.6;
const CELL_W = 230;
const CELL_H = 210;

function cell(label: string, paint: (ctx: CanvasRenderingContext2D) => void) {
  const fig = document.createElement("figure");
  fig.className = "cell";
  fig.style.margin = "0";
  const cv = document.createElement("canvas");
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = CELL_W * dpr;
  cv.height = CELL_H * dpr;
  cv.style.width = `${CELL_W}px`;
  cv.style.height = `${CELL_H}px`;
  const ctx = cv.getContext("2d")!;
  ctx.scale(dpr, dpr);

  // A neutral mid ground: the arena is nearly black, which flatters any
  // silhouette. Judging a shape against grey is the honest test.
  ctx.fillStyle = "#3a3f4a";
  ctx.fillRect(0, 0, CELL_W, CELL_H);

  // Ground line at the rat's feet, so height and stance can be compared.
  ctx.strokeStyle = "rgba(255,255,255,0.18)";
  ctx.beginPath();
  ctx.moveTo(0, CELL_H - 30);
  ctx.lineTo(CELL_W, CELL_H - 30);
  ctx.stroke();

  paint(ctx);

  const cap = document.createElement("figcaption");
  cap.textContent = label;
  fig.append(cv, cap);
  return fig;
}

function section(title: string) {
  const h = document.createElement("h2");
  h.textContent = title;
  const row = document.createElement("div");
  row.className = "row";
  out.append(h, row);
  return row;
}

/** Draw one rat, feet on the ground line, at ZOOM. */
function paintRat(
  ctx: CanvasRenderingContext2D,
  traits: CharacterTraits,
  weapon: number,
  armAngle: number,
  gear: string[] = [],
) {
  const canvases = buildFigureCanvases(traits, WEAPONS.length, gear);
  ctx.save();
  ctx.translate(CELL_W / 2, CELL_H - 30);
  ctx.scale(ZOOM, ZOOM);
  // The rig is drawn around the body centre, so lift it by half a body to put
  // the feet on the line rather than the hips.
  ctx.translate(0, -10);
  drawFigure(ctx, canvases, { weapon, armAngle, tailAngle: 0.2, breathe: 0 });
  ctx.restore();
}

const FRAMES: BodyFrame[] = ["slim", "fit", "thick", "fat"];

// --- builds, side on, unarmed-ish -------------------------------------------
{
  const row = section("Body frames — pistol, arm level");
  for (const bodyFrame of FRAMES) {
    row.append(
      cell(bodyFrame, (ctx) => paintRat(ctx, { ...defaultTraits(), bodyFrame }, 0, 0)),
    );
  }
}

// --- every weapon, one build ------------------------------------------------
{
  const row = section("Weapons — fit build");
  WEAPONS.forEach((w, i) => {
    row.append(cell(w.name, (ctx) => paintRat(ctx, defaultTraits(), i, 0)));
  });
}

// --- aim arc ----------------------------------------------------------------
{
  const row = section("Aim arc — rifle");
  for (const deg of [-60, -30, 0, 30, 60]) {
    row.append(
      cell(`${deg}°`, (ctx) => paintRat(ctx, defaultTraits(), 3, (deg * Math.PI) / 180)),
    );
  }
}

// --- gear -------------------------------------------------------------------
{
  const row = section("Gear");
  const sets: [string, string[]][] = [
    ["none", []],
    ["plate", ["g_plate"]],
    ["helmet", ["g_helmet"]],
    ["plate + helmet + boots", ["g_plate", "g_helmet", "b_combat"]],
  ];
  for (const [label, gear] of sets) {
    row.append(cell(label, (ctx) => paintRat(ctx, defaultTraits(), 0, 0, gear)));
  }
}

// --- the rig, exploded ------------------------------------------------------
// Which part is which, and where its origin sits. A part drawn at the wrong
// origin looks like a limb that has come off its socket, and is very hard to
// spot on an assembled fifty-pixel rat.
{
  const row = section("Rig parts and origins");
  const canvases = buildFigureCanvases(defaultTraits(), WEAPONS.length, []);
  for (const r of FIGURE_RIG) {
    const src =
      r.part === "arm"
        ? canvases.arms[0]
        : r.part === "backLeg" || r.part === "frontLeg"
          ? canvases.leg
          : (canvases as unknown as Record<string, HTMLCanvasElement>)[r.part];
    row.append(
      cell(`${r.part}  ${src?.width ?? 0}×${src?.height ?? 0}`, (ctx) => {
        if (!src || !src.width) return;
        const s = Math.min((CELL_W - 20) / src.width, (CELL_H - 50) / src.height);
        const w = src.width * s;
        const h = src.height * s;
        const x = (CELL_W - w) / 2;
        const y = (CELL_H - 30 - h) / 2;
        ctx.drawImage(src, x, y, w, h);
        ctx.fillStyle = "#ff4d4d";
        ctx.beginPath();
        ctx.arc(x + w * r.ox, y + h * r.oy, 3, 0, Math.PI * 2);
        ctx.fill();
      }),
    );
  }
}
