import { bakedPart, bakedReady, bakedRig, ratColours } from "./bakedRat";
import { COATS, coatOf, drawCoat, pantsOf, trouserDetail, SHOES } from "@/art/garments";
import type { BodyFrame, CharacterTraits } from "@/state/types";
import { gearKeys } from "@/state/traits";
import { shade, vestFaces, RAT_SKIN } from "@/art/appearance";
import { hairShape, beardShape, lensShape } from "@/art/headTraits";

/**
 * The in-arena fighter: a side-view action rat, drawn part by part from the same
 * traits the player built in the creator.
 *
 * Three things matter here.
 *
 * **It is drawn, not assembled from photos of parts.** Every piece is inked with
 * a dark outline, shaded with a lit top and a shadowed underside, and given the
 * cream chest, pink extremities and bead eye of the portrait art — so the rat
 * fighting in the arena reads as the same character the player made, rather than
 * a stack of rounded rectangles that happens to share its colours.
 *
 * **The body frame is real.** Slim, fit, thick and heavy change the silhouette:
 * chest width, belly drop, limb thickness and head size all move together. A
 * heavy rat is visibly heavy from across the map.
 *
 * **It is supersampled.** Parts are authored in small logical units — the scene's
 * offsets and the muzzle table are expressed in those units — but rasterised at
 * {@link FIGURE_SS}x and scaled back down, which is what lets a 30-unit torso
 * carry a 1.6-unit ink line without it turning to mush.
 *
 * Parts face +x. The scene mirrors the whole container with scaleX = facing, so
 * nothing here ever describes a left-facing pose.
 */

export interface FigureCanvases {
  rig?: RigPart[];
  torso: HTMLCanvasElement;
  head: HTMLCanvasElement;
  leg: HTMLCanvasElement;
  tail: HTMLCanvasElement;
  arms: HTMLCanvasElement[]; // one per weapon index
}

/** Rasterisation multiplier. Parts are drawn small and displayed at 1/SS. */
export const FIGURE_SS = 4;

// Local shoulder x inside the arm canvas, and muzzle distance from the shoulder
// along the arm for each weapon. Both in logical units — unchanged by FIGURE_SS.
export const ARM_SHOULDER_X = 6;

/**
 * How far the paw sits from the shoulder the arm pivots about.
 *
 * The arm canvas puts the shoulder at x=7 (its 0.125 origin across 56 units) and
 * closes the paw around a grip at x=25.4. That gap is the one number the weapon
 * sprite needs: it is hung on the fist, and the fist is here, whatever the arm
 * is currently pointing at.
 */
export const pawDist = (): number => bakedRig()?.pawDist ?? 18.4;

/**
 * The baked item sprites, in WEAPONS order.
 *
 * Each entry is the texture key of an image in `public/assets/items/v2`, the
 * sprite's length in rig units, and where along it the paw closes — 0 at the
 * butt, 1 at the muzzle. The anchors come from `scripts/import-art.sh`'s trim
 * boxes, so the two have to agree; the lengths are chosen against the rat's own
 * 67-unit height so a gun reads as carried rather than towed.
 */
export interface ItemArt {
  key: string;
  /** Length in figure units, tip to tail of the art. */
  len: number;
  /** Where along that length the paw grips it, 0..1. */
  grip: number;
  /**
   * Where DOWN the art the paw grips it, 0 top .. 1 bottom. The painted
   * weapons hang their handles well below the barrel, so the sprite is pinned
   * to the fist at the handle rather than at the middle of its box. Default 0.5.
   */
  hang?: number;
  /** How far above the paw the weapon rides, perpendicular to the arm. */
  lift?: number;
  /**
   * Where the barrel axis runs, as a fraction DOWN the sprite: 0 is the top
   * edge of the art, 1 the bottom.
   *
   * The sprite is hung on the fist by its vertical centre, and a gun's bounding
   * box is not centred on its bore — the grip, the magazine and the trigger all
   * hang below the barrel, so the middle of the box sits well under the line the
   * round actually leaves on. That is the whole of "the bullets come out at the
   * bottom of the gun, not at the mouth": the shot was leaving the centre of a
   * rectangle instead of the end of a barrel, and at these lengths the error is
   * several rat-widths of miss at range.
   *
   * Measured off the baked art rather than guessed — the widest-spanning row of
   * pixels in a weapon sprite IS its barrel. Omit it for anything with no bore.
   */
  bore?: number;
  /**
   * How far along the aim from the shoulder the gripping paw sits. Left out,
   * the arm is held straight out (a pistol, the cutlass); a long gun is drawn
   * in with its stock at the shoulder, so the arm bends.
   */
  hold?: number;
  /**
   * Where the other paw closes on the weapon, as fractions across and down the
   * art: under the pistol grip, on a rifle's handguard, under a launcher's
   * tube. Left out, the weapon is one-handed and the other arm hangs.
   */
  support?: [number, number];
}

export const ITEM_ART: ItemArt[] = [
  // Sized against the pistol, which the owner called perfect (2026-09-29): the
  // other guns in proportion to it, big enough to tell a shotgun from a rifle at
  // a glance without dwarfing the rat (67 units tall). The launcher is the one
  // big thing on the field. The cutlass keeps its length, which is its reach.
  //
  // `bore` is the measured barrel line. See the field's note: without it the
  // round leaves the middle of the sprite's bounding box, which on a pistol is
  // most of a centimetre below the actual muzzle and reads exactly the way the
  // owner described it.
  //
  // grip / hang / bore are the painted weapons' own anchor points
  // (art-drop/high-quality/anchors.json: grip centre and barrel tip), as
  // fractions of each image after trimming to its visible pixels. Re-derive
  // them with scripts/import-art.sh's trim boxes if the art changes.
  //
  // Each gun is held its own way (owner, 2026-09-29): the pistol out at arm's
  // length in one straight arm with the other paw cupped under the grip; the
  // SMG, shotgun, rifle and sniper drawn in to the shoulder with the other paw
  // forward on the handguard; the launcher up on the shoulder with both paws
  // under the tube.
  { key: "it_pistol", len: 19, grip: 0.187, hang: 0.635, bore: 0.163, support: [0.12, 1.02] },
  { key: "it_smg", len: 36, grip: 0.415, hang: 0.612, bore: 0.19, hold: 13.5, lift: -1, support: [0.72, 0.42] },
  { key: "it_shotgun", len: 50, grip: 0.293, hang: 0.375, bore: 0.137, hold: 13, lift: 1, support: [0.62, 0.42] },
  { key: "it_rifle", len: 52, grip: 0.293, hang: 0.634, bore: 0.278, hold: 13.5, lift: -1, support: [0.6, 0.36] },
  { key: "it_sniper", len: 62, grip: 0.254, hang: 0.82, bore: 0.409, hold: 14, lift: -2, support: [0.5, 0.6] },
  // Shouldered. A launcher is not held out in a fist like a sidearm — the tube
  // rides on the shoulder and the paws steady it underneath, which is the
  // silhouette that says "bazooka" from across the map. The painted launcher
  // hangs its hand grip under the tube, so a grip just ahead of and below the
  // shoulder puts the tube across it.
  { key: "it_rocket", len: 88, grip: 0.302, hang: 0.85, bore: 0.412, hold: 5, lift: -10.5, support: [0.45, 0.6] },
  // The owner's own cutlass (art/items/Cutlass.png), repainted rusty to
  // sit with the guns (2026-09-29). The paw closes on the middle of the wooden
  // handle, which is the first quarter of the art, so the whole blade is out in
  // front of it. It keeps the length it was already given: everything
  // downstream is derived rather than typed, so this one number is also the
  // blade's reach (see armMuzzle and meleeReach in ArenaScene).
  //
  // No `bore`: nothing leaves a cutlass.
  { key: "it_cutlass", len: 58, grip: 0.12, hang: 0.66 },
];

/**
 * Distance from the shoulder to the muzzle, per weapon.
 *
 * Derived from the art rather than hand-typed, which is the point: these used to
 * be six numbers guessed against six procedurally drawn guns, and every time the
 * drawing changed they were quietly wrong and bullets left the wrong part of the
 * barrel. Now the sprite's own length and grip decide, so the muzzle is where
 * the muzzle is.
 */
export const armMuzzle = (i: number): number | undefined => {
  const a = ITEM_ART[i];
  return a ? holdOf(i) + a.len * (1 - a.grip) : undefined;
};

// --- two paws on the gun -------------------------------------------------------
//
// The drawn arm is one straight picture. Cut at the elbow it becomes an upper
// arm and a forearm, and two of those (the near arm over the gun, the far arm
// behind it, owner 2026-09-29) can close both paws on any weapon: each arm is
// solved to put its fist on a point of the gun, the elbow falling below.

interface Pt { x: number; y: number }

/** The arm's joints in its own canvas pixels, and its bone lengths in rig units. */
interface ArmBones {
  /** The arm canvas, in pixels. */
  width: number;
  height: number;
  shoulder: Pt;
  elbow: Pt;
  fist: Pt;
  upperLen: number;
  foreLen: number;
  /** The angle each bone already lies at in the picture. */
  upperAngle: number;
  foreAngle: number;
  /** Half the arm's thickness at the elbow, in pixels. */
  elbowR: number;
}

/**
 * Measured off the drawn arm (public/assets/rat2d/arm.png, 120 x 45): the
 * elbow bump sits at x 62, and the arm's centre line runs along y 25.5 from
 * the elbow to the fist, which is `pawDist` out from the shoulder pivot.
 */
const ELBOW_AT = 62 / 120;
const ARM_MID_Y = 25.5 / 45;

export function armBones(): ArmBones {
  const rig = bakedRig();
  const px = FIGURE_SS;
  const p = rig?.parts.arm;
  const arm = p ? { width: p.w, height: p.h } : { width: 56 * px, height: 14 * px };
  const shoulder = p ? { x: p.ox * p.w, y: p.oy * p.h } : { x: 0.125 * arm.width, y: 0.5 * arm.height };
  const midY = p ? ARM_MID_Y * arm.height : shoulder.y;
  const fist = { x: shoulder.x + pawDist() * px, y: midY };
  const elbow = p ? { x: ELBOW_AT * arm.width, y: midY } : { x: (shoulder.x + fist.x) / 2, y: midY };
  return {
    width: arm.width, height: arm.height,
    shoulder, elbow, fist,
    upperLen: Math.hypot(elbow.x - shoulder.x, elbow.y - shoulder.y) / px,
    foreLen: Math.hypot(fist.x - elbow.x, fist.y - elbow.y) / px,
    upperAngle: Math.atan2(elbow.y - shoulder.y, elbow.x - shoulder.x),
    foreAngle: Math.atan2(fist.y - elbow.y, fist.x - elbow.x),
    elbowR: p ? 13 : arm.height * 0.2,
  };
}

/** Where the upper arm and the forearm pivot, as origins (0..1) across their canvases. */
export function armPivots(): { upper: Pt; fore: Pt } {
  const b = armBones();
  return {
    upper: { x: b.shoulder.x / b.width, y: b.shoulder.y / b.height },
    fore: { x: b.elbow.x / b.width, y: b.elbow.y / b.height },
  };
}

/**
 * The arm cut at the elbow: an upper arm ending in a round cap and a forearm
 * starting in one, each on a canvas the size of the whole arm so the pivots
 * stay where the picture puts them. The upper arm's cap is inked, because at
 * a bend it is the outline of the elbow; the forearm, drawn over it, hides
 * the seam. `far` darkens both for the arm on the other side of the body.
 */
export function splitArm(arm: HTMLCanvasElement, far = false): { upper: HTMLCanvasElement; fore: HTMLCanvasElement } {
  const b = armBones();
  const piece = (keepUpper: boolean) => {
    const c = document.createElement("canvas");
    c.width = arm.width;
    c.height = arm.height;
    const x = c.getContext("2d")!;
    x.drawImage(arm, 0, 0);
    if (far) {
      // 72% brightness, without a canvas filter (slow on a phone): black at
      // 28% laid over the arm's own pixels only.
      x.globalCompositeOperation = "source-atop";
      x.fillStyle = "rgba(0,0,0,.28)";
      x.fillRect(0, 0, c.width, c.height);
    }
    x.globalCompositeOperation = "destination-in";
    // Opaque: the mask keeps the arm's own alpha. The darkening fill above
    // left a 28% style that turned the whole far arm nearly see-through.
    x.fillStyle = "#000";
    x.beginPath();
    if (keepUpper) x.rect(0, 0, b.elbow.x, c.height);
    else x.rect(b.elbow.x, 0, c.width - b.elbow.x, c.height);
    x.arc(b.elbow.x, b.elbow.y, b.elbowR, 0, Math.PI * 2);
    x.fill();
    x.globalCompositeOperation = "source-atop";
    if (keepUpper) {
      x.strokeStyle = far ? "rgba(14,11,9,.9)" : "rgba(24,19,15,.9)";
      x.lineWidth = 2.4;
      x.beginPath();
      x.arc(b.elbow.x, b.elbow.y, b.elbowR - 1.2, -Math.PI / 2, Math.PI / 2);
      x.stroke();
    }
    return c;
  };
  return { upper: piece(true), fore: piece(false) };
}

/** How far along the aim the gripping paw sits: the weapon's own, or a straight arm. */
export function holdOf(i: number): number {
  const a = ITEM_ART[i];
  if (a?.hold !== undefined) return a.hold;
  const b = armBones();
  const reach = b.upperLen + b.foreLen - 0.4;
  const lift = a?.lift ?? 0;
  return Math.sqrt(Math.max(0, reach * reach - lift * lift));
}

/**
 * Where the far shoulder sits, from the near one, measured along the aim: a
 * little ahead, as a body turned into its gun carries it, and always hidden by
 * the chest or the head. It turns with the aim, so the far paw's reach to the
 * gun is the same at every angle.
 */
const FAR_SHOULDER = { along: 5, up: -0.5 };
/**
 * How far the far arm may lengthen to reach a long gun's handguard. It is drawn
 * behind the body, so only its forearm and paw show, and a rat's arm is short
 * against a rifle.
 */
const FAR_STRETCH = 1.3;

export interface BonePose { x: number; y: number; rot: number }
export interface HoldPose {
  gun: BonePose;
  nearUpper: BonePose;
  nearFore: BonePose;
  farUpper: BonePose;
  farFore: BonePose;
  /** How much the far arm is drawn lengthened, along itself; 1 is its own length. */
  farScale: number;
}

/**
 * One arm solved onto a point: the fist on the target, the elbow falling below.
 * Up to `stretch`, an arm too short for the target is lengthened along itself
 * (the picture scaled across by `scale`) rather than left short of it.
 */
function solveArm(b: ArmBones, s: Pt, t: Pt, stretch = 1): { upper: BonePose; fore: BonePose; scale: number } {
  const dx = t.x - s.x, dy = t.y - s.y;
  const dist = Math.hypot(dx, dy);
  const scale = clamp(dist / (b.upperLen + b.foreLen - 0.3), 1, stretch);
  // Lengthened across the picture only, so the bones' own angles shift too.
  const ux = (b.elbow.x - b.shoulder.x) * scale, uy = b.elbow.y - b.shoulder.y;
  const fx = (b.fist.x - b.elbow.x) * scale, fy = b.fist.y - b.elbow.y;
  const l1 = Math.hypot(ux, uy) / FIGURE_SS, l2 = Math.hypot(fx, fy) / FIGURE_SS;
  const d = Math.min(l1 + l2 - 1e-3, Math.max(Math.abs(l1 - l2) + 1e-3, dist));
  const base = Math.atan2(dy, dx);
  const bend = Math.acos(clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1));
  const upper = base + bend;
  const elbow = { x: s.x + l1 * Math.cos(upper), y: s.y + l1 * Math.sin(upper) };
  const fore = Math.atan2(t.y - elbow.y, t.x - elbow.x);
  return {
    upper: { x: s.x, y: s.y, rot: upper - Math.atan2(uy, ux) },
    fore: { x: elbow.x, y: elbow.y, rot: fore - Math.atan2(fy, fx) },
    scale,
  };
}

function clamp(v: number, lo: number, hi: number) {
  return Math.min(hi, Math.max(lo, v));
}

/**
 * Where the gun and both arms go for weapon `i` aimed at `aim` (radians, in the
 * figure's own facing-right space) from the near shoulder `s`, in rig units.
 * `aspect` is the weapon art's height over its width, which only the loaded
 * picture knows. The gun is placed by its grip, so the muzzle is still exactly
 * {@link armMuzzle} out along the aim.
 */
export function holdPose(i: number, aim: number, s: Pt, aspect: number): HoldPose {
  const a = ITEM_ART[i] ?? ITEM_ART[0];
  const b = armBones();
  const cs = Math.cos(aim), sn = Math.sin(aim);
  const hold = holdOf(i), lift = a.lift ?? 0;
  // along the aim, and "up" off it
  const at = (along: number, up: number): Pt => ({ x: s.x + cs * along + sn * up, y: s.y + sn * along - cs * up });
  const grip = at(hold, lift);
  const near = solveArm(b, s, grip);
  let far: ReturnType<typeof solveArm>;
  if (a.support) {
    const h = a.len * aspect;
    const target = at(hold + (a.support[0] - a.grip) * a.len, lift - (a.support[1] - (a.hang ?? 0.5)) * h);
    far = solveArm(b, at(FAR_SHOULDER.along, FAR_SHOULDER.up), target, FAR_STRETCH);
  } else {
    // One-handed: the other arm hangs by the side, a little forward, whatever
    // the blade is doing.
    const fs = { x: s.x + 1.5, y: s.y + 0.5 };
    far = solveArm(b, fs, { x: fs.x + 3, y: fs.y + b.upperLen + b.foreLen - 3 });
  }
  return {
    gun: { x: grip.x, y: grip.y, rot: aim },
    nearUpper: near.upper,
    nearFore: near.fore,
    farUpper: far.upper,
    farFore: far.fore,
    farScale: far.scale,
  };
}

/**
 * How far ABOVE the fist the barrel axis runs, in rig units.
 *
 * Same principle as {@link armMuzzle}: derived from the picture so the picture
 * cannot lie. The sprite hangs on the fist by its vertical centre, and this is
 * the gap between that centre and the bore measured in {@link ItemArt.bore} —
 * so a round starts on the barrel instead of somewhere inside the grip.
 *
 * The art's own aspect ratio is needed to turn a fraction of the height into
 * rig units, and only the loaded texture knows it, so the scene caches this per
 * weapon once the images are in.
 */
export const boreLift = (i: number, srcW: number, srcH: number): number => {
  const a = ITEM_ART[i];
  if (!a || a.bore === undefined || !srcW) return 0;
  return ((a.hang ?? 0.5) - a.bore) * a.len * (srcH / srcW);
};

const SKIN = RAT_SKIN; // ears, nose, tail, paws
const CREAM = "#e6dcc4"; // chest and belly

/** Ink is derived from the fur so a pale rat is not outlined in dead black. */
function inkOf(fur: string): string {
  return shade(fur, -72);
}

// Keep the selected pigment identical to the portrait; the existing rim light
// separates a dark coat from the arena without changing the player's fur dye.
const litFur = (fur: string) => fur;

/** A bright edge along the top of the current path, drawn inside the shape. */
function rim(x: CanvasRenderingContext2D, colour: string, alpha = 0.6, width = 1.1) {
  x.save();
  x.clip();
  x.globalAlpha = alpha;
  x.strokeStyle = colour;
  x.lineWidth = width * 2; // half is clipped away, leaving a crisp inner edge
  x.stroke();
  x.restore();
}

interface Build {
  torsoW: number;
  torsoH: number;
  bellyBulge: number; // how far the gut pushes past the chest
  headR: number;
  limb: number; // arm / leg thickness
  legW: number;
}

const BUILDS: Record<BodyFrame, Build> = {
  slim: { torsoW: 17, torsoH: 22, bellyBulge: 0.0, headR: 8.8, limb: 3.0, legW: 6.0 },
  fit: { torsoW: 20, torsoH: 22, bellyBulge: 0.6, headR: 9.1, limb: 3.8, legW: 7.0 },
  thick: { torsoW: 23, torsoH: 23, bellyBulge: 2.2, headR: 9.2, limb: 4.6, legW: 8.2 },
  fat: { torsoW: 26, torsoH: 24, bellyBulge: 4.2, headR: 9.3, limb: 5.4, legW: 9.4 },
};

const buildOf = (t: CharacterTraits): Build => BUILDS[(t.bodyFrame ?? "fit") as BodyFrame] ?? BUILDS.fit;

/** A canvas of `w`x`h` logical units, rasterised at FIGURE_SS and pre-scaled. */
function cv(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement("canvas");
  c.width = Math.round(w * FIGURE_SS);
  c.height = Math.round(h * FIGURE_SS);
  const x = c.getContext("2d")!;
  x.scale(FIGURE_SS, FIGURE_SS);
  x.lineJoin = "round";
  x.lineCap = "round";
  return [c, x];
}

function rr(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Fill the current path and ink it in one go — the house style, everywhere. */
function ink(x: CanvasRenderingContext2D, fill: string, line: string, width = 1.5) {
  x.fillStyle = fill;
  x.fill();
  x.strokeStyle = line;
  x.lineWidth = width;
  x.stroke();
}

/** Soft shading blob, clipped by whatever path is already in place. */
function shadeBlob(
  x: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  colour: string,
  alpha: number,
) {
  x.save();
  x.globalAlpha = alpha;
  x.fillStyle = colour;
  x.beginPath();
  x.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
  x.fill();
  x.restore();
}

// --- torso ------------------------------------------------------------------

function drawTorso(t: CharacterTraits, gear: Set<string>): HTMLCanvasElement {
  const [c, x] = cv(30, 38);
  const b = buildOf(t);
  const fur = litFur(t.furColor);
  const line = inkOf(t.furColor);
  const lit = shade(fur, 22);
  const dark = shade(fur, -26);

  const cx = 15;
  const cy = 15;
  const hw = b.torsoW / 2;
  const hh = b.torsoH / 2;

  // A rat hunches. The spine rises from the rump at the back (-x) to a high
  // shoulder at the front (+x), then drops away down the chest — which is what
  // separates this silhouette from the beach-ball a symmetric body gives you.
  x.beginPath();
  x.moveTo(cx - hw, cy + hh * 0.15); // rump, low and round
  x.bezierCurveTo(cx - hw * 1.05, cy - hh * 0.5, cx - hw * 0.35, cy - hh * 0.98, cx + hw * 0.25, cy - hh);
  x.bezierCurveTo(cx + hw * 0.75, cy - hh, cx + hw, cy - hh * 0.7, cx + hw, cy - hh * 0.25); // shoulder
  x.bezierCurveTo(
    cx + hw + b.bellyBulge * 0.6,
    cy + hh * 0.35,
    cx + hw * 0.7,
    cy + hh * 0.95,
    cx + hw * 0.1,
    cy + hh,
  );
  x.bezierCurveTo(cx - hw * 0.5, cy + hh * 1.02, cx - hw, cy + hh * 0.7, cx - hw, cy + hh * 0.15);
  x.closePath();
  ink(x, fur, line, 1.5);
  rim(x, shade(fur, 62), 0.5, 1.2);

  x.save();
  x.clip();
  shadeBlob(x, cx - hw * 0.15, cy - hh * 0.72, hw * 0.9, hh * 0.4, lit, 0.42); // light along the spine
  shadeBlob(x, cx + hw * 0.3, cy + hh * 0.85, hw * 0.95, hh * 0.45, dark, 0.42); // shadow under the gut

  // Cream chest, carried over from the portrait art so the two read as one rat.
  x.beginPath();
  x.ellipse(cx + hw * 0.5, cy + hh * 0.25, hw * 0.46, hh * 0.6, -0.22, 0, Math.PI * 2);
  x.fillStyle = CREAM;
  x.globalAlpha = 0.9;
  x.fill();
  x.globalAlpha = 1;
  x.restore();

  // --- worn kit -------------------------------------------------------------
  // The worn colour comes from the same helper the portrait uses, so the default
  // Combat Vest is the pale plate carrier in the fight exactly as it is in the
  // creator. Reading t.outfit raw is what made it cream on the menu and olive in
  // the match, and a player cannot recognise a rat that changes clothes.
  const vest = COATS[t.outfit] ? coatOf(t.outfit).color : vestFaces(t.outfit).face;
  const vestD = shade(vest, -44);
  const vestL = shade(vest, 26);

  if (gear.has("g_plate")) {
    // Plate carrier: a hard slab across the chest with webbing and a pouch.
    x.beginPath();
    rr(x, cx - hw * 0.1, cy - hh * 0.7, hw * 0.95 + b.bellyBulge * 0.35, hh * 1.45, 2.2);
    ink(x, shade(vest, -18), line, 1.3);
    x.fillStyle = vestD;
    for (let i = 0; i < 3; i++) {
      x.fillRect(cx - hw * 0.05, cy - hh * 0.45 + i * hh * 0.4, hw * 0.85 + b.bellyBulge * 0.35, 1);
    }
    x.beginPath();
    rr(x, cx + hw * 0.42, cy + hh * 0.2, 4.4, 5, 1);
    ink(x, shade(vest, -32), line, 0.9);
  } else if (COATS[t.outfit]) {
    x.save();
    x.translate(cx + hw * .12, cy - hh * .9);
    x.scale(hw * 1.05, hh);
    drawCoat(x, t.outfit, true);
    x.restore();
  } else {
    // Combat vest: an open jacket following the chest line.
    x.beginPath();
    x.moveTo(cx - hw * 0.05, cy - hh * 0.82);
    x.lineTo(cx + hw * 0.85 + b.bellyBulge * 0.35, cy - hh * 0.35);
    x.lineTo(cx + hw * 0.7 + b.bellyBulge * 0.35, cy + hh * 0.8);
    x.lineTo(cx + hw * 0.02, cy + hh * 0.85);
    x.closePath();
    ink(x, vest, vestD, 1.2);
    // The front carrier's pouches remain visible in profile; a blank open
    // jacket here would change the identity of the default outfit in combat.
    for (let row = 0; row < 3; row++) {
      x.beginPath();
      rr(x, cx + hw * .18, cy - hh * .36 + row * hh * .38, hw * .48, hh * .3, .5);
      ink(x, vest, vestD, .65);
    }
    x.strokeStyle = vestL;
    x.lineWidth = 0.8;
    x.beginPath();
    x.moveTo(cx + hw * 0.3, cy - hh * 0.42);
    x.lineTo(cx + hw * 0.18, cy + hh * 0.8);
    x.stroke();
  }

  // Shoulder strap running back over the spine.
  x.strokeStyle = "#241811";
  x.lineWidth = 2.2;
  x.beginPath();
  x.moveTo(cx - hw * 0.35, cy - hh * 0.92);
  x.lineTo(cx - hw * 0.02, cy + hh * 0.9);
  x.stroke();

  // Small gold tab on the chest — a badge, not a billboard.
  x.beginPath();
  x.moveTo(cx + hw * 0.5, cy - hh * 0.12);
  x.lineTo(cx + hw * 0.66, cy);
  x.lineTo(cx + hw * 0.5, cy + hh * 0.14);
  x.lineTo(cx + hw * 0.34, cy);
  x.closePath();
  ink(x, "#f0cd6e", "#7a5c1c", 0.6);

  return c;
}


// --- head -------------------------------------------------------------------

function drawHead(t: CharacterTraits, gear: Set<string>): HTMLCanvasElement {
  const [c, x] = cv(34, 30);
  const b = buildOf(t);
  const fur = litFur(t.furColor);
  const line = inkOf(t.furColor);
  const lit = shade(fur, 24);
  const dark = shade(fur, -24);
  // A bigger cranium and a shorter muzzle. The head used to be a small skull
  // pulled into a snout twenty units long — three times the skull's own radius —
  // and at arena size that is not a rat's profile, it is a beak. The portrait's
  // head is a wide round box that narrows to a muzzle; these numbers aim at the
  // same read from the side.
  const R = b.headR * 0.9;

  const sx = 12; // skull centre
  const sy = 15;
  const tipX = 27.6; // the point of the nose
  const tipY = sy + 2.6;

  // Ears, at the portrait's proportions rather than the modest ones this used
  // to carry. The old note here argued that a big round ear turns a rat into a
  // teddy bear. True in isolation — but the rat the player designed IS that
  // teddy bear, with ears wider than its own skull, and at thirty pixels the
  // ear is the only silhouette break that says "rodent" at all. Without it the
  // head is a smooth wedge, and a smooth wedge on a narrow body is an insect.
  const earX = sx - R * 0.5;
  const earY = sy - R * 0.84;
  const earRX = R * 0.6;
  const earRY = R * 0.7;

  // Far ear first, pushed back and down and in shadow, so the head has two of
  // them and does not read as a single fin.
  x.beginPath();
  x.ellipse(earX - R * 0.44, earY + R * 0.18, earRX * 0.88, earRY * 0.88, -0.5, 0, Math.PI * 2);
  ink(x, shade(fur, -26), line, 1.1);

  // Skull and snout in one silhouette: a rounded cranium drawn out into a long
  // wedge. The taper is the whole read — rats are nose-first animals.
  x.beginPath();
  x.moveTo(sx - R, sy - R * 0.1);
  x.bezierCurveTo(sx - R * 0.95, sy - R * 1.15, sx + R * 0.3, sy - R * 1.3, sx + R * 0.85, sy - R * 0.75);
  x.bezierCurveTo(sx + R * 1.6, sy - R * 0.5, tipX - 6, tipY - 3.4, tipX, tipY - 0.9);
  x.bezierCurveTo(tipX + 0.7, tipY + 0.6, tipX - 4, tipY + 2.4, sx + R * 1.35, sy + R * 0.85);
  x.bezierCurveTo(sx + R * 0.5, sy + R * 1.25, sx - R * 0.6, sy + R * 1.15, sx - R, sy - R * 0.1);
  x.closePath();
  ink(x, fur, line, 1.5);
  rim(x, shade(fur, 62), 0.55, 1.1);

  x.save();
  x.clip();
  shadeBlob(x, sx - R * 0.1, sy - R * 0.72, R * 0.9, R * 0.5, lit, 0.5); // forehead light
  shadeBlob(x, sx + R * 0.9, sy + R * 1.0, R * 1.6, R * 0.5, dark, 0.36); // under the jaw
  shadeBlob(x, tipX - 5.2, tipY + 1.5, 3.6, 1.35, CREAM, 0.55); // pale under-muzzle
  x.restore();

  // Near ear, laid over the skull contour so it stands proud of the head. Drawn
  // after the skull for exactly that reason — behind it, the silhouette break
  // this is here to provide would be swallowed by the cranium.
  x.beginPath();
  x.ellipse(earX, earY, earRX, earRY, -0.42, 0, Math.PI * 2);
  ink(x, fur, line, 1.35);
  x.beginPath();
  x.ellipse(earX + R * 0.05, earY + R * 0.06, earRX * 0.58, earRY * 0.6, -0.42, 0, Math.PI * 2);
  ink(x, shade(SKIN, 6), shade(SKIN, -40), 0.7);

  // Nose at the very tip.
  x.beginPath();
  x.ellipse(tipX - 0.9, tipY - 0.2, 1.7, 1.4, 0.35, 0, Math.PI * 2);
  ink(x, shade(SKIN, 10), shade(SKIN, -45), 0.7);

  // Mouth: a short line back from under the nose, with a hint of an underbite.
  x.strokeStyle = line;
  x.lineWidth = 0.8;
  x.beginPath();
  x.moveTo(tipX - 2.4, tipY + 1.4);
  x.quadraticCurveTo(tipX - 5.5, tipY + 2.6, tipX - 8.5, tipY + 1.9);
  x.stroke();

  // Whiskers: several fine, fanned, semi-transparent hairs. One thick straight
  // line out of the nose reads as a drinking straw, which is what this replaces.
  x.strokeStyle = "rgba(236,230,214,0.5)";
  x.lineWidth = 0.45;
  for (const [dy, spread] of [
    [-1.4, -4.6],
    [-0.2, -2.6],
    [1.2, 0.4],
    [2.2, 3.2],
  ] as const) {
    x.beginPath();
    x.moveTo(tipX - 4.5, tipY + dy * 0.5);
    x.quadraticCurveTo(tipX + 1, tipY + dy + spread * 0.25, tipX + 2.4, tipY + spread);
    x.stroke();
  }

  drawMoustache(x, t, tipX, tipY);

  // Neck stub, so the head meets the torso without a gap.
  x.beginPath();
  rr(x, 9.5, 23, 9, 7, 2.5);
  x.fillStyle = dark;
  x.fill();

  // Eye: small, set forward on the wedge, and mostly pupil. Cartoon-large eyes
  // read as cute; this rat is meant to look like it wants your money.
  const ex = sx + R * 0.72;
  const ey = sy - R * 0.32;
  const er = 2.05;
  x.beginPath();
  x.ellipse(ex, ey, er, er * 1.05, 0, 0, Math.PI * 2);
  x.fillStyle = "#f2ece0";
  x.fill();
  x.beginPath();
  x.ellipse(ex + 0.42, ey + 0.1, er * 0.82, er * 0.9, 0, 0, Math.PI * 2);
  x.fillStyle = t.eyeColor ?? "#1b1714";
  x.fill();
  x.beginPath();
  x.arc(ex + 0.55, ey + 0.1, er * 0.46, 0, Math.PI * 2);
  x.fillStyle = "rgba(10,9,8,0.95)";
  x.fill();
  x.beginPath();
  x.arc(ex + 1.05, ey - 0.7, er * 0.24, 0, Math.PI * 2);
  x.fillStyle = "rgba(255,255,255,0.92)";
  x.fill();
  x.strokeStyle = line;
  x.lineWidth = 0.7;
  x.beginPath();
  x.ellipse(ex, ey, er, er * 1.05, 0, 0, Math.PI * 2);
  x.stroke();

  // Brow, low and angled, clipping the top of the eye. This is what makes the
  // face angry rather than startled.
  x.strokeStyle = line;
  x.lineWidth = 1.4;
  x.beginPath();
  x.moveTo(ex - 2.8, ey - 3.2);
  x.lineTo(ex + 2.6, ey - 1.4);
  x.stroke();

  drawHair(x, t, sx, sy, R);
  drawHeadgear(x, t, gear, sx, sy, R);
  return c;
}


function drawMoustache(
  x: CanvasRenderingContext2D,
  t: CharacterTraits,
  tipX: number,
  tipY: number,
) {
  const kind = t.moustache ?? "none";
  if (kind === "none") return;
  const col = t.hairColor ?? "#241f1b";
  x.save();
  x.translate(tipX - 5, tipY + 3);
  x.scale(4, 4);
  const drawn = beardShape(x, kind, col, "side");
  x.restore();
  if (drawn) return;
  const dark = shade(col, -35);
  x.fillStyle = col;
  x.strokeStyle = dark;
  x.lineWidth = 0.6;

  if (kind === "pencil") {
    // Follows the lip line instead of sitting on it as a slab. A straight black
    // rectangle laid on a pale muzzle reads as a domino tile stuck to the face,
    // which is exactly how it looked in the fight.
    x.lineCap = "round";
    x.lineWidth = 1.05;
    x.strokeStyle = col;
    x.beginPath();
    x.moveTo(tipX - 2.6, tipY + 1.5);
    x.quadraticCurveTo(tipX - 5, tipY + 2.4, tipX - 7.6, tipY + 1.7);
    x.stroke();
  } else if (kind === "walrus") {
    x.beginPath();
    x.moveTo(tipX - 8.4, tipY + 1.1);
    x.quadraticCurveTo(tipX - 4.6, tipY + 0.4, tipX - 2.2, tipY + 1.4);
    x.quadraticCurveTo(tipX - 3.2, tipY + 4.6, tipX - 5.6, tipY + 3.9);
    x.quadraticCurveTo(tipX - 7.4, tipY + 4.3, tipX - 8.4, tipY + 1.1);
    x.closePath();
    x.fill();
    x.stroke();
  } else if (kind === "handlebar") {
    x.lineWidth = 1.5;
    x.strokeStyle = col;
    x.beginPath();
    x.moveTo(tipX - 8.2, tipY + 1.7);
    x.quadraticCurveTo(tipX - 5, tipY + 0.8, tipX - 2.4, tipY + 1.6);
    x.stroke();
    x.lineWidth = 1.2;
    x.beginPath();
    x.moveTo(tipX - 8, tipY + 1.7);
    x.quadraticCurveTo(tipX - 9.4, tipY + 0.5, tipX - 8, tipY - 0.5);
    x.moveTo(tipX - 2.4, tipY + 1.6);
    x.quadraticCurveTo(tipX - 0.8, tipY + 0.4, tipX - 2.2, tipY - 0.8);
    x.stroke();
  }
}

function drawHair(x: CanvasRenderingContext2D, t: CharacterTraits, sx: number, sy: number, R: number) {
  x.save();
  x.translate(sx, sy - R * .95);
  x.scale(R * .85, R * .85);
  hairShape(x, t.hairstyle, t.hairColor, "side");
  x.restore();
}

/** Helmet and eyewear — the bought kit and the chosen kit, in that order. */
function drawHeadgear(
  x: CanvasRenderingContext2D,
  t: CharacterTraits,
  gear: Set<string>,
  sx: number,
  sy: number,
  R: number,
) {
  if (gear.has("g_helmet")) {
    x.beginPath();
    x.ellipse(sx + 0.6, sy - R * 0.5, R * 1.06, R * 0.92, -0.08, Math.PI, Math.PI * 2);
    x.closePath();
    ink(x, "#3f4a3a", "#1b1f18", 1.4);
    x.fillStyle = "#59654f";
    x.fillRect(sx - R * 0.9, sy - R * 0.62, R * 1.9, 1.2);
    // chin strap
    x.strokeStyle = "#1b1f18";
    x.lineWidth = 1;
    x.beginPath();
    x.moveTo(sx - R * 0.85, sy - R * 0.35);
    x.lineTo(sx - R * 0.5, sy + R * 0.5);
    x.stroke();
  }

  const kind = t.glasses ?? "none";
  if (kind !== "none") {
    x.strokeStyle = kind === "round" ? "#bd975b" : "#302c29";
    x.lineWidth = kind === "round" ? .6 : 1.5;
    x.beginPath();
    x.moveTo(sx - R * .9, sy - 4);
    x.lineTo(sx + .3, sy - 2.2);
    x.stroke();
    x.save();
    x.translate(sx + 4.8, sy - 2.2);
    x.scale(5, 5);
    lensShape(x, kind);
    x.restore();
  }
}

// --- limbs ------------------------------------------------------------------

function drawLeg(t: CharacterTraits, gear: Set<string>): HTMLCanvasElement {
  const [c, x] = cv(14, 24);
  const b = buildOf(t);
  const garment = pantsOf(t.trousers);
  const pants = garment.color;
  const pantsD = shade(pants, -42);
  const pantsL = shade(pants, 20);
  const w = b.legW;
  const cx = 7;

  // Thigh.
  x.beginPath();
  rr(x, cx - w / 2, 1, w, 13, w * 0.42);
  ink(x, pants, pantsD, 1.4);
  x.fillStyle = pantsL;
  x.globalAlpha = 0.4;
  x.fillRect(cx - w / 2 + 1, 2.5, w * 0.3, 9);
  x.globalAlpha = 1;

  // Shin, tapering to an ankle. A shin as wide as the thigh leaves nothing for
  // the foot to attach to, and the leg then reads as one swollen pink tube.
  x.beginPath();
  rr(x, cx - w * 0.29, 11, w * 0.58, 9, w * 0.24);
  const fullLength = garment.style !== "shorts" && garment.style !== "legacy";
  ink(x, fullLength ? pants : t.furColor, fullLength ? pantsD : inkOf(t.furColor), 1.1);
  x.save();
  x.translate(cx, 1);
  x.scale(w, fullLength ? 11 : 7);
  trouserDetail(x, garment.style);
  x.restore();

  // Foot.
  const boots = gear.has("b_combat") || gear.has("b_runner") || Boolean(SHOES[t.footwear]);
  if (boots) {
    const bootCol = gear.has("b_runner") ? "#2f3a44" : gear.has("b_combat") ? SHOES.boots : SHOES[t.footwear];
    const shaft = t.footwear === "work" ? 16 : t.footwear === "high" ? 11 : t.footwear === "wraps" ? 15 : 12.5;
    // shaft up the shin
    x.beginPath();
    rr(x, cx - w * 0.4, shaft, w * 0.8, 20.5 - shaft, 1.4);
    ink(x, bootCol, "#131316", 1.2);
    // foot
    x.beginPath();
    rr(x, cx - w * 0.5, 17.8, w * 1.15, 5.2, 1.6);
    ink(x, bootCol, "#131316", 1.2);
    x.fillStyle = shade(bootCol, 34);
    x.fillRect(cx - w * 0.34, shaft + 1, w * 0.68, 0.9); // cuff highlight
    x.fillStyle = t.footwear === "high" ? "#d3c9b2" : shade(bootCol, -25);
    x.fillRect(cx - w * 0.5, 21.8, w * 1.15, 1.3); // sole
    x.strokeStyle = shade(bootCol, 38);
    x.lineWidth = 0.5;
    for (let i = 0; i < 3; i++) {
      x.beginPath();
      x.moveTo(cx - w * 0.36, shaft + 2 + i * ((20 - shaft) / 3));
      x.lineTo(cx + w * 0.36, shaft + 2 + i * ((20 - shaft) / 3));
      x.stroke(); // laces
    }
  } else if (t.footwear === "sandals") {
    x.beginPath();
    rr(x, cx - w * 0.46, 19.4, w * 1.05, 3, 1.2);
    ink(x, "#6b5f43", "#332c1f", 1);
  } else {
    // A bare foot points the way the rat faces: longer than it is deep, set
    // forward of the ankle, with a heel behind it. A symmetrical blob centred
    // under the shin is what made the legs read as swollen knobs rather than
    // feet, and at arena scale that lump is most of what you can see of a rat.
    x.beginPath();
    x.ellipse(cx + w * 0.3, 20.7, w * 0.8, 2.4, 0, 0, Math.PI * 2);
    ink(x, SKIN, shade(SKIN, -38), 1.1);
    // Heel: a small counter-mass behind the ankle so the foot has a direction.
    x.beginPath();
    x.ellipse(cx - w * 0.24, 20.5, w * 0.26, 1.9, 0, 0, Math.PI * 2);
    ink(x, SKIN, shade(SKIN, -38), 0.9);
    // Toe break, giving the front of the foot an edge to catch the light.
    x.strokeStyle = shade(SKIN, -34);
    x.lineWidth = 0.45;
    x.beginPath();
    x.moveTo(cx + w * 0.66, 19.5);
    x.lineTo(cx + w * 0.66, 21.7);
    x.stroke();
  }
  return c;
}

function drawTail(t: CharacterTraits): HTMLCanvasElement {
  const [c, x] = cv(34, 18);
  const b = buildOf(t);
  const root = 2.6 + b.limb * 0.2; // thickness where it leaves the body

  // Sampled along a curve and given a width that falls to nothing, so the tail
  // actually tapers to a point instead of being a uniform pink sausage.
  const at = (p: number) => {
    const mx = 18;
    const my = 15.5;
    const x0 = 2.5;
    const y0 = 10;
    const x1 = 31.5;
    const y1 = 2.5;
    const u = 1 - p;
    return {
      x: u * u * x0 + 2 * u * p * mx + p * p * x1,
      y: u * u * y0 + 2 * u * p * my + p * p * y1,
    };
  };
  const width = (p: number) => root * Math.pow(1 - p, 0.85) * 0.5 + 0.25;

  const N = 26;
  const top: { x: number; y: number }[] = [];
  const bot: { x: number; y: number }[] = [];
  for (let i = 0; i <= N; i++) {
    const p = i / N;
    const a = at(p);
    const nxt = at(Math.min(1, p + 0.02));
    const ang = Math.atan2(nxt.y - a.y, nxt.x - a.x) + Math.PI / 2;
    const w = width(p);
    top.push({ x: a.x + Math.cos(ang) * w, y: a.y + Math.sin(ang) * w });
    bot.push({ x: a.x - Math.cos(ang) * w, y: a.y - Math.sin(ang) * w });
  }
  x.beginPath();
  x.moveTo(top[0].x, top[0].y);
  for (const p of top) x.lineTo(p.x, p.y);
  for (let i = bot.length - 1; i >= 0; i--) x.lineTo(bot[i].x, bot[i].y);
  x.closePath();
  ink(x, SKIN, shade(SKIN, -48), 0.9);

  // Segment rings, fading out as the tail thins.
  x.strokeStyle = shade(SKIN, -34);
  for (let i = 3; i < N - 2; i += 3) {
    const p = i / N;
    x.globalAlpha = 0.5 * (1 - p);
    x.lineWidth = 0.5;
    x.beginPath();
    x.moveTo(top[i].x, top[i].y);
    x.lineTo(bot[i].x, bot[i].y);
    x.stroke();
  }
  x.globalAlpha = 1;
  return c;
}


// --- weapons ----------------------------------------------------------------


function drawArm(t: CharacterTraits, weapon: number, gear: Set<string>): HTMLCanvasElement {
  const [c, x] = cv(56, 22);
  const b = buildOf(t);
  void weapon; // the arm is the same whatever it is holding
  const fur = coatOf(t.outfit).sleeves ? coatOf(t.outfit).color : litFur(t.furColor);
  const line = inkOf(t.furColor);
  const vest = COATS[t.outfit] ? coatOf(t.outfit).color : vestFaces(t.outfit).face;
  const sy = 11;
  const thick = 3.4 + b.limb * 0.55;

  // Sleeve at the shoulder.
  x.beginPath();
  rr(x, 1.5, sy - thick * 0.9, 9, thick * 1.8, thick * 0.6);
  ink(x, gear.has("g_plate") ? shade(vest, -14) : vest, shade(vest, -44), 1.3);

  // Arm: ink stroke under a fur stroke gives a clean outlined limb.
  const limb = (lw: number, colour: string) => {
    x.strokeStyle = colour;
    x.lineWidth = lw;
    x.beginPath();
    x.moveTo(9, sy);
    x.lineTo(25, sy);
    x.stroke();
  };
  limb(thick + 1.6, line);
  limb(thick, fur);
  x.strokeStyle = shade(fur, 56);
  x.lineWidth = thick * 0.34;
  x.beginPath();
  x.moveTo(10, sy - thick * 0.28);
  x.lineTo(23, sy - thick * 0.28);
  x.stroke();

  // Paw wrapped around the grip.
  x.beginPath();
  x.arc(25.4, sy, thick * 0.72, 0, Math.PI * 2);
  ink(x, SKIN, shade(SKIN, -40), 1.1);

  // No gun. It used to be drawn here, procedurally, into a canvas baked once per
  // rat PER WEAPON — forty rats times six guns, before anyone had fired a shot.
  // The weapon is a sprite hung on the paw now, so this is one arm per rat and
  // the artwork is the artwork rather than an approximation of it.
  return c;
}

// --- entry point ------------------------------------------------------------

/**
 * Build every part for one fighter.
 *
 * `gear` is the set of store item ids the fighter has equipped, so a plate
 * carrier, helmet or bought boots show up on the rat that is actually wearing
 * them — the shop is visible in the fight, not just on the receipt.
 */
export function buildFigureCanvases(
  traits: CharacterTraits,
  /** Retired: one arm serves every weapon now, because the weapon is its own
   *  sprite. Kept on the signature so the arena and the character creator still
   *  call this the same way. */
  _weaponCount: number,
  gear: string[] = [],
): FigureCanvases {
  if (bakedReady()) {
    const gear = gearKeys(traits);
    const colours = ratColours(traits);
    return {
      rig: figureRig(),
      torso: bakedPart("torso", colours, gear),
      head: bakedPart("head", colours, gear),
      leg: bakedPart("leg", colours, gear),
      tail: bakedPart("tail", colours, gear),
      arms: [bakedPart("arm", colours, gear)],
    };
  }
  const g = new Set(gear);
  return {
    rig: DRAWN_RIG,
    torso: drawTorso(traits, g),
    head: drawHead(traits, g),
    leg: drawLeg(traits, g),
    tail: drawTail(traits),
    // One arm, not one per weapon. weaponCount is kept on the signature so the
    // creator's portrait and the arena still call this identically.
    arms: [drawArm(traits, 0, g)],
  };
}

// --- shared rig -------------------------------------------------------------
//
// How the parts above assemble into a rat. This lives here, exported, because
// two places need to draw the same character: the arena (as Phaser images in a
// container) and the character creator's portrait (as a plain 2D canvas).
//
// Before this, the creator drew a separate flat illustration that had no
// hair, no moustache, no glasses and no gear — so the rat a player designed was
// not the rat that spawned. Keeping the offsets in one exported table is what
// stops the two drifting apart again: change the rig and both move together.

export type RigPartName = "tail" | "backLeg" | "torso" | "frontLeg" | "head" | "arm";

/** Offsets and origins in logical units — unchanged by FIGURE_SS. */
export interface RigPart {
  part: RigPartName;
  x: number;
  y: number;
  ox: number; // origin, 0..1 across the part canvas
  oy: number;
}

/** Array order is z-order: first entry is furthest back. */
const DRAWN_RIG: RigPart[] = [
  { part: "tail", x: -11, y: 3, ox: 0.088, oy: 0.556 },
  { part: "backLeg", x: -3, y: 5, ox: 0.5, oy: 0.083 },
  { part: "torso", x: 0, y: -3, ox: 0.5, oy: 14 / 38 },
  { part: "frontLeg", x: 4, y: 5, ox: 0.5, oy: 0.083 },
  { part: "head", x: 2, y: -13, ox: 0.44, oy: 0.9 },
  { part: "arm", x: 3, y: -11, ox: 0.125, oy: 0.5 },
];

const HEAD_LIFT = 4;
const DRAWN_LEG_HEIGHT = 24;
let loadedFigureRig: RigPart[] | undefined;

/** Translate the hip-root bake to the old figure's ground-contact baseline. */
export function figureRig(): RigPart[] {
  const rig = bakedRig();
  if (!rig) return DRAWN_RIG;
  if (loadedFigureRig) return loadedFigureRig;
  const oldLeg = DRAWN_RIG.find(r => r.part === "frontLeg")!;
  const footBottom = oldLeg.y + (1 - oldLeg.oy) * DRAWN_LEG_HEIGHT;
  const leg = rig.parts.leg;
  const rootY = footBottom - (leg.y + (1 - leg.oy) * leg.h / rig.pxPerLogical);
  loadedFigureRig = DRAWN_RIG.map(old => {
    const name = old.part === "frontLeg" || old.part === "backLeg" ? "leg" : old.part;
    const p = rig.parts[name];
    return {
      part: old.part,
      // Preserve the old seven-unit separation between the two leg pivots.
      // the far leg sits just behind the near one (the drawn rig says how far)
      x: p.x + (old.part === "backLeg" ? rig.backLegDx ?? DRAWN_RIG[1].x - oldLeg.x : 0),
      y: p.y + rootY - (old.part === "head" ? HEAD_LIFT : 0),
      ox: p.ox, oy: p.oy,
    };
  });
  return loadedFigureRig;
}

function partCanvas(c: FigureCanvases, part: RigPartName, weapon: number): HTMLCanvasElement {
  switch (part) {
    case "torso":
      return c.torso;
    case "head":
      return c.head;
    case "tail":
      return c.tail;
    case "arm":
      return c.arms[weapon] ?? c.arms[0];
    default:
      return c.leg; // both legs are the same art, placed twice
  }
}

/** Pose knobs, all optional — everything defaults to a neutral standing rat. */
export interface FigurePose {
  weapon?: number;
  armAngle?: number; // radians; 0 points the gun straight ahead
  tailAngle?: number;
  headAngle?: number;
  breathe?: number; // -1..1, drives chest scale and head lift
}

/**
 * Draw the assembled rat into a 2D context, in logical units around the origin.
 * The caller sets up its own translate/scale first.
 */
export function drawFigure(ctx: CanvasRenderingContext2D, c: FigureCanvases, pose: FigurePose = {}) {
  const { weapon = 0, armAngle = 0, tailAngle = 0, headAngle = 0, breathe = 0 } = pose;
  const s = 1 / FIGURE_SS;

  for (const r of c.rig ?? figureRig()) {
    const src = partCanvas(c, r.part, weapon);
    if (!src || src.width === 0) continue;
    const w = src.width * s;
    const h = src.height * s;

    ctx.save();
    // The arena lifts the head and swells the chest on the same idle breath;
    // mirroring it here is what keeps a portrait from reading as a sticker.
    ctx.translate(r.x, r.part === "head" ? r.y + breathe * 0.6 : r.y);
    if (r.part === "arm") ctx.rotate(armAngle);
    else if (r.part === "tail") ctx.rotate(tailAngle);
    else if (r.part === "head") ctx.rotate(headAngle);
    else if (r.part === "torso") ctx.scale(1, 1 + breathe * 0.02);
    if (r.part === "backLeg") ctx.filter = "brightness(80%)";
    ctx.drawImage(src, -r.ox * w, -r.oy * h, w, h);
    ctx.restore();
  }
}

/**
 * Union of the rig's parts in logical units, so a caller can frame the figure
 * without hard-coding numbers that would rot the moment the art changes.
 * Rotation is ignored; pad the result if you pose the arm steeply.
 */
export function figureBounds(c: FigureCanvases, weapon = 0) {
  const s = 1 / FIGURE_SS;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const r of c.rig ?? figureRig()) {
    const src = partCanvas(c, r.part, weapon);
    if (!src || src.width === 0) continue;
    const w = src.width * s;
    const h = src.height * s;
    const x0 = r.x - r.ox * w;
    const y0 = r.y - r.oy * h;
    minX = Math.min(minX, x0);
    minY = Math.min(minY, y0);
    maxX = Math.max(maxX, x0 + w);
    maxY = Math.max(maxY, y0 + h);
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}
