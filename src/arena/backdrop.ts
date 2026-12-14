import { prefersReducedMotion } from "@/ui/motionPreference";
import Phaser from "phaser";
import { getSettings } from "@/state/settings";

/**
 * The arena backdrop, drawn entirely in code.
 *
 * No background image ships with the game. Everything here — the brick towers,
 * the arched tunnel mouths, the pipe runs, ladders, catwalks, chains, the moss
 * bleeding off every ledge and the haze sitting in the shaft — is generated at
 * load time from a seeded random stream. That buys three things an image cannot:
 *
 *   * every pool tier gets its own world from one palette swap, instead of four
 *     separate multi-megabyte downloads;
 *   * the art is authored against the *actual* world size, so it never has to be
 *     stretched or cropped to fit the level;
 *   * the seed is fixed per tier, so a given pool always looks identical — the
 *     $1 sewer is recognisably the $1 sewer, every match.
 *
 * It is built as three parallax plates (far / mid / near) baked into textures
 * once, rather than hundreds of live game objects, so the cost is paid during
 * the load and the frame budget stays with the fight.
 */

export interface ArenaPalette {
  id: string;
  skyTop: number;
  skyBottom: number;
  haze: number; // the colour hanging in the air
  far: number; // distant masonry
  mid: number; // the architecture you read as "the level"
  near: number; // foreground silhouettes
  brickLine: number; // mortar
  moss: number;
  metal: number;
  rust: number;
  accent: number; // lamps, window glow, god rays
  water: number;
  /**
   * How hard each parallax plate is dimmed before it is composited.
   *
   * These used to be three hard-coded greys, which was right while every room
   * in the game was a dark interior: distance costs light, and knocking the far
   * plates down is what stops the wall behind a ledge landing on the same tone
   * as the ledge. Outdoors it is wrong in the most visible way possible — the
   * daylight palette was mixed, painted, and then crushed back to the same
   * blue-grey as the sewer, so the one bright room in the game arrived dark.
   *
   * Optional, so every existing tier keeps the exact tints it shipped with.
   */
  plate?: { far: number; mid: number; near: number };
  /**
   * Is this room outdoors?
   *
   * It suppresses the near plate, and only the near plate. Those are heavy
   * near-black columns standing between the camera and the fight — exactly
   * right in a shaft, and absurd in a street, where the closest thing to the
   * player is supposed to be open air. Everything else the painter does works
   * outdoors as it stands: the sky bands are a sky, the receding towers are a
   * skyline, and the mid piers read as the far side of the road.
   */
  outdoor?: boolean;
}

/**
 * One palette per price tier. They are not just hue shifts: the cheap pools are
 * cold and dim, and the stakes climb into warmer, richer, more lit rooms, so a
 * player can tell which pool they are in from a single frame.
 */
export const TIER_PALETTES: Record<string, ArenaPalette> = {
  // $0.10 — cold violet-teal drain. The reference room.
  t1: {
    id: "t1",
    skyTop: 0x2b2f4a,
    skyBottom: 0x11161f,
    haze: 0x4a5a72,
    far: 0x2a3247,
    mid: 0x38455a,
    near: 0x11151c,
    brickLine: 0x232b3b,
    moss: 0x4f7a5a,
    metal: 0x5b6675,
    rust: 0x7a5240,
    accent: 0x8fa6d8,
    water: 0x27455a,
  },
  // $1 — Sewer Works, and the reference room for the whole game: warm weathered
  // brick, green moss on every up-facing edge, rust bleeding from the fixings,
  // and a cold teal depth behind it. The warm/cool split is the point — masonry
  // reads forward because the space behind it is the opposite temperature.
  t2: {
    id: "t2",
    skyTop: 0x2a3138,
    skyBottom: 0x0d1114,
    haze: 0x55697a,
    far: 0x2d353b,
    mid: 0x6b5544,
    near: 0x120f0d,
    brickLine: 0x3a2c22,
    moss: 0x5f8a4a,
    metal: 0x6b6f63,
    rust: 0x9a5f38,
    accent: 0xe8b877,
    water: 0x2c5a5e,
  },
  // $10 — a hot furnace level: rust, embers, amber light.
  t3: {
    id: "t3",
    skyTop: 0x3a2820,
    skyBottom: 0x160d0a,
    haze: 0x7a4a30,
    far: 0x35251d,
    mid: 0x4a3226,
    near: 0x160e0a,
    brickLine: 0x2a1c15,
    moss: 0x6e6034,
    metal: 0x6e5a4a,
    rust: 0xa5613a,
    accent: 0xf0a860,
    water: 0x5a3320,
  },
  // The Yards — outdoors, mid-afternoon, overcast.
  //
  // The only palette in the game whose sky is actually a sky, and the reason
  // the free-play map reads as a different game rather than the same room with
  // the lights on. Everything the painter does is unchanged: the light shafts
  // become sun through cloud, the standing water becomes the haze that sits
  // over a long street, and the "far" plate is a treeline instead of masonry.
  //
  // It is also the one bright room in a game of dark ones, and that is doing
  // work: this is where somebody plays their first match, and being able to see
  // is worth more to them than atmosphere is.
  yards: {
    id: "yards",
    // Barely knocked back at all. Air is what dims distance outdoors, and there
    // is a haze layer doing that already — a second dimming on top of it is
    // what turns an afternoon into a basement.
    plate: { far: 0xc3c6c8, mid: 0xd8d6cf, near: 0xb6b4ad },
    outdoor: true,
    skyTop: 0x8fa7bd,
    skyBottom: 0xc9c4b2,
    haze: 0xdcd6c0,
    far: 0x6d7d78,
    mid: 0x8a7a63,
    near: 0x3b3730,
    brickLine: 0x6a5445,
    moss: 0x6f9354,
    metal: 0x8d9098,
    rust: 0xa9673d,
    accent: 0xffe9b8,
    water: 0x9fb0a6,
  },
  // $100 — the vault: black stone, gold light, cold and expensive.
  t4: {
    id: "t4",
    skyTop: 0x22202c,
    skyBottom: 0x0a0a0e,
    haze: 0x5a5266,
    far: 0x25222e,
    mid: 0x33303d,
    near: 0x0c0b10,
    brickLine: 0x1b1922,
    moss: 0x6a5f42,
    metal: 0x6a6472,
    rust: 0x8a6a3a,
    accent: 0xf0cd6e,
    water: 0x3a3348,
  },
};

export function paletteFor(tierId: string | undefined): ArenaPalette {
  return TIER_PALETTES[tierId ?? "t2"] ?? TIER_PALETTES.t2;
}

// --- seeded randomness ------------------------------------------------------
// A fixed seed per tier is the whole point: the $10 furnace must look like the
// $10 furnace every single time, not like a fresh roll on every load.

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function seedOf(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

type Rng = () => number;
const between = (r: Rng, a: number, b: number) => a + r() * (b - a);

/** Blend two packed RGB colours. */
export function mix(a: number, b: number, t: number): number {
  const ar = (a >> 16) & 255,
    ag = (a >> 8) & 255,
    ab = a & 255;
  const br = (b >> 16) & 255,
    bg = (b >> 8) & 255,
    bb = b & 255;
  return (
    ((Math.round(ar + (br - ar) * t) << 16) |
      (Math.round(ag + (bg - ag) * t) << 8) |
      Math.round(ab + (bb - ab) * t)) >>>
    0
  );
}

// --- drawing primitives -----------------------------------------------------

/** A run of brickwork with mortar lines and a few darker, damper bricks. */
function brickWall(
  g: Phaser.GameObjects.Graphics,
  r: Rng,
  x: number,
  y: number,
  w: number,
  h: number,
  base: number,
  line: number,
  bh = 18,
) {
  g.fillStyle(base, 1).fillRect(x, y, w, h);
  const bw = bh * 2.4;
  for (let row = 0, ry = y; ry < y + h; row++, ry += bh) {
    const offset = row % 2 ? bw / 2 : 0;
    for (let bx = x - offset; bx < x + w; bx += bw) {
      // A scatter of stained bricks is what stops flat masonry reading as wallpaper.
      if (r() < 0.16) {
        const shade = r() < 0.5 ? mix(base, 0x000000, 0.22) : mix(base, 0xffffff, 0.07);
        const cx = Math.max(x, bx);
        const cw = Math.min(bx + bw, x + w) - cx;
        if (cw > 2) g.fillStyle(shade, 1).fillRect(cx, ry, cw - 2, Math.min(bh - 2, y + h - ry));
      }
    }
    g.fillStyle(line, 0.55).fillRect(x, ry, w, 2);
  }
  for (let bx = x, row = 0; bx < x + w; bx += bw, row++) {
    g.fillStyle(line, 0.35).fillRect(bx, y, 2, h);
  }
}

/** An arched tunnel mouth — the black hole with a brick ring around it. */
function archMouth(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  w: number,
  h: number,
  ring: number,
  line: number,
  inner: number,
) {
  const rx = w / 2;
  // Ring: a rectangular jamb with a full ellipse capping it. The lower half of
  // the ellipse lands inside the jamb, so a plain ellipse is both simpler and
  // safer here than a half-arc path.
  g.fillStyle(ring, 1);
  g.fillRect(x - rx - 9, y - h, w + 18, h);
  g.fillEllipse(x, y - h, w + 18, w + 18);

  g.lineStyle(2, line, 0.5);
  g.strokeRect(x - rx - 9, y - h, w + 18, h);

  // Mouth.
  g.fillStyle(inner, 1);
  g.fillRect(x - rx, y - h, w, h);
  g.fillEllipse(x, y - h, w, w);

  // A little light catching the bottom lip.
  g.fillStyle(mix(ring, 0xffffff, 0.12), 0.5).fillRect(x - rx, y - 4, w, 4);
}

/** Vertical or horizontal pipe with flanges. */
function pipe(
  g: Phaser.GameObjects.Graphics,
  x: number,
  y: number,
  len: number,
  thick: number,
  colour: number,
  vertical: boolean,
) {
  const hi = mix(colour, 0xffffff, 0.22);
  const lo = mix(colour, 0x000000, 0.35);
  if (vertical) {
    g.fillStyle(colour, 1).fillRect(x - thick / 2, y, thick, len);
    g.fillStyle(hi, 0.7).fillRect(x - thick / 2 + 2, y, thick * 0.22, len);
    g.fillStyle(lo, 0.7).fillRect(x + thick / 2 - thick * 0.24, y, thick * 0.22, len);
    for (let fy = y + 40; fy < y + len; fy += 150) {
      g.fillStyle(lo, 1).fillRect(x - thick / 2 - 4, fy, thick + 8, 12);
    }
  } else {
    g.fillStyle(colour, 1).fillRect(x, y - thick / 2, len, thick);
    g.fillStyle(hi, 0.7).fillRect(x, y - thick / 2 + 2, len, thick * 0.22);
    g.fillStyle(lo, 0.7).fillRect(x, y + thick / 2 - thick * 0.24, len, thick * 0.22);
    for (let fx = x + 40; fx < x + len; fx += 150) {
      g.fillStyle(lo, 1).fillRect(fx, y - thick / 2 - 4, 12, thick + 8);
    }
  }
}

/** A bolted ladder — rails plus rungs. */
function ladder(g: Phaser.GameObjects.Graphics, x: number, y: number, h: number, metal: number) {
  const w = 26;
  g.fillStyle(metal, 1);
  g.fillRect(x - w / 2, y, 4, h);
  g.fillRect(x + w / 2 - 4, y, 4, h);
  for (let ry = y + 8; ry < y + h; ry += 22) {
    g.fillRect(x - w / 2, ry, w, 3);
  }
}

/** A hanging chain, drawn as a dotted catenary. */
function chain(g: Phaser.GameObjects.Graphics, r: Rng, x: number, y: number, h: number, metal: number) {
  g.fillStyle(metal, 0.85);
  const sway = between(r, -18, 18);
  for (let i = 0; i < h; i += 9) {
    const t = i / h;
    g.fillRect(x + sway * t * t - 2, y + i, 4, 6);
  }
  g.fillStyle(mix(metal, 0x000000, 0.3), 0.9);
  g.fillRect(x + sway - 9, y + h, 18, 8); // the hook at the end
}

/** A catwalk truss: deck plus a zig-zag of bracing beneath it. */
function truss(g: Phaser.GameObjects.Graphics, x: number, y: number, w: number, metal: number) {
  g.fillStyle(metal, 1).fillRect(x, y, w, 7);
  g.fillStyle(mix(metal, 0x000000, 0.3), 1);
  const step = 34;
  for (let bx = x; bx < x + w - step; bx += step) {
    g.fillRect(bx, y + 7, 3, 16);
    // diagonal, faked with a short staircase so it stays crisp at any zoom
    for (let k = 0; k < 8; k++) g.fillRect(bx + k * (step / 8), y + 7 + k * 2, 4, 3);
  }
  g.fillRect(x + w - 3, y + 7, 3, 16);
}

/** Moss on a ledge, with drips running off it. */
function mossCap(g: Phaser.GameObjects.Graphics, r: Rng, x: number, y: number, w: number, moss: number) {
  g.fillStyle(moss, 0.75).fillRect(x, y, w, 5);
  let dx = x + between(r, 4, 30);
  while (dx < x + w) {
    const len = between(r, 8, 46);
    const wid = between(r, 3, 9);
    g.fillStyle(moss, between(r, 0.35, 0.7)).fillRect(dx, y, wid, len);
    // the bead about to fall
    if (r() < 0.4) g.fillStyle(moss, 0.5).fillRect(dx + wid / 2 - 2, y + len, 4, 5);
    dx += between(r, 26, 90);
  }
}

// --- layer painting ---------------------------------------------------------

interface Ctx {
  g: Phaser.GameObjects.Graphics;
  r: Rng;
  p: ArenaPalette;
  W: number;
  H: number;
}

/** The width these plates were originally authored against. */
const REFERENCE_W = 2600;

/**
 * Scale a decoration count to the size of the room.
 *
 * Counts written as bare numbers are counts for one particular map. The moment
 * the world got wider, "nine ladders" stopped meaning "a ladder every so often"
 * and started meaning "half as many ladders as before, spread twice as thin" —
 * a bigger arena that looks emptier rather than bigger. Anything scattered
 * across the width goes through here; anything that already loops until it runs
 * out of room does not need to.
 */
const spread = (n: number, W: number) => Math.max(1, Math.round((n * W) / REFERENCE_W));

/** Distant masonry: big soft towers and glowing windows, low contrast. */
function paintFar({ g, r, p, W, H }: Ctx) {
  // sky
  const bands = 28;
  for (let i = 0; i < bands; i++) {
    const t = i / (bands - 1);
    g.fillStyle(mix(p.skyTop, p.skyBottom, t), 1);
    g.fillRect(0, (H / bands) * i, W, H / bands + 2);
  }

  // a receding row of towers
  let x = -60;
  while (x < W + 60) {
    const tw = between(r, 150, 340);
    const th = between(r, H * 0.42, H * 0.92);
    const tone = mix(p.far, p.skyBottom, between(r, 0.15, 0.5));
    g.fillStyle(tone, 1).fillRect(x, H - th, tw, th);

    // lit windows — the only warm thing this far back
    const cols = Math.max(1, Math.floor(tw / 46));
    const rows = Math.max(1, Math.floor(th / 62));
    for (let c = 0; c < cols; c++) {
      for (let rw = 0; rw < rows; rw++) {
        if (r() > 0.16) continue;
        const wx = x + 14 + c * 46;
        const wy = H - th + 20 + rw * 62;
        g.fillStyle(p.accent, between(r, 0.1, 0.32));
        g.fillRect(wx, wy, 16, 22);
      }
    }
    // roof furniture so the skyline is not a bar chart
    if (r() < 0.6) {
      g.fillStyle(mix(tone, 0x000000, 0.2), 1);
      g.fillRect(x + between(r, 10, tw - 60), H - th - between(r, 14, 46), between(r, 24, 54), 46);
    }
    x += tw - between(r, 20, 70);
  }

  // haze pooling in the distance
  g.fillStyle(p.haze, 0.1).fillRect(0, H * 0.35, W, H * 0.65);
}

/** The yards have a different construction language from the sewer: sheet
 * metal, open gantries and work lamps. All of it stays on the baked mid plate,
 * below the contrast of collision surfaces, so scenery never masquerades as cover. */
function paintYardMid({ g, r, p, W, H }: Ctx) {
  for (let x = 20; x < W; x += between(r, 420, 640)) {
    const w = between(r, 240, 400);
    const h = between(r, H * .32, H * .65);
    const y = H - h;
    g.fillStyle(mix(p.metal, p.far, .55), 1).fillRect(x, y, w, h);
    g.fillStyle(mix(p.mid, 0x000000, .18), .55);
    for (let rib = x + 8; rib < x + w; rib += 16) g.fillRect(rib, y + 5, 3, h - 5);
    g.fillStyle(p.rust, .5).fillRect(x, y, w, 6);
    g.fillStyle(mix(p.far, 0x000000, .35), 1).fillRect(x + w * .2, H - h * .48, w * .46, h * .48);
    g.lineStyle(2, p.metal, .35);
    for (let slat = H - h * .48 + 12; slat < H; slat += 18) g.lineBetween(x + w * .2, slat, x + w * .66, slat);
    // Narrow high windows and a gantry identify scale without adding fake ledges.
    g.fillStyle(p.accent, .28);
    for (let n = 0; n < 4; n++) g.fillRect(x + 18 + n * 42, y + 26, 28, 19);
    const mast = x + w + 38;
    g.fillStyle(mix(p.metal, p.far, .5), 1).fillRect(mast, y - 75, 7, h + 75);
    g.fillRect(mast - 36, y - 75, 80, 5);
    g.fillStyle(p.accent, .7).fillRect(mast - 32, y - 70, 24, 5).fillRect(mast + 16, y - 70, 24, 5);
    g.fillStyle(p.accent, .055).fillTriangle(mast - 20, y - 65, mast - 130, H, mast + 110, H);
    // Pipe stock lies behind the road, not across the playable foreground.
    g.lineStyle(5, mix(p.metal, 0x000000, .25), .55);
    for (let n = 0; n < 3; n++) g.strokeCircle(x + w - 20 - n * 27, H - 14, 11);
  }
  g.fillStyle(p.water, .16).fillRect(0, H - 20, W, 20);
}

/** The layer that reads as "the level": arches, pipes, ladders, catwalks. */
function paintMid({ g, r, p, W, H }: Ctx) {
  if (p.outdoor) { paintYardMid({ g, r, p, W, H }); return; }
  // full-height brick piers with gaps between them — the shaft walls
  let x = 0;
  const piers: { x: number; w: number }[] = [];
  while (x < W) {
    const pw = between(r, 190, 320);
    brickWall(g, r, x, 0, pw, H, p.mid, p.brickLine, 20);
    // cornice
    g.fillStyle(mix(p.mid, 0xffffff, 0.1), 1).fillRect(x - 6, 0, pw + 12, 14);
    piers.push({ x, w: pw });
    x += pw + between(r, 90, 220); // the gap is where the sky shows through
  }

  // arched tunnel mouths punched into the piers, at several heights
  for (const pier of piers) {
    const n = Math.floor(between(r, 1, 3.4));
    for (let i = 0; i < n; i++) {
      const aw = Math.min(pier.w - 40, between(r, 90, 160));
      if (aw < 60) continue;
      const ax = pier.x + between(r, aw / 2 + 16, pier.w - aw / 2 - 16);
      const ay = between(r, H * 0.3, H * 0.95);
      archMouth(g, ax, ay, aw, between(r, 60, 110), mix(p.mid, 0x000000, 0.15), p.brickLine, mix(p.skyBottom, 0x000000, 0.5));
    }
  }

  // vertical pipe runs hugging the piers
  for (const pier of piers) {
    if (r() < 0.35) continue;
    const px = pier.x + (r() < 0.5 ? between(r, 10, 40) : pier.w - between(r, 10, 40));
    const top = between(r, 0, H * 0.35);
    pipe(g, px, top, between(r, H * 0.4, H - top), between(r, 16, 30), r() < 0.4 ? p.rust : p.metal, true);
  }

  // horizontal pipe runs crossing the gaps
  const crossings = spread(Math.floor(between(r, 4, 8)), W);
  for (let i = 0; i < crossings; i++) {
    const y = between(r, H * 0.2, H * 0.9);
    const sx = between(r, 0, W * 0.7);
    pipe(g, sx, y, between(r, 280, 700), between(r, 14, 26), r() < 0.5 ? p.rust : p.metal, false);
  }

  // ladders and catwalks
  for (let i = 0; i < spread(9, W); i++) {
    ladder(g, between(r, 40, W - 40), between(r, H * 0.15, H * 0.7), between(r, 120, 320), p.metal);
  }
  for (let i = 0; i < spread(6, W); i++) {
    truss(g, between(r, 0, W - 300), between(r, H * 0.25, H * 0.85), between(r, 180, 420), p.metal);
  }

  // chains from the ceiling
  for (let i = 0; i < spread(10, W); i++) {
    chain(g, r, between(r, 40, W - 40), between(r, 0, H * 0.2), between(r, 80, 260), p.metal);
  }

  // moss along every cornice and a scatter of ledges
  for (const pier of piers) mossCap(g, r, pier.x, 12, pier.w, p.moss);
  for (let i = 0; i < spread(14, W); i++) {
    const mx = between(r, 0, W - 160);
    mossCap(g, r, mx, between(r, H * 0.3, H * 0.9), between(r, 80, 200), p.moss);
  }

  // Caged amber maintenance lamps and short wet reflections break the masonry
  // into recognizable bays without another live light or particle emitter.
  for (const pier of piers) {
    const lx = pier.x + pier.w * .72;
    const ly = H * .38;
    g.fillStyle(0x111816, 1).fillRoundedRect(lx - 12, ly - 17, 24, 34, 5);
    g.fillStyle(0xd9b675, .8).fillRect(lx - 6, ly - 11, 12, 22);
    g.lineStyle(2, p.metal, .8).lineBetween(lx - 9, ly, lx + 9, ly);
    g.fillStyle(0xd9b675, .045).fillTriangle(lx, ly + 17, lx - 62, ly + 170, lx + 62, ly + 170);
    g.fillStyle(p.water, .2).fillRect(pier.x + 18, H - 25, pier.w - 36, 3);
  }

  // grime settling toward the floor
  g.fillStyle(mix(p.skyBottom, 0x000000, 0.4), 0.34).fillRect(0, H * 0.72, W, H * 0.28);
}

/** Foreground: near-black shapes that give the shaft depth. */
function paintNear({ g, r, p, W, H }: Ctx) {
  // Heavy foreground columns.
  //
  // These are near-black on purpose — they are the closest thing in the room and
  // they frame the fight. But a wide, featureless, full-height slab does not
  // read as a column at all; it reads as a hole in the render, and on a map this
  // wide there is enough of it on screen to be alarming. So each one gets a lit
  // edge, banded stonework and a capital, which is all it takes for the eye to
  // file it as "something in front of me" rather than "something missing".
  for (let i = 0; i < spread(5, W); i++) {
    const cw = between(r, 70, 150);
    const cx = between(r, -40, W - cw);
    g.fillStyle(p.near, 1).fillRect(cx, 0, cw, H);

    // Light down the leading edge, shadow down the trailing one.
    g.fillStyle(mix(p.near, 0xffffff, 0.1), 1).fillRect(cx, 0, 8, H);
    g.fillStyle(mix(p.near, 0x000000, 0.5), 1).fillRect(cx + cw - 5, 0, 5, H);

    // Banded courses, so the height is legible instead of a single flat run.
    const band = between(r, 150, 260);
    for (let y = between(r, 0, band); y < H; y += band) {
      g.fillStyle(mix(p.near, 0xffffff, 0.07), 1).fillRect(cx, y, cw, 3);
      g.fillStyle(mix(p.near, 0x000000, 0.6), 1).fillRect(cx, y + 3, cw, 2);
    }

    // A capital where the column meets the ceiling — the cue that it is holding
    // something up, which is what makes it architecture rather than a shape.
    g.fillStyle(mix(p.near, 0xffffff, 0.12), 1).fillRect(cx - 10, 0, cw + 20, 22);
    g.fillStyle(mix(p.near, 0x000000, 0.55), 1).fillRect(cx - 10, 22, cw + 20, 4);

    mossCap(g, r, cx, between(r, H * 0.2, H * 0.7), cw, mix(p.moss, 0x000000, 0.45));
  }
  // fat pipes crossing the very front
  for (let i = 0; i < spread(4, W); i++) {
    pipe(g, between(r, -200, W - 200), between(r, 0, H), between(r, 400, 900), between(r, 34, 58), p.near, false);
  }
  // floor sludge
  g.fillStyle(mix(p.water, 0x000000, 0.35), 0.9).fillRect(0, H - 46, W, 46);
  g.fillStyle(p.water, 0.4).fillRect(0, H - 52, W, 8);
}

// --- entry point ------------------------------------------------------------

// Plates are drawn small and scaled up; they are soft by nature. 0.39 keeps a
// 10400-wide world's plate at 4056 px, inside the 4096 px texture limit of
// many phone GPUs, and halves the painting as a match opens.
const PLATE_SCALE = 0.39;

function bakePlate(
  scene: Phaser.Scene,
  key: string,
  W: number,
  H: number,
  p: ArenaPalette,
  seed: number,
  paint: (c: Ctx) => void,
) {
  const w = Math.round(W * PLATE_SCALE);
  const h = Math.round(H * PLATE_SCALE);
  const g = scene.make.graphics({ x: 0, y: 0 });
  paint({ g, r: mulberry32(seed), p, W: w, H: h });
  // Painted into a plain canvas and handed over as a plain texture. Given a
  // key, generateTexture makes a CanvasTexture, which reads every pixel of a
  // plate this size back out after painting it: most of a second on a budget
  // phone, for a pixel API nothing here uses.
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  g.generateTexture(canvas, w, h);
  g.destroy();
  // create() makes no frames; the whole-picture one is what .image(key) draws.
  scene.textures.create(key, canvas, w, h)?.add("__BASE", 0, 0, 0, w, h);
}

/**
 * Paint the whole backdrop for one arena. Call once, from the scene's create().
 * Returns the palette used, so the scene can tint its own furniture to match.
 */
export function paintBackdrop(
  scene: Phaser.Scene,
  world: { w: number; h: number },
  tierId: string | undefined,
): ArenaPalette {
  const p = paletteFor(tierId);
  const W = world.w;
  const H = world.h;
  const base = seedOf(p.id);
  const ADD = Phaser.BlendModes.ADD;

  const keyFar = `bd_far_${p.id}`;
  const keyMid = `bd_mid_${p.id}`;
  const keyNear = `bd_near_${p.id}`;

  if (!scene.textures.exists(keyFar)) bakePlate(scene, keyFar, W, H, p, base + 11, paintFar);
  if (!scene.textures.exists(keyMid)) bakePlate(scene, keyMid, W, H, p, base + 29, paintMid);
  // Not baked at all outdoors — it is a world-sized texture that would never
  // be drawn, and the load is where this map can least afford waste.
  if (!p.outdoor && !scene.textures.exists(keyNear))
    bakePlate(scene, keyNear, W, H, p, base + 53, paintNear);

  // A flat wash first, so the parallax gaps never show through to nothing.
  scene.add
    .rectangle(0, 0, 4000, 2400, p.skyBottom, 1)
    .setOrigin(0, 0)
    .setScrollFactor(0)
    .setDepth(-120);

  // The plates are knocked back in value before they are ever composited.
  // Backdrop and platforms are painted from the same palette, so without this
  // the wall behind a ledge lands on the same tone as the ledge and the whole
  // room flattens into one field. Distance costs light: the further a plate
  // sits, the harder it is dimmed and the cooler it goes.
  scene.add
    .image(0, 0, keyFar)
    .setOrigin(0, 0)
    .setDisplaySize(W * 1.05, H)
    .setScrollFactor(0.1)
    .setTint(p.plate?.far ?? 0x59616e)
    .setDepth(-100);

  scene.add
    .image(0, 0, keyMid)
    .setOrigin(0, 0)
    .setDisplaySize(W * 1.02, H)
    .setScrollFactor(0.34)
    .setAlpha(0.96)
    .setTint(p.plate?.mid ?? 0x7d8490)
    .setDepth(-80);

  // Everything from here down is atmosphere: haze, light shafts and standing
  // water, all of them large and all of them additive. They are what make the
  // room feel like a room, and they are also the entire performance story —
  // additive full-screen quads are pure fill rate, which is the first thing a
  // weak GPU runs out of. On "low" the room keeps its architecture and loses
  // its air; the fight itself is identical.
  if (getSettings().quality === "low") return p;

  // Haze between mid and near is what actually sells the depth: without a
  // separating layer the two plates read as one flat collage.
  const haze = scene.add
    .image(W / 2, H / 2, "glow")
    .setDisplaySize(W * 1.4, H * 1.2)
    .setTint(p.haze)
    .setAlpha(0.16)
    .setBlendMode(ADD)
    .setScrollFactor(0.45)
    .setDepth(-70);
  if (!prefersReducedMotion()) scene.tweens.add({ targets: haze, alpha: { from: 0.1, to: 0.22 }, duration: 5200, yoyo: true, repeat: -1 });

  // See ArenaPalette.outdoor: a street has nothing standing in front of you.
  if (!p.outdoor) {
    scene.add
      .image(0, 0, keyNear)
      .setOrigin(0, 0)
      .setDisplaySize(W, H)
      .setScrollFactor(0.72)
      .setAlpha(0.92)
      .setTint(p.plate?.near ?? 0x646b78)
      .setDepth(-60);
  }

  // Shafts of light from the grates overhead.
  const rays = mulberry32(base + 71);
  for (let i = 0; i < spread(4, W); i++) {
    const rx = between(rays, W * 0.1, W * 0.9);
    const ray = scene.add
      .image(rx, H * 0.34, "glow")
      .setDisplaySize(between(rays, 130, 260), H * 0.9)
      .setTint(p.accent)
      .setAlpha(0.09)
      .setBlendMode(ADD)
      .setScrollFactor(0.5)
      .setDepth(-58);
    if (!prefersReducedMotion()) scene.tweens.add({
      targets: ray,
      alpha: { from: 0.05, to: 0.14 },
      duration: between(rays, 2600, 4800),
      yoyo: true,
      repeat: -1,
    });
  }

  // Standing water, with a slow shimmer.
  const water = scene.add
    .image(W / 2, H - 30, "glow")
    .setDisplaySize(W, 260)
    .setTint(p.water)
    .setAlpha(0.2)
    .setBlendMode(ADD)
    .setScrollFactor(0.6)
    .setDepth(-55);
  if (!prefersReducedMotion()) scene.tweens.add({ targets: water, alpha: { from: 0.12, to: 0.26 }, duration: 3000, yoyo: true, repeat: -1 });

  return p;
}
