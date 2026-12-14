/**
 * Level geometry checker.
 *
 * A hand-authored arena can very easily contain a gap that looks like a route
 * and is not one: a slot narrower than the player, or a ceiling low enough to
 * block a crouched rat. Those are miserable to find by playing, because you only
 * discover them by getting stuck, and they are exactly the kind of thing that
 * turns an obstacle from interesting into infuriating.
 *
 * So the geometry is checked mechanically instead. Every pair of solids is
 * measured; any gap a player could be funnelled into but not travel through is
 * an error, and every gap that requires crouching is reported so it is a
 * deliberate design choice rather than an accident.
 *
 * Run: node scripts/check-level.mjs
 */

import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));

// Must match the hitboxes in ArenaScene.
const BODY_W = 28;
const BODY_H_STAND = 44;
const BODY_H_CROUCH = 24;

// How much slack a route needs beyond the raw body size. Squeezing through a
// gap the exact width of the hitbox reads as a bug even when it is possible:
// arcade physics resolves contact by nudging, and a zero-slack slot snags.
const MARGIN_W = 10;
const MARGIN_H = 8;

const MIN_WALKABLE_H = BODY_H_STAND + MARGIN_H; // 52 — stand and walk
const MIN_CRAWLABLE_H = BODY_H_CROUCH + MARGIN_H; // 32 — must crouch
const MIN_SLOT_W = BODY_W + MARGIN_W; // 38 — squeeze through

// arenas.ts is deliberately self-contained data with no imports, so Node's own
// type stripping can load it directly — no bundler, no build step, and the
// checker reads exactly the file the game ships.
async function loadArenas() {
  // Windows absolute paths must go through file:// for the ESM loader.
  return import(pathToFileURL(path.join(ROOT, "src/arena/arenas.ts")).href);
}

const rect = (p) => ({
  l: p.x - p.w / 2,
  r: p.x + p.w / 2,
  t: p.y - p.h / 2,
  b: p.y + p.h / 2,
  src: p,
});

const overlaps = (a1, a2, b1, b2) => a1 < b2 && b1 < a2;

function checkArena(name, arena) {
  const errors = [];
  const crawls = [];
  const solids = arena.platforms.map(rect);

  // --- vertical clearance ---------------------------------------------------
  for (let i = 0; i < solids.length; i++) {
    for (let j = 0; j < solids.length; j++) {
      if (i === j) continue;
      const lower = solids[i];
      const upper = solids[j];
      if (!overlaps(lower.l, lower.r, upper.l, upper.r)) continue;
      // ceiling above a floor
      const gap = lower.t - upper.b;
      if (gap <= 0) continue;
      if (gap >= MIN_WALKABLE_H) continue; // fine, you can walk it

      const span = Math.min(lower.r, upper.r) - Math.max(lower.l, upper.l);
      if (span < BODY_W) continue; // too narrow to be a route at all; not a corridor

      const where = `x ${Math.round(Math.max(lower.l, upper.l))}..${Math.round(
        Math.min(lower.r, upper.r),
      )}, floor y ${Math.round(lower.t)}`;

      if (gap >= MIN_CRAWLABLE_H) {
        crawls.push(`crawl tunnel — ${Math.round(gap)}px clearance at ${where}`);
      } else {
        errors.push(
          `IMPASSABLE ceiling: only ${Math.round(gap)}px clearance at ${where} ` +
            `(need ${MIN_CRAWLABLE_H} to crawl, ${MIN_WALKABLE_H} to walk)`,
        );
      }
    }
  }

  // --- horizontal pinches ---------------------------------------------------
  for (let i = 0; i < solids.length; i++) {
    for (let j = i + 1; j < solids.length; j++) {
      const a = solids[i];
      const b = solids[j];
      if (!overlaps(a.t, a.b, b.t, b.b)) continue;
      const left = a.r <= b.l ? a : b.r <= a.l ? b : null;
      if (!left) continue;
      const right = left === a ? b : a;
      const gap = right.l - left.r;
      if (gap <= 0 || gap >= MIN_SLOT_W) continue;

      const span = Math.min(a.b, b.b) - Math.max(a.t, b.t);
      if (span < 24) continue; // barely-overlapping corners, not a slot

      errors.push(
        `PINCH too narrow: ${Math.round(gap)}px slot at x ${Math.round(left.r)}..` +
          `${Math.round(right.l)}, y ${Math.round(Math.max(a.t, b.t))}..` +
          `${Math.round(Math.min(a.b, b.b))} (need ${MIN_SLOT_W})`,
      );
    }
  }

  // --- slopes ---------------------------------------------------------------
  // A ramp is solid below a diagonal, and it has no physics body: the scene
  // stands rats on its surface line by hand. That makes two things checkable and
  // both of them are things you cannot see by looking at the map.
  const ramps = arena.ramps ?? [];
  // eslint-disable-next-line no-unused-vars -- kept for ad-hoc probing
  const rampAt = (x) => {
    let best = null;
    for (const r of ramps) {
      const l = r.x - r.w / 2;
      const rr = r.x + r.w / 2;
      if (x < l || x > rr) continue;
      const t = (x - l) / r.w;
      const top = r.y - r.h / 2;
      const bot = r.y + r.h / 2;
      const y = r.dir === 1 ? bot - t * r.h : top + t * r.h;
      if (best === null || y < best) best = y;
    }
    return best;
  };

  for (const r of ramps) {
    const l = r.x - r.w / 2;
    const rr = r.x + r.w / 2;
    const top = r.y - r.h / 2;
    const bot = r.y + r.h / 2;
    // Too steep to run up is a wall wearing a slope's rim light, which is worse
    // than a wall: a player will keep trying it. The walk resolves at most
    // RAMP_STEP_UP per frame, so anything past about 1:1 stops being ground.
    if (r.h / r.w > 1.05) errors.push(`RAMP too steep (${r.w}x${r.h}) at (${r.x}, ${r.y})`);
    // Each end has to meet something — the floor, or a ledge — within a step, or
    // the slope leads to a lip the rat cannot climb and dead-ends.
    for (const [ex, ey, which] of [
      [l + 1, r.dir === 1 ? bot : top, "low"],
      [rr - 1, r.dir === 1 ? top : bot, "high"],
    ]) {
      const support = solids.find(
        (s) => ex > s.l - 6 && ex < s.r + 6 && ey > s.t - 30 && ey < s.b + 30,
      );
      const neighbour = ramps.some(
        (o) => o !== r && ex > o.x - o.w / 2 - 6 && ex < o.x + o.w / 2 + 6,
      );
      if (!support && !neighbour) {
        errors.push(`RAMP ${which} end at (${Math.round(ex)}, ${Math.round(ey)}) meets nothing`);
      }
    }
  }

  // --- spawns and pickups must not be buried --------------------------------
  // A ramp counts as solid here too: a spawn point inside the wedge is a rat
  // that materialises in rock, and the resolver will not lift it out because it
  // is more than a step below the surface.
  const insideRamp = (x, y) =>
    ramps.some((r) => {
      const l = r.x - r.w / 2;
      const rr = r.x + r.w / 2;
      if (x <= l || x >= rr) return false;
      const top = r.y - r.h / 2;
      const bot = r.y + r.h / 2;
      if (y <= top || y >= bot) return false;
      const t = (x - l) / r.w;
      const surf = r.dir === 1 ? bot - t * r.h : top + t * r.h;
      return y > surf + 4;
    });
  const insideSolid = (x, y) =>
    solids.find((s) => x > s.l && x < s.r && y > s.t && y < s.b) ||
    (insideRamp(x, y) ? { l: x, r: x, t: y, b: y } : undefined);

  for (const sp of arena.spawnPoints ?? []) {
    const hit = insideSolid(sp.x, sp.y);
    if (hit) errors.push(`SPAWN inside solid at (${sp.x}, ${sp.y})`);
    // and it needs standing room
    const blocked = solids.find(
      (s) =>
        overlaps(sp.x - BODY_W / 2, sp.x + BODY_W / 2, s.l, s.r) &&
        overlaps(sp.y - BODY_H_STAND, sp.y, s.t, s.b),
    );
    if (blocked && !hit) errors.push(`SPAWN has no standing room at (${sp.x}, ${sp.y})`);
  }

  for (const w of arena.weaponSpawns ?? []) {
    if (insideSolid(w.x, w.y)) errors.push(`WEAPON pickup inside solid at (${w.x}, ${w.y})`);
  }
  for (const p of arena.pickups ?? []) {
    if (insideSolid(p.x, p.y)) errors.push(`PICKUP inside solid at (${p.x}, ${p.y})`);
  }
  for (const z of arena.zones ?? []) {
    if (insideSolid(z.x, z.y)) errors.push(`ZONE centre inside solid at (${z.x}, ${z.y})`);
  }

  return { errors, crawls };
}

const mod = await loadArenas();
const arenas = Object.entries(mod).filter(
  ([, v]) => v && typeof v === "object" && Array.isArray(v.platforms),
);

let failed = 0;
for (const [name, arena] of arenas) {
  const { errors, crawls } = checkArena(name, arena);
  console.log(`\n=== ${arena.name ?? name} — ${arena.platforms.length} solids ===`);
  if (crawls.length) {
    console.log(`  ${crawls.length} crouch-only route(s):`);
    for (const c of new Set(crawls)) console.log(`    · ${c}`);
  } else {
    console.log("  no crouch-only routes");
  }
  if (errors.length) {
    failed += errors.length;
    console.log(`  ${errors.length} PROBLEM(S):`);
    for (const e of new Set(errors)) console.log(`    ! ${e}`);
  } else {
    console.log("  geometry OK — every gap is either passable or not a route");
  }
}

console.log("");
if (failed) {
  console.error(`FAILED: ${failed} geometry problem(s)`);
  process.exit(1);
}
console.log("Level geometry passed.");
