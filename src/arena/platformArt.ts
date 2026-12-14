// Platform art — what a ledge is MADE OF, not just where it is.
//
// Every platform used to be the same flat coloured rectangle, which is why
// nothing in the arena read as a distinct object: a pipe, a girder and a brick
// shelf were the same shape in the same tint. Here each material is drawn as
// the thing it actually is — a pipe is a cylinder with flanges and rust
// streaks, a girder is an I-beam with lightening holes and rivets, brick has
// courses and mortar.
//
// Everything is painted into ONE shared Graphics object. That matters twice
// over: it reads better, and it collapses ~210 GameObjects into a single draw
// list, which is a straight win for the frame budget.

import Phaser from "phaser";
import { mix, type ArenaPalette } from "./backdrop";
import type { PlatformDef, PlatformMaterial, RampDef } from "./arenas";

type G = Phaser.GameObjects.Graphics;

/**
 * Lift a palette colour toward light.
 *
 * Platforms are deliberately painted BRIGHTER than the backdrop they sit
 * against. The backdrop's job is to recede; a ledge's job is to be read
 * instantly while someone is shooting at you. Tinting both from the same dark
 * palette value is what made the old arena murky — everything agreed in tone,
 * so nothing had an edge.
 */
const lift = (c: number, amount: number) => mix(c, 0xffffff, amount);

/**
 * Deterministic per-platform noise. Seeded from the platform's own position so
 * a given ledge is weathered identically on every load — grime that shuffles
 * between sessions reads as a bug, not as texture.
 */
function rngAt(x: number, y: number) {
  let s = (Math.imul(x | 0, 0x9e3779b1) ^ Math.imul(y | 0, 0x85ebca6b)) >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Contact shadow cast onto whatever is behind, so ledges sit in the room. */
function shadow(g: G, x: number, y: number, w: number, h: number) {
  g.fillStyle(0x000000, 0.42);
  g.fillRect(x - w / 2 + 4, y - h / 2 + 6, w, h);
}

/** Moss creeping over a top edge. Wet rooms grow on every up-facing surface. */
function mossCrust(g: G, x: number, y: number, w: number, pal: ArenaPalette, r: () => number, density = 1) {
  const top = y;
  g.fillStyle(pal.moss, 0.5);
  for (let dx = x - w / 2; dx < x + w / 2; dx += 7) {
    if (r() > 0.45 * density) continue;
    const bw = 5 + r() * 9;
    const bh = 2 + r() * 4;
    g.fillEllipse(dx + bw / 2, top + 1, bw, bh);
  }
  // A few strands hanging further down where it has taken hold.
  g.fillStyle(pal.moss, 0.34);
  for (let dx = x - w / 2 + 6; dx < x + w / 2 - 4; dx += 26) {
    if (r() > 0.5 * density) continue;
    g.fillRect(dx, top, 2 + r() * 2, 3 + r() * 7);
  }
}

/** Rust bleeding downward from a fixing or a seam. */
function rustStreaks(g: G, x: number, y: number, w: number, h: number, pal: ArenaPalette, r: () => number) {
  g.fillStyle(pal.rust, 0.3);
  for (let dx = x - w / 2 + 8; dx < x + w / 2 - 6; dx += 18 + r() * 40) {
    const sw = 1.5 + r() * 3;
    const sh = h * (0.3 + r() * 0.55);
    g.fillRect(dx, y - h / 2 + h * 0.35, sw, sh);
  }
}

/** Slime hanging off the underside of anything wide enough to drip. */
function drips(g: G, x: number, y: number, w: number, h: number, pal: ArenaPalette, r: () => number) {
  if (w < 110) return;
  g.fillStyle(pal.moss, 0.42);
  for (let dx = x - w / 2 + 16; dx < x + w / 2 - 12; dx += 32 + r() * 40) {
    g.fillRect(dx, y + h / 2 - 1, 3, 5 + r() * 18);
  }
}

// --- materials ---------------------------------------------------------------

/**
 * A cast-iron pipe run. Cylindrical shading (lit band above centre, shadow
 * below), bolted flange collars at intervals, rust down the lower belly and
 * moss along the crown.
 */
function paintPipe(g: G, d: PlatformDef, pal: ArenaPalette, r: () => number) {
  const { x, y, w, h } = d;
  const top = y - h / 2;
  const base = lift(mix(pal.metal, pal.moss, 0.35), 0.17);
  const lit = lift(base, 0.46);
  const dark = mix(base, 0x000000, 0.6);
  const rad = Math.min(h / 2, 12);

  shadow(g, x, y, w, h);

  g.fillStyle(base, 1);
  g.fillRoundedRect(x - w / 2, top, w, h, rad);

  // Cylinder banding: a bright specular line a third of the way down, a broad
  // shadow along the belly. This is what makes it read round instead of flat.
  g.fillStyle(lit, 0.55);
  g.fillRect(x - w / 2 + 2, top + h * 0.18, w - 4, Math.max(2, h * 0.14));
  g.fillStyle(dark, 0.6);
  g.fillRect(x - w / 2 + 2, top + h * 0.66, w - 4, Math.max(2, h * 0.28));
  g.fillStyle(0x000000, 0.35);
  g.fillRect(x - w / 2 + 2, y + h / 2 - 2, w - 4, 2);

  rustStreaks(g, x, y, w, h, pal, r);

  // Flange collars every ~150px, plus one at each end where it meets the wall.
  const step = 150;
  const flangeW = 9;
  for (let fx = x - w / 2; fx <= x + w / 2 + 1; fx += step) {
    const cx = Math.min(fx, x + w / 2 - flangeW / 2);
    g.fillStyle(mix(base, 0x000000, 0.25), 1);
    g.fillRoundedRect(cx - flangeW / 2, top - 3, flangeW, h + 6, 3);
    g.fillStyle(lit, 0.4);
    g.fillRect(cx - flangeW / 2, top - 2, 2, h + 4);
    // bolts
    g.fillStyle(0x120e0a, 0.85);
    g.fillCircle(cx, top + 4, 1.6);
    g.fillCircle(cx, y + h / 2 - 4, 1.6);
  }

  mossCrust(g, x, top, w, pal, r);
  drips(g, x, y, w, h, pal, r);
}

/**
 * A riveted steel I-beam: top and bottom flange plates with a recessed web
 * between them, punched with lightening holes.
 */
function paintGirder(g: G, d: PlatformDef, pal: ArenaPalette, r: () => number) {
  const { x, y, w, h } = d;
  const top = y - h / 2;
  const base = lift(pal.metal, 0.2);
  const lit = lift(base, 0.42);
  const dark = mix(base, 0x000000, 0.55);
  const web = mix(base, 0x000000, 0.42);
  const flange = Math.max(4, Math.min(7, h * 0.28));

  shadow(g, x, y, w, h);

  g.fillStyle(web, 1);
  g.fillRect(x - w / 2, top, w, h);

  // Web is set back from the flanges, and catches almost no light.
  g.fillStyle(mix(web, 0x000000, 0.35), 1);
  g.fillRect(x - w / 2 + 2, top + flange, w - 4, h - flange * 2);

  // Lightening holes punched down the web — only if the beam is deep enough.
  if (h - flange * 2 > 10) {
    const rad = (h - flange * 2) * 0.3;
    g.fillStyle(0x0a0906, 0.75);
    for (let hx = x - w / 2 + 26; hx < x + w / 2 - 20; hx += 46) {
      g.fillCircle(hx, y, rad);
    }
  }

  // Flange plates.
  g.fillStyle(base, 1);
  g.fillRect(x - w / 2, top, w, flange);
  g.fillRect(x - w / 2, y + h / 2 - flange, w, flange);
  g.fillStyle(lit, 0.75);
  g.fillRect(x - w / 2, top, w, 1.6);
  g.fillStyle(dark, 0.8);
  g.fillRect(x - w / 2, y + h / 2 - 1.6, w, 1.6);

  // Rivet rows along both flanges.
  g.fillStyle(mix(base, 0x000000, 0.7), 0.9);
  for (let rx = x - w / 2 + 9; rx < x + w / 2 - 5; rx += 22) {
    g.fillCircle(rx, top + flange / 2, 1.5);
    g.fillCircle(rx, y + h / 2 - flange / 2, 1.5);
  }

  rustStreaks(g, x, y, w, h, pal, r);
  mossCrust(g, x, top, w, pal, r, 0.5);
  drips(g, x, y, w, h, pal, r);
}

/**
 * Brick masonry — staggered courses with mortar joints, a chipped lip and a
 * heavy mossy crown. Used for the structural masses: pillars, the cliff face,
 * the tunnel overhang.
 */
function paintBrick(g: G, d: PlatformDef, pal: ArenaPalette, r: () => number) {
  const { x, y, w, h } = d;
  const left = x - w / 2;
  const top = y - h / 2;
  const base = lift(mix(pal.mid, pal.rust, 0.46), 0.2);
  const course = 13;
  const brickW = 27;

  shadow(g, x, y, w, h);

  g.fillStyle(mix(base, 0x000000, 0.12), 1);
  g.fillRect(left, top, w, h);

  // Individual bricks, each nudged in tone so the wall is not a flat field.
  let row = 0;
  for (let by = top; by < top + h; by += course, row++) {
    const offset = row % 2 === 0 ? 0 : brickW / 2;
    const bh = Math.min(course - 2, top + h - by);
    if (bh <= 1) break;
    for (let bx = left - offset; bx < left + w; bx += brickW) {
      const cx = Math.max(bx, left);
      const bw = Math.min(bx + brickW - 2, left + w) - cx;
      if (bw <= 1) continue;
      const tone = 0.82 + r() * 0.36;
      g.fillStyle(mix(base, tone > 1 ? 0xffffff : 0x000000, Math.abs(tone - 1) * 0.5), 1);
      g.fillRect(cx, by, bw, bh);
    }
  }

  // Mortar shadow at the head of each course, so joints have depth.
  g.fillStyle(pal.brickLine, 0.5);
  for (let by = top; by < top + h; by += course) g.fillRect(left, by, w, 1);

  // Weathering: damp creeping up from the base, lit chipped top edge.
  g.fillStyle(0x000000, 0.3);
  g.fillRect(left, top + h - Math.min(h * 0.3, 26), w, Math.min(h * 0.3, 26));
  g.fillStyle(mix(base, 0xffffff, 0.28), 0.85);
  g.fillRect(left, top, w, 2);
  for (let cx = left; cx < left + w; cx += 6) {
    if (r() > 0.3) continue;
    g.fillStyle(mix(base, 0x000000, 0.5), 1);
    g.fillRect(cx, top, 3 + r() * 4, 2);
  }

  mossCrust(g, x, top, w, pal, r, 1.4);
  drips(g, x, y, w, h, pal, r);
}

/**
 * A bolted steel catwalk: open grating you can see the room through, a raised
 * kick rail, and diagonal struts carrying it back to the wall.
 */
function paintCatwalk(g: G, d: PlatformDef, pal: ArenaPalette, r: () => number) {
  const { x, y, w, h } = d;
  const left = x - w / 2;
  const top = y - h / 2;
  const base = lift(pal.metal, 0.08);
  const lit = lift(pal.metal, 0.5);

  shadow(g, x, y, w, h);

  // Struts first — they hang below the deck, so they draw behind it.
  g.fillStyle(mix(base, 0x000000, 0.4), 0.9);
  for (let sx = left + 20; sx < left + w - 12; sx += 88) {
    g.fillTriangle(sx, y + h / 2, sx + 20, y + h / 2, sx, y + h / 2 + 18);
  }

  g.fillStyle(base, 1);
  g.fillRect(left, top, w, h);

  // Open grating: diagonal mesh, with dark gaps you read straight through.
  g.fillStyle(0x000000, 0.5);
  for (let gx = left + 3; gx < left + w - 2; gx += 9) {
    g.fillRect(gx, top + 2, 3, Math.max(1, h - 4));
  }
  g.lineStyle(1, lit, 0.22);
  g.beginPath();
  for (let gx = left; gx < left + w; gx += 14) {
    g.moveTo(gx, y + h / 2);
    g.lineTo(gx + 10, top);
  }
  g.strokePath();

  // Kick rail along the walking edge.
  g.fillStyle(lit, 0.9);
  g.fillRect(left, top - 2, w, 2.5);
  g.fillStyle(mix(base, 0x000000, 0.6), 1);
  g.fillRect(left, y + h / 2 - 1.5, w, 1.5);

  rustStreaks(g, x, y, w, h, pal, r);
  mossCrust(g, x, top - 2, w, pal, r, 0.35);
}

/**
 * Rough cut stone — the ground and the big cliff masses. Horizontal strata and
 * a broken, uneven top edge rather than a ruled line.
 */
function paintStone(g: G, d: PlatformDef, pal: ArenaPalette, r: () => number) {
  const { x, y, w, h } = d;
  const left = x - w / 2;
  const top = y - h / 2;
  const base = lift(pal.mid, 0.14);

  shadow(g, x, y, w, h);

  g.fillStyle(base, 1);
  g.fillRect(left, top, w, h);

  // Strata: broad bands of slightly different rock, then dark seams between.
  let by = top;
  while (by < top + h) {
    const bh = 12 + r() * 26;
    g.fillStyle(mix(base, r() > 0.5 ? 0xffffff : 0x000000, r() * 0.14), 1);
    g.fillRect(left, by, w, Math.min(bh, top + h - by));
    g.fillStyle(0x000000, 0.28);
    g.fillRect(left, by, w, 1);
    by += bh;
  }

  // Broken top edge — blocks of rock sticking up, catching the light.
  for (let cx = left; cx < left + w; cx += 10 + r() * 16) {
    const cw = 8 + r() * 18;
    const ch = 2 + r() * 5;
    g.fillStyle(mix(base, 0xffffff, 0.22), 1);
    g.fillRect(cx, top - ch + 2, Math.min(cw, left + w - cx), ch);
  }
  g.fillStyle(mix(base, 0xffffff, 0.3), 0.8);
  g.fillRect(left, top, w, 1.5);

  // Deep shadow pooling at the foot of the mass.
  g.fillStyle(0x000000, 0.34);
  g.fillRect(left, top + h - Math.min(h * 0.25, 30), w, Math.min(h * 0.25, 30));

  mossCrust(g, x, top, w, pal, r, 1.2);
  drips(g, x, y, w, h, pal, r);
}

/**
 * The ground: paving, a kerb, and a drain every so often.
 *
 * This exists because the floor was the widest ledge in the room and nothing
 * else. Every arena's ground platform was "stone", the same material as the
 * shelves stacked above it, so the one surface the whole match is fought on had
 * no more identity than a girder — and a player could not tell at a glance
 * whether they were standing on the bottom of the world or on something they
 * could fall off.
 *
 * Three things do the work, all of them in the top few pixels, because that is
 * all of the floor anybody ever sees: a hard bright kerb lip that no other
 * material has, slab joints at a fixed pitch running the whole width (so the
 * ground has a rhythm that a hand-placed ledge never does), and a drain grate
 * every few hundred pixels to give the eye something to measure distance
 * against down a long empty street.
 */
function paintRoad(g: G, d: PlatformDef, pal: ArenaPalette, r: () => number) {
  const { x, y, w, h } = d;
  const top = y - h / 2;
  const l = x - w / 2;
  // Outdoors this is tarmac and indoors it is wet flagstone, but both are the
  // floor, and both want to sit a shade below the ledges above them so that
  // "up" reads as lighter all the way through the map.
  const base = pal.outdoor ? lift(mix(pal.far, 0x2b2a28, 0.55), 0.2) : lift(mix(pal.far, pal.metal, 0.3), 0.12);
  const kerb = lift(base, 0.34);
  const dark = mix(base, 0x000000, 0.55);

  g.fillStyle(base, 1);
  g.fillRect(l, top, w, h);

  // Banded downward, so the slab has depth rather than being a flat colour.
  g.fillStyle(dark, 0.35);
  g.fillRect(l, top + h * 0.45, w, h * 0.55);
  g.fillStyle(0x000000, 0.3);
  g.fillRect(l, top + h * 0.78, w, h * 0.22);

  // The kerb: the cue. A pale band with a hard lip above it and a shadow line
  // below, unbroken for the entire width of the world.
  g.fillStyle(kerb, 0.9);
  g.fillRect(l, top, w, 5);
  g.fillStyle(lift(kerb, 0.5), 0.85);
  g.fillRect(l, top, w, 1.6);
  g.fillStyle(0x000000, 0.5);
  g.fillRect(l, top + 5, w, 1.6);

  // Slab joints at a fixed pitch. Drawn from the platform's own left edge so
  // the rhythm is continuous across the whole floor rather than restarting.
  const pitch = 96;
  for (let jx = l + pitch; jx < l + w; jx += pitch) {
    g.fillStyle(0x000000, 0.34);
    g.fillRect(jx, top, 2, h);
    g.fillStyle(kerb, 0.35);
    g.fillRect(jx + 2, top, 1, 5);
  }

  // Drains. Rare enough to be a landmark, regular enough to pace a street.
  for (let dx = l + 300; dx < l + w; dx += 620) {
    const gw = 46;
    g.fillStyle(0x000000, 0.55);
    g.fillRect(dx, top + 6, gw, 9);
    g.fillStyle(mix(pal.metal, 0x000000, 0.3), 1);
    g.fillRect(dx, top + 6, gw, 2);
    for (let bx = dx + 4; bx < dx + gw - 2; bx += 7) {
      g.fillStyle(lift(pal.metal, 0.1), 0.7);
      g.fillRect(bx, top + 8, 3, 6);
    }
  }

  // Grime pooling along the kerb, seeded like everything else so it does not
  // reshuffle between loads.
  g.fillStyle(0x000000, 0.22);
  for (let sx = l; sx < l + w; sx += 40) {
    if (r() > 0.4) continue;
    g.fillRect(sx, top + 6, 12 + r() * 40, 2 + r() * 3);
  }
}

/**
 * Paint one platform in its own material into the shared graphics layer.
 * Falls back to stone for anything unlabelled.
 */
export function paintPlatform(
  g: G,
  d: PlatformDef,
  pal: ArenaPalette,
  /**
   * Where to seed this platform's noise from.
   *
   * Normally its own position, which is what gives every ledge in the map its
   * own scatter of stained bricks and rivets. It is separable because each
   * platform is baked into its own texture, and inside that texture the
   * platform sits at a local origin — seeding from those local coordinates
   * would make every ledge of the same size and material identical.
   */
  seed: { x: number; y: number } = d,
) {
  const r = rngAt(seed.x, seed.y);
  const mat: PlatformMaterial = d.mat ?? "stone";
  switch (mat) {
    case "pipe":
      paintPipe(g, d, pal, r);
      break;
    case "girder":
      paintGirder(g, d, pal, r);
      break;
    case "brick":
      paintBrick(g, d, pal, r);
      break;
    case "catwalk":
      paintCatwalk(g, d, pal, r);
      break;
    case "road":
      paintRoad(g, d, pal, r);
      break;
    default:
      paintStone(g, d, pal, r);
      break;
  }

  // One rim light along every walkable top edge, in the room's own accent
  // colour. Materials differ, but the line a rat lands on must not: this is the
  // single cue that says "this is a surface", and it is what separates a ledge
  // from the wall behind it at a glance.
  if ((mat === "girder" || mat === "catwalk") && d.w > 90) {
    // Paired brass end marks distinguish usable steel from distant gantries.
    g.fillStyle(pal.accent, .8);
    g.fillRect(d.x - d.w / 2 + 6, d.y - d.h / 2 + 3, 8, 4);
    g.fillRect(d.x + d.w / 2 - 14, d.y - d.h / 2 + 3, 8, 4);
  }
  if (mat !== "road") {
    g.fillStyle(pal.accent, 0.7);
    g.fillRect(d.x - d.w / 2, d.y - d.h / 2 - 1, d.w, 2);
    g.fillStyle(0x000000, 0.5);
    g.fillRect(d.x - d.w / 2, d.y + d.h / 2, d.w, 2);
  }
}

/**
 * A sloped mass, painted as one wedge rather than a flight of steps.
 *
 * The shape is the point: solid below a diagonal, with the lit rim running along
 * that diagonal exactly as it runs along the top of a flat ledge. That rim is
 * the single cue in the whole arena that says "this is standable", and a slope
 * has to wear it or players read it as a wall and never try to run up it.
 *
 * Banded from the diagonal down rather than gradient-filled, because the fill
 * has to be clipped to a triangle and a band is a trapezoid the graphics layer
 * can draw directly — no mask, no second texture, no per-frame cost.
 */
export function paintRamp(
  g: G,
  d: RampDef,
  pal: ArenaPalette,
  seed: { x: number; y: number } = d,
) {
  const r = rngAt(seed.x, seed.y);
  const mat: PlatformMaterial = d.mat ?? "stone";
  const l = d.x - d.w / 2;
  const rt = d.x + d.w / 2;
  const top = d.y - d.h / 2;
  const bot = d.y + d.h / 2;
  const up = d.dir === 1;

  // Surface y at a given x along the slope.
  const surf = (x: number) => {
    const t = (x - l) / d.w;
    return up ? bot - t * d.h : top + t * d.h;
  };

  const base =
    mat === "pipe" || mat === "girder" || mat === "catwalk" ? pal.metal : mat === "brick" ? pal.mid : pal.far;

  // Contact shadow, offset the way every other mass casts one.
  g.fillStyle(0x000000, 0.42);
  g.fillTriangle(l + 4, bot + 6, rt + 4, bot + 6, up ? rt + 4 : l + 4, top + 6);

  // The mass, in horizontal bands that darken toward the foot. Each band is the
  // trapezoid between two heights, clipped to the wedge by solving for x.
  const bands = 9;
  for (let i = 0; i < bands; i++) {
    const y0 = top + (d.h * i) / bands;
    const y1 = top + (d.h * (i + 1)) / bands;
    // Where the diagonal crosses these two heights.
    const cross = (y: number) => (up ? rt - ((y - top) / d.h) * d.w : l + ((y - top) / d.h) * d.w);
    const x0 = cross(y0);
    const x1 = cross(y1);
    const shade = lift(base, 0.24 - (i / bands) * 0.26);
    g.fillStyle(shade, 1);
    if (up) {
      // Solid from the diagonal rightwards.
      g.fillPoints(
        [
          new Phaser.Geom.Point(x0, y0),
          new Phaser.Geom.Point(rt, y0),
          new Phaser.Geom.Point(rt, y1),
          new Phaser.Geom.Point(x1, y1),
        ],
        true,
      );
    } else {
      g.fillPoints(
        [
          new Phaser.Geom.Point(l, y0),
          new Phaser.Geom.Point(x0, y0),
          new Phaser.Geom.Point(x1, y1),
          new Phaser.Geom.Point(l, y1),
        ],
        true,
      );
    }
  }

  // Seams running parallel to the slope, so the wedge reads as cut and laid
  // rather than as a coloured triangle.
  const slope = (up ? -1 : 1) * (d.h / d.w);
  for (let k = 1; k < 6; k++) {
    const drop = (d.h / 6) * k;
    g.lineStyle(1.4, mix(base, 0x000000, 0.45), 0.5);
    g.beginPath();
    g.moveTo(l, surf(l) + drop);
    g.lineTo(rt, surf(rt) + drop);
    g.strokePath();
  }
  // And a few cross joints, spaced unevenly.
  for (let x = l + 14; x < rt - 10; x += 26 + r() * 30) {
    g.lineStyle(1.2, mix(base, 0x000000, 0.5), 0.4);
    g.beginPath();
    g.moveTo(x, surf(x) + 3);
    g.lineTo(x - slope * 22, surf(x) + 24);
    g.strokePath();
  }

  // Wet growth along the walkable edge, thinning as the slope steepens — moss
  // does not hold on anything you would slide off.
  const steep = Math.min(1, d.h / d.w);
  g.fillStyle(pal.moss, 0.45);
  for (let x = l + 3; x < rt - 3; x += 7) {
    if (r() > 0.5 - steep * 0.22) continue;
    const bw = 4 + r() * 8;
    const bh = 2 + r() * 3;
    g.fillRect(x, surf(x) - bh * 0.5, bw, bh);
  }

  // The rim light, along the diagonal. Same colour and weight as every flat
  // ledge's, because it means the same thing.
  g.lineStyle(2, pal.accent, 0.5);
  g.beginPath();
  g.moveTo(l, surf(l));
  g.lineTo(rt, surf(rt));
  g.strokePath();
}
