// Arena described as DATA: spawn points, weapon-pickup points with candidate
// lists, collision platforms, decoration and capture zones. This turns level
// content into data the scene reads, instead of hard-coded arrays, so new
// arenas are just new ArenaDef objects.

export interface Vec {
  x: number;
  y: number;
}

/**
 * What a platform is built from. This drives how it is drawn, not how it
 * collides — a pipe and a girder stop a rat identically, but a player has to be
 * able to tell them apart at a glance to read the level while being shot at.
 */
export type PlatformMaterial = "pipe" | "girder" | "brick" | "catwalk" | "stone" | "road";

export interface PlatformDef {
  x: number; // centre
  y: number;
  w: number;
  h: number;
  mat?: PlatformMaterial; // defaults to "stone"
}

/**
 * A sloped surface — the thing the map had none of.
 *
 * Every mass in this arena was an axis-aligned box, so the only way up was to
 * jump onto a shelf and the only ground was flat. Diagonal collision edges
 * allow slopes — pyramid faces, quarry batters, spoil heaps, collapsed spans —
 * that stop a level reading as a stack of parallel shelves.
 *
 * A ramp occupies the box (x, y, w, h) and is solid BELOW a diagonal drawn
 * across it. `dir` says which way it climbs: 1 rises to the right, -1 rises to
 * the left. A rat walks up it, slides down it, and can fight from anywhere along
 * it — none of which is true of a step.
 */
export interface RampDef {
  x: number; // centre of the bounding box
  y: number;
  w: number;
  h: number;
  dir: 1 | -1; // 1 climbs to the right, -1 climbs to the left
  mat?: PlatformMaterial;
}

/** A weapon-pickup point: one of `candidates` (WEAPONS indices) spawns here. */
export interface WeaponSpawnDef {
  x: number;
  y: number;
  candidates: number[];
}

export type PickupKind = "health" | "fuel" | "grenade";

export interface PickupSpawnDef {
  x: number;
  y: number;
  kind: PickupKind;
}

export interface ZoneDef {
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
}

export interface ArenaDef {
  id: string;
  name: string;
  world: { w: number; h: number };
  platforms: PlatformDef[]; // first entry is the ground
  ramps: RampDef[]; // sloped ground: banks, batters, collapsed spans
  spawnPoints: Vec[];
  weaponSpawns: WeaponSpawnDef[];
  pickups: PickupSpawnDef[];
  zones: ZoneDef[];
}

// The default sewer arena.
//
// Sized for a full forty-rat pool. At the old 2600x1400 an average of about
// seven rats sat inside the camera at once, which is not a fight, it is a
// scrum: you died constantly to someone you never saw. At 5200x2000 the same
// fifty rats average nearer two on screen — you go looking for the fight, and
// the map gives you somewhere to look.
//
// The layout is deliberately not a stack of parallel shelves. It is built from
// five kinds of thing, because that is what makes a fight interesting rather
// than a shooting gallery:
//
//   * stepped mounds — rough, uneven ground you climb rather than walk
//   * pillars with narrow shafts between them — squeezes a rat has to line up
//     for, where being caught mid-gap is genuinely dangerous
//   * cliff and basin masses with ledges cut into their faces, and low drains
//     crawled underneath them
//   * overhangs forming enclosed tunnels, with vents above to flank them
//   * chimney slots — vertical routes between tiers that cost you your cover
//
// Height reads as material: masonry along the bottom where the structure is,
// pipe runs through the middle where the works are, open catwalk up top where
// there is nothing to hide behind. A rat should be able to name its altitude
// from the texture under its feet.
//
// Every crawl-only gap is deliberate, and every one is checked mechanically by
// `npm run check` — a gap that looks like a route and is not one is the most
// frustrating thing a level can contain.
/**
 * The world is 10400 wide: the west works below, and an east wing mirrored from
 * it, with the ground running unbroken underneath both.
 *
 * The owner asked for at least twice the width again — fifty rats at 5200 still
 * read as crowded. Mirroring rather than authoring a second wing by hand is a
 * deliberate trade. Every gap in this layout is load-bearing: the 126px shaft,
 * the crawl-only drains, the bridge gap that is jumpable and not walkable. All
 * of it is verified mechanically by `npm run check`, and a reflection about the
 * world centre preserves every one of those distances exactly, where a
 * hand-built second half would have to earn that verification again from
 * scratch.
 *
 * What a reflection does not preserve is the feeling of somewhere new, so the
 * east wing is re-skinned: the same masses built from different materials, and
 * its own zone names. The geometry is a fold; the room should not look like
 * one. If the symmetry ever reads as cheap in play, the fix is to author the
 * east half properly — this is a real map, not a placeholder, but it is a map
 * whose second half was earned cheaply and it is worth saying so.
 */
const WORLD = { w: 10400, h: 2000 };

const WEST_PLATFORMS: PlatformDef[] = [
    // --- west: the mound -------------------------------------------------
    // Rough climbable ground that breaks every sightline along the west floor.
    { x: 320, y: 1930, w: 560, h: 60, mat: "stone" },
    { x: 370, y: 1877, w: 420, h: 46, mat: "stone" },
    { x: 415, y: 1832, w: 290, h: 44, mat: "brick" },
    { x: 450, y: 1789, w: 175, h: 42, mat: "brick" },
    { x: 180, y: 1600, w: 260, h: 24, mat: "pipe" },

    // --- west-centre: the shaft ------------------------------------------
    // Twin pillars with a 126px vertical shaft between them, lidded at the top.
    // Committing to the shaft means being visible from both tiers at once.
    //
    // They stand on arches rather than on the floor, and that is the single
    // most important change in this file. Full-height, these two piers were a
    // 254px-wide wall across the ground from one side of the world to the
    // other: the only way past them at floor level was to fly over 700px of
    // brick. The owner's brief is for ground that runs the whole length of the
    // level, with everything interesting stacked ON that ground rather than
    // cutting it in half. Opening 104px
    // under each pier turns the shaft from a wall with a slot in it into a
    // colonnade you can walk through, fight through, and be chased through,
    // and it costs the vertical route nothing.
    { x: 1020, y: 1563, w: 64, h: 586, mat: "brick" },
    { x: 1210, y: 1563, w: 64, h: 586, mat: "brick" },
    { x: 1115, y: 1252, w: 126, h: 20, mat: "girder" },
    { x: 1400, y: 1700, w: 200, h: 24, mat: "girder" },

    // --- centre: the works ------------------------------------------------
    // A long low culvert along the floor: the only cover on an open stretch of
    // ground, and you have to crawl to use it.
    { x: 1900, y: 1912, w: 520, h: 26, mat: "pipe" },

    // Broken bridge — the gap is jumpable, not walkable.
    { x: 1750, y: 1740, w: 320, h: 26, mat: "girder" },
    { x: 2130, y: 1706, w: 200, h: 26, mat: "girder" },

    // The tunnel: an enclosed run under an overhang, with a vent above it you
    // can crawl to drop in behind whoever is holding it.
    { x: 1700, y: 1440, w: 340, h: 24, mat: "pipe" },
    { x: 1700, y: 1348, w: 440, h: 34, mat: "brick" },
    { x: 1900, y: 1286, w: 180, h: 20, mat: "girder" },

    // --- east-centre: the settling basin ----------------------------------
    { x: 2580, y: 1912, w: 400, h: 26, mat: "pipe" },
    { x: 3050, y: 1920, w: 400, h: 80, mat: "stone" },
    { x: 3230, y: 1850, w: 320, h: 60, mat: "stone" },
    { x: 3390, y: 1795, w: 200, h: 50, mat: "brick" },

    // Basin columns, with their own slot and lid.
    { x: 3560, y: 1560, w: 56, h: 620, mat: "brick" },
    { x: 3740, y: 1560, w: 56, h: 620, mat: "brick" },
    { x: 3650, y: 1232, w: 124, h: 20, mat: "girder" },

    // --- east: the cliff ---------------------------------------------------
    // A mass with ledges cut into its face and a drain crawled underneath. The
    // low route is the fast way east, and the only way to take it without
    // showing yourself on the open floor.
    { x: 4750, y: 1772, w: 620, h: 300, mat: "stone" },
    { x: 4300, y: 1700, w: 150, h: 30, mat: "brick" },
    { x: 4700, y: 1500, w: 250, h: 26, mat: "girder" },

    // --- mid tier: the works carrying the room across -----------------------
    { x: 700, y: 1450, w: 260, h: 22, mat: "pipe" },
    { x: 1300, y: 1150, w: 280, h: 22, mat: "pipe" },
    { x: 2400, y: 1400, w: 220, h: 22, mat: "girder" },
    { x: 2900, y: 1330, w: 260, h: 22, mat: "pipe" },
    { x: 3300, y: 1420, w: 220, h: 22, mat: "catwalk" },
    { x: 4050, y: 1360, w: 280, h: 22, mat: "pipe" },
    { x: 4700, y: 1300, w: 240, h: 22, mat: "catwalk" },

    // --- upper tier ---------------------------------------------------------
    { x: 400, y: 1060, w: 280, h: 22, mat: "pipe" },
    { x: 950, y: 1000, w: 240, h: 22, mat: "catwalk" },
    { x: 1500, y: 980, w: 320, h: 22, mat: "pipe" },
    { x: 2100, y: 1020, w: 260, h: 22, mat: "girder" },
    { x: 2700, y: 960, w: 280, h: 22, mat: "pipe" },
    { x: 3300, y: 1000, w: 260, h: 22, mat: "catwalk" },
    { x: 3900, y: 940, w: 280, h: 22, mat: "girder" },
    { x: 4500, y: 1000, w: 260, h: 22, mat: "catwalk" },
    // Pulled in and shortened to clear the Cistern's roof. At 240 wide it
    // overhung the tower by 90px with 39px of air under it — a ceiling you
    // could neither walk nor crawl through, sitting directly over the one
    // structure the whole map is meant to be read from.
    { x: 4930, y: 1080, w: 180, h: 22, mat: "pipe" },

    // --- chimneys: vertical routes that cost you your cover -----------------
    { x: 2250, y: 780, w: 52, h: 320, mat: "brick" },
    { x: 2400, y: 780, w: 52, h: 320, mat: "brick" },
    { x: 4150, y: 760, w: 52, h: 320, mat: "brick" },
    { x: 4300, y: 760, w: 52, h: 320, mat: "brick" },

    // --- top perches: best sightlines in the map, nowhere to hide -----------
    { x: 800, y: 560, w: 260, h: 22, mat: "catwalk" },
    { x: 1400, y: 480, w: 300, h: 22, mat: "catwalk" },
    { x: 2000, y: 520, w: 260, h: 22, mat: "girder" },
    { x: 2700, y: 440, w: 300, h: 22, mat: "catwalk" },
    { x: 3400, y: 500, w: 260, h: 22, mat: "girder" },
    { x: 3980, y: 430, w: 260, h: 22, mat: "catwalk" },
    { x: 4700, y: 520, w: 260, h: 22, mat: "catwalk" },
];

/**
 * Slopes, cut into the masses that were already there.
 *
 * Placed against the existing geometry rather than scattered: the mound gets a
 * bank you can run up instead of a stair you must hop, the basin gets a batter
 * down into it, the cliff face gets a scree slope, and the two chimneys get
 * feeder ramps so committing to a vertical route starts with a run-up. The
 * broken bridge gets a collapsed deck at each end — the gap stays exactly as
 * wide as it was, because `npm run check` measures it and the jump is tuned.
 *
 * Every one of these is a surface a firefight can happen ON, which is the
 * difference between terrain and scenery.
 */
const WEST_RAMPS: RampDef[] = [
    // The mound: a long shallow bank onto the west high ground, and a short one
    // off its shoulder back down to the floor.
    { x: 760, y: 1930, w: 400, h: 100, dir: -1, mat: "stone" },
    { x: 90, y: 1930, w: 180, h: 96, dir: 1, mat: "stone" },
    // A long bank from the floor up onto the girder east of the shaft.
    //
    // It used to be a short ramp leaning on the east pier, which worked while
    // the pier was a wall down to the ground. Now that you can walk under the
    // pier, that ramp would have ended in mid-air 76px above the floor — a
    // slope up to nothing. Rebuilt as what it was always standing in for: the
    // run-up onto the mid-tier girder, so the shaft is entered from above at
    // speed rather than from a standing jump at its foot.
    { x: 1430, y: 1836, w: 260, h: 248, dir: -1, mat: "brick" },
    // The settling basin, battered on both faces: down into it from the west
    // floor, and a steeper climb out of it onto the ledges to the east.
    { x: 2870, y: 1930, w: 340, h: 104, dir: 1, mat: "stone" },
    { x: 3620, y: 1899, w: 260, h: 158, dir: -1, mat: "brick" },
    // Scree off the cliff mass — the fast way down, and a hard way up.
    { x: 4280, y: 1908, w: 320, h: 140, dir: 1, mat: "stone" },
    { x: 5205, y: 1908, w: 300, h: 140, dir: -1, mat: "stone" },
    // Run-ups at the foot of each chimney, laid on the ledge rather than
    // through it, so committing to the vertical route starts with a stride.
    { x: 2130, y: 972, w: 200, h: 74, dir: 1, mat: "girder" },
    { x: 4020, y: 892, w: 200, h: 74, dir: 1, mat: "girder" },
    // Up top, a graded span between two catwalk levels: the only place in the
    // roof where you can cross tiers without breaking cover to jump.
    { x: 685, y: 1019, w: 290, h: 60, dir: 1, mat: "catwalk" },
];

// Fifty rats need somewhere to land that is not on top of each other, so
// there is roughly one point per fighter, spread over every tier and
// district. Generated against the platform list and checked for headroom by
// `npm run check`, which is also what stops one quietly ending up inside a
// ledge after the geometry moves.
const WEST_SPAWNS: Vec[] = [
    { x: 100, y: 1870, },
    { x: 450, y: 1731, },
    { x: 180, y: 1558, },
    { x: 700, y: 1409, },
    { x: 1400, y: 1658, },
    { x: 1115, y: 1212, },
    { x: 1300, y: 1120, },
    { x: 1750, y: 1697, },
    { x: 2130, y: 1663, },
    { x: 1700, y: 1420, },
    { x: 2400, y: 1359, },
    { x: 2900, y: 1289, },
    { x: 3050, y: 1830, },
    { x: 3230, y: 1750, },
    { x: 3390, y: 1685, },
    { x: 3300, y: 1379, },
    { x: 3650, y: 1192, },
    { x: 4050, y: 1319, },
    { x: 4300, y: 1655, },
    { x: 4700, y: 1457, },
    { x: 4700, y: 1259, },
    { x: 4750, y: 1592, },
    { x: 400, y: 1019, },
    { x: 950, y: 959, },
    { x: 1500, y: 939, },
    { x: 2100, y: 979, },
    { x: 2700, y: 919, },
    { x: 3300, y: 959, },
    { x: 3900, y: 899, },
    { x: 4500, y: 959, },
    { x: 4930, y: 1039, },
    { x: 800, y: 519, },
    { x: 1400, y: 439, },
    { x: 2000, y: 479, },
    { x: 2700, y: 399, },
    { x: 3400, y: 459, },
    { x: 3980, y: 389, },
    { x: 4700, y: 479, },
    { x: 210, y: 1824, },
    { x: 315, y: 1780, },
    { x: 520, y: 1731, },
    { x: 640, y: 1409, },
    { x: 1340, y: 1658, },
    { x: 3150, y: 1790, },
    { x: 1830, y: 1697, },
    { x: 2340, y: 1359, },
    { x: 2960, y: 1289, },
    { x: 1240, y: 1120, },
    { x: 3140, y: 1750, },
    { x: 3970, y: 1319, },
    { x: 4760, y: 1457, },
    { x: 340, y: 1019, },
    { x: 1020, y: 959, },
    { x: 1420, y: 939, },
    { x: 2000, y: 979, }, // west of the chimney run-up, which now owns 2030+
    { x: 2640, y: 919, },
    { x: 3960, y: 899, },
    { x: 4560, y: 959, },
];

// candidates are WEAPONS indices: 0 pistol, 1 smg, 2 shotgun, 3 rifle,
// 4 sniper, 5 bazooka
const WEST_WEAPONS: WeaponSpawnDef[] = [
    { x: 1115, y: 1222, candidates: [2] }, // shotgun, guarding the shaft
    { x: 1750, y: 1707, candidates: [1, 3] }, // SMG / rifle on the bridge
    { x: 1700, y: 1408, candidates: [2, 1] }, // close quarters in the tunnel
    { x: 3650, y: 1202, candidates: [3] }, // rifle over the basin slot
    { x: 4700, y: 1467, candidates: [3] }, // rifle on the cliff face
    { x: 2700, y: 929, candidates: [3, 4] },
    { x: 3900, y: 909, candidates: [1, 3] },
    { x: 800, y: 529, candidates: [4] }, // sniper, top perch
    { x: 2700, y: 409, candidates: [4] },
    { x: 4700, y: 489, candidates: [5] }, // bazooka, the long walk for it
];

const WEST_PICKUPS: PickupSpawnDef[] = [
    { x: 450, y: 1741, kind: "health" },
    { x: 1400, y: 1670, kind: "grenade" },
    { x: 2130, y: 1675, kind: "health" },
    { x: 3390, y: 1717, kind: "health" },
    { x: 4300, y: 1668, kind: "fuel" },
    { x: 700, y: 1421, kind: "fuel" },
    { x: 2400, y: 1371, kind: "health" },
    { x: 4050, y: 1331, kind: "health" },
    { x: 950, y: 971, kind: "fuel" },
    { x: 3300, y: 971, kind: "grenade" },
    { x: 4930, y: 1051, kind: "fuel" },
    { x: 2325, y: 940, kind: "fuel" }, // bottom of the west chimney
    { x: 4225, y: 920, kind: "grenade" }, // bottom of the east chimney
    { x: 1400, y: 451, kind: "grenade" },
    { x: 3400, y: 471, kind: "health" },
];

// Candidate sites for the single roaming zone — one per region, so wherever
// it reopens, most of the lobby has to travel to reach it.
//
// Roughly double the footprint they had. At 250x110 the live zone was narrower
// than a third of the screen and shorter than two rats standing on each other:
// a contested objective that only fits four bodies is not contested, it is a
// queue, and everyone else stands outside it waiting for the winner. These are
// wide enough that a dozen rats can be inside one at the same time and still be
// fighting each other for it, and tall enough that the tier above the floor
// counts as holding it — which is what makes the jetpack part of the objective
// rather than only part of the travel.
const WEST_ZONES: ZoneDef[] = [
    { x: 450, y: 1660, w: 520, h: 230, label: "The Mound" },
    { x: 1750, y: 1620, w: 540, h: 230, label: "Broken Bridge" },
    { x: 1700, y: 1370, w: 520, h: 190, label: "The Tunnel" },
    { x: 3230, y: 1700, w: 540, h: 215, label: "The Basin" },
    { x: 4700, y: 1400, w: 520, h: 230, label: "Cliff Ledge" },
    { x: 2700, y: 875, w: 540, h: 230, label: "High Span" },
    { x: 4500, y: 915, w: 520, h: 230, label: "East Gantry" },
    { x: 2700, y: 355, w: 540, h: 230, label: "The Perch" },
];

/**
 * Reflect an x about the world centre.
 *
 * Platform x is a centre, so a reflected mass keeps its width and its distance
 * to its neighbours: the gaps survive the fold, which is the whole reason for
 * mirroring rather than re-authoring.
 */
/**
 * The Cistern — the centre of the map, and the one piece of it nobody should
 * ever need directions to.
 *
 * The owner's brief is a piece of ARCHITECTURE in the middle, stacked out of
 * parts, that a player remembers the shape of after a hundred matches. The
 * map had a hole. The world is mirrored about x=5200, so dead centre was the
 * seam — two cliff faces looking at each other across 280px of nothing, which
 * is the least memorable place a fight can happen.
 *
 * So: a great iron tank slung between the two cliff tops, and everything about
 * it is a route.
 *
 *   * Its floor bridges the gap FLUSH with both cliff tops, so the mid tier now
 *     runs continuously from one wing of the map to the other. Before this you
 *     had to fly the seam.
 *   * Its side walls stand on arches, so walking that route means walking in
 *     one door and out the other — through the middle of a room four other
 *     rats are probably fighting over.
 *   * Inside, three plates alternate left and right, each a jump above the
 *     last: a spiral you climb under fire, in a box with two doors.
 *   * The roof is split, leaving a hatch. The only way onto the best perch in
 *     the middle of the map is up through the inside of the tank and out of the
 *     top of it — or a jetpack, and the fuel that costs.
 *
 * It is authored once and NOT mirrored: it sits astride the mirror line, so a
 * reflected copy would land exactly on top of the original.
 */
const CISTERN: PlatformDef[] = [
  // The floor of the tank, flush with the cliff tops it bridges (1622).
  { x: 5200, y: 1634, w: 300, h: 24, mat: "girder" },
  // The side walls, standing clear of that floor so both ends are open.
  { x: 5062, y: 1330, w: 36, h: 400, mat: "brick" },
  { x: 5338, y: 1330, w: 36, h: 400, mat: "brick" },
  // The plates inside, alternating so the climb is a spiral rather than a
  // ladder. 120px apart: a jump, and not a comfortable one.
  { x: 5140, y: 1520, w: 150, h: 20, mat: "catwalk" },
  { x: 5270, y: 1400, w: 150, h: 20, mat: "girder" },
  { x: 5140, y: 1280, w: 150, h: 20, mat: "catwalk" },
  // The roof, in two halves with a 60px hatch between them.
  { x: 5100, y: 1163, w: 140, h: 26, mat: "stone" },
  { x: 5300, y: 1163, w: 140, h: 26, mat: "stone" },
];

const CISTERN_SPAWNS: Vec[] = [
  { x: 5200, y: 1600 },
  { x: 5140, y: 1498 },
  { x: 5270, y: 1378 },
  { x: 5140, y: 1258 },
  { x: 5100, y: 1128 },
];

const CISTERN_WEAPONS: WeaponSpawnDef[] = [
  // On the roof, because the climb to it is the price of it.
  { x: 5300, y: 1140, candidates: [4, 5] },
  // And a shotgun on the tank floor, which is where this ends up being fought.
  { x: 5200, y: 1610, candidates: [2] },
];

const CISTERN_PICKUPS: PickupSpawnDef[] = [
  { x: 5270, y: 1390, kind: "health" },
  { x: 5100, y: 1140, kind: "fuel" },
];

const flip = (x: number) => WORLD.w - x;

/**
 * The east wing wears different materials to the west.
 *
 * A reflected room reads as a reflection mostly through its surfaces, so the
 * masonry, pipework and gantries all swap for something else at the same
 * height. The rule from the west half still holds — you should be able to name
 * your altitude from the texture under your feet — it is just a different set
 * of names on that side of the map.
 */
const RESKIN: Record<PlatformMaterial, PlatformMaterial> = {
  stone: "brick",
  brick: "stone",
  pipe: "girder",
  girder: "pipe",
  catwalk: "catwalk", // the top tier stays open steel; there is no darker read of it
  road: "road", // the floor is the floor on both sides of the map
};

const mirrorPlatforms = (ps: PlatformDef[]): PlatformDef[] =>
  ps.map((p) => ({ ...p, x: flip(p.x), mat: RESKIN[p.mat ?? "stone"] }));

const mirrorPoints = <T extends { x: number }>(ps: T[]): T[] => ps.map((p) => ({ ...p, x: flip(p.x) }));

/** A reflected slope climbs the other way, or the east wing is all downhill. */
const mirrorRamps = (rs: RampDef[]): RampDef[] =>
  rs.map((r) => ({ ...r, x: flip(r.x), dir: (r.dir === 1 ? -1 : 1) as 1 | -1, mat: RESKIN[r.mat ?? "stone"] }));

// Named for the east wing rather than reflected, so the kill feed and the zone
// banner never leave you guessing which end of the map you are being called to.
const EAST_ZONE_LABELS = [
  "The Spoil Heap",
  "Collapsed Span",
  "The Outfall",
  "Sump Two",
  "Quarry Ledge",
  "Far Gantry",
  "East Catwalk",
  "The Eyrie",
];

export const ARENA_SEWER: ArenaDef = {
  id: "sewer_works",
  name: "Sewer Works",
  world: WORLD,
  platforms: [
    // One unbroken floor under both wings. Built here rather than in the west
    // list because it is the only piece that spans the whole world, and a
    // mirrored copy of it would sit exactly on top of the original.
    // Paved, not stone. The ground is the one surface every rat in the match is
    // standing on, and it was drawn in the same material as the ledges above it
    // — so at a glance the floor was just the widest shelf in the room rather
    // than the bottom of the world.
    { x: WORLD.w / 2, y: 1980, w: WORLD.w, h: 40, mat: "road" },
    ...WEST_PLATFORMS,
    ...mirrorPlatforms(WEST_PLATFORMS),
    ...CISTERN,
  ],
  ramps: [...WEST_RAMPS, ...mirrorRamps(WEST_RAMPS)],
  spawnPoints: [...WEST_SPAWNS, ...mirrorPoints(WEST_SPAWNS), ...CISTERN_SPAWNS],
  weaponSpawns: [...WEST_WEAPONS, ...mirrorPoints(WEST_WEAPONS), ...CISTERN_WEAPONS],
  pickups: [...WEST_PICKUPS, ...mirrorPoints(WEST_PICKUPS), ...CISTERN_PICKUPS],
  zones: [
    ...WEST_ZONES,
    ...mirrorPoints(WEST_ZONES).map((z, i) => ({ ...z, label: EAST_ZONE_LABELS[i] ?? z.label })),
    // The middle of the map is a place worth being now, so the roaming zone
    // can open there.
    { x: 5200, y: 1420, w: 320, h: 330, label: "The Cistern" },
  ],
};


// ===========================================================================
// The Yards — daylight, and somewhere to learn.
// ===========================================================================
//
// The free-play map, and it is deliberately the opposite of the Sewer Works in
// every way a player can feel in one glance.
//
// The sewer is an interior: a roof over everything, tiers stacked by material,
// and cover made of the building itself. Somebody who has only ever played it
// reads a RatPool level as corridors. The Yards is a street — open sky, a long
// flat road you can see a long way down, and the cover is a row of houses
// standing in it. You go AROUND things here rather than through them, and the
// high ground is a roof you have to fly onto rather than a gantry that was
// always there.
//
// That difference is doing a job beyond variety. This is the map a new player
// is dropped into, and a street is legible in a way a sewer is not: a house is
// a thing you already know the shape of, so the first time you take cover
// behind one you are not also learning what you are looking at.
//
// The construction is four pieces, and nothing else:
//
//   * HOUSES — a solid mass with a pitched roof of two ramps meeting at the
//     apex. Solid all the way through: these are obstacles, not interiors, and
//     a doorway you can be shot through is a worse fight than a wall you have
//     to commit to going round.
//   * ALLEYS — the gaps between them, 350 to 500px, which is the width the
//     whole map is really made of. Wide enough to fight in, narrow enough that
//     crossing one in front of a rifle is a decision.
//   * YARD FURNITURE — low walls, crates and awnings. Waist-high cover you can
//     shoot over, jump onto, and duck behind, all on the ground floor where
//     most of a forty-rat match actually happens.
//   * THE HIGH ROUTE — balconies over the alleys, two gantries over the middle,
//     and the water tower above everything. Reachable only by jetpack, with a
//     jump gap in the middle of the run, so height costs fuel and commitment
//     rather than being a free vantage point.
//
// Every distance here is checked by `npm run check:level` like the sewer's.

const YARDS_WORLD = { w: 10400, h: 2000 };
/** The surface rats stand on. Everything on the ground is measured from it. */
const GROUND_Y = 1960;

interface HouseSpec {
  x: number;
  w: number;
  h: number;
  mat: PlatformMaterial;
  /** Slate or tin. Purely how the roof is drawn. */
  roofMat: PlatformMaterial;
}

/**
 * The row. Heights alternate on purpose: a street of identical houses is a
 * corridor with a texture on it, and the whole value of this map is that you
 * can tell where you are on it from the skyline.
 */
const YARDS_HOUSES: HouseSpec[] = [
  { x: 620, w: 400, h: 300, mat: "brick", roofMat: "stone" },
  { x: 1420, w: 340, h: 210, mat: "stone", roofMat: "girder" },
  { x: 2260, w: 500, h: 430, mat: "brick", roofMat: "stone" },
  { x: 3080, w: 360, h: 250, mat: "stone", roofMat: "girder" },
  { x: 3960, w: 580, h: 330, mat: "brick", roofMat: "stone" },
  { x: 4820, w: 320, h: 520, mat: "stone", roofMat: "girder" },
  { x: 5700, w: 440, h: 270, mat: "brick", roofMat: "stone" },
  { x: 6560, w: 400, h: 380, mat: "stone", roofMat: "girder" },
  { x: 7440, w: 540, h: 230, mat: "brick", roofMat: "stone" },
  { x: 8300, w: 360, h: 450, mat: "stone", roofMat: "girder" },
  { x: 9180, w: 420, h: 300, mat: "brick", roofMat: "stone" },
  { x: 9900, w: 300, h: 190, mat: "stone", roofMat: "girder" },
];

/** How tall a roof sits on a house of this width. Capped so a wide barn does
 *  not get a spire, and shallow enough that every pitch is walkable. */
const roofRise = (w: number) => Math.min(Math.round(w * 0.22), 110);

const houseBodies = (hs: HouseSpec[]): PlatformDef[] =>
  hs.map((s) => ({ x: s.x, y: GROUND_Y - s.h / 2, w: s.w, h: s.h, mat: s.mat }));

/**
 * The pitch: two ramps meeting at the ridge, the left one climbing right and
 * the right one climbing left. Each one's low end lands on the eaves — which is
 * the house's own top surface — and its high end meets its opposite number, so
 * a rat can run up one side of a roof and down the other.
 */
const houseRoofs = (hs: HouseSpec[]): RampDef[] => {
  const out: RampDef[] = [];
  for (const s of hs) {
    const rise = roofRise(s.w);
    const eaves = GROUND_Y - s.h;
    out.push({ x: s.x - s.w / 4, y: eaves - rise / 2, w: s.w / 2, h: rise, dir: 1, mat: s.roofMat });
    out.push({ x: s.x + s.w / 4, y: eaves - rise / 2, w: s.w / 2, h: rise, dir: -1, mat: s.roofMat });
  }
  return out;
};

/** Waist-high cover on the ground: garden walls and stacked crates. */
const YARD_WALLS: PlatformDef[] = [
  1035, 1800, 2710, 3470, 4455, 6140, 6970, 7915, 8725, 9570,
].map((x) => ({ x, y: GROUND_Y - 50, w: 24, h: 100, mat: "brick" as PlatformMaterial }));

const CRATES: PlatformDef[] = [
  900, 1170, 1680, 1920, 2620, 2820, 3380, 3560, 4360, 4580, 5060, 6020, 6240, 6880, 7060, 7820,
  8020, 8600, 8840, 9480,
  // Stone, not girder: the girder material draws pipe ends, which read as
  // machinery. A yard is stacked blocks and packing cases.
].map((x) => ({ x, y: GROUND_Y - 35, w: 70, h: 70, mat: "stone" as PlatformMaterial }));

/** Porch awnings, bolted to a house and projecting into the alley beside it.
 *  Low enough to stand on from a crate, high enough to walk under. */
const AWNINGS: PlatformDef[] = [1940, 4320, 6290, 8550, 8900].map((x) => ({
  x,
  y: 1830,
  w: 150,
  h: 16,
  mat: "girder" as PlatformMaterial,
}));

/** Balconies over the alleys — the first step of the high route. */
const BALCONIES: PlatformDef[] = [
  { x: 1035, y: 1600, w: 260, h: 18, mat: "catwalk" },
  { x: 2705, y: 1480, w: 300, h: 18, mat: "catwalk" },
  { x: 3465, y: 1560, w: 280, h: 18, mat: "catwalk" },
  { x: 6140, y: 1500, w: 300, h: 18, mat: "catwalk" },
  { x: 6970, y: 1420, w: 260, h: 18, mat: "catwalk" },
  { x: 7915, y: 1560, w: 300, h: 18, mat: "catwalk" },
  { x: 8725, y: 1450, w: 280, h: 18, mat: "catwalk" },
  { x: 9570, y: 1580, w: 260, h: 18, mat: "catwalk" },
];

/**
 * The top of the map: two gantries over the middle of the street with a 200px
 * jump gap between them, and the water tower standing in the gap.
 *
 * The gap is the point. An unbroken run at that height is a sniper's balcony
 * with no cost attached; a break in it means committing fuel in the open, in
 * front of the whole street, to get from one half to the other.
 */
const HIGH_ROUTE: PlatformDef[] = [
  { x: 4530, y: 1240, w: 1200, h: 20, mat: "catwalk" },
  { x: 5930, y: 1240, w: 1200, h: 20, mat: "catwalk" },
  { x: 5230, y: 1530, w: 64, h: 860, mat: "girder" }, // the tower's legs
  { x: 5230, y: 1080, w: 240, h: 44, mat: "girder" }, // and its tank
];

const YARDS_SPAWNS: Vec[] = [
  // the street
  { x: 200, y: 1955 },
  { x: 320, y: 1955 },
  { x: 980, y: 1955 },
  { x: 1100, y: 1955 },
  { x: 1760, y: 1955 },
  { x: 1870, y: 1955 },
  { x: 2740, y: 1955 },
  { x: 2880, y: 1955 },
  { x: 3300, y: 1955 },
  { x: 3620, y: 1955 },
  { x: 4300, y: 1955 },
  { x: 4640, y: 1955 },
  { x: 5005, y: 1955 },
  { x: 5400, y: 1955 },
  { x: 5950, y: 1955 },
  { x: 6320, y: 1955 },
  { x: 6800, y: 1955 },
  { x: 7140, y: 1955 },
  { x: 7760, y: 1955 },
  { x: 8090, y: 1955 },
  { x: 8520, y: 1955 },
  { x: 8930, y: 1955 },
  { x: 9420, y: 1955 },
  { x: 9700, y: 1955 },
  { x: 10150, y: 1955 },
  { x: 10300, y: 1955 },
  // the balconies
  { x: 1035, y: 1586 },
  { x: 2705, y: 1466 },
  { x: 3465, y: 1546 },
  { x: 6140, y: 1486 },
  { x: 6970, y: 1406 },
  { x: 7915, y: 1546 },
  { x: 8725, y: 1436 },
  { x: 9570, y: 1566 },
  // the high route
  { x: 4300, y: 1225 },
  { x: 4900, y: 1225 },
  { x: 5600, y: 1225 },
  { x: 6200, y: 1225 },
  { x: 5230, y: 1053 },
];

// Long sightlines get the long guns; the alleys get what you want in an alley.
const YARDS_WEAPONS: WeaponSpawnDef[] = [
  { x: 980, y: 1920, candidates: [1, 2] },
  { x: 1760, y: 1920, candidates: [2, 3] },
  { x: 2740, y: 1920, candidates: [1, 6] },
  { x: 3300, y: 1920, candidates: [2, 3] },
  { x: 4300, y: 1920, candidates: [3, 5] },
  { x: 5005, y: 1920, candidates: [1, 2] },
  { x: 5400, y: 1920, candidates: [2, 6] },
  { x: 6320, y: 1920, candidates: [1, 3] },
  { x: 7140, y: 1920, candidates: [2, 3] },
  { x: 8090, y: 1920, candidates: [1, 6] },
  { x: 8930, y: 1920, candidates: [2, 5] },
  { x: 9700, y: 1920, candidates: [1, 3] },
  // up top, where a rifle earns its range
  { x: 2705, y: 1450, candidates: [4, 3] },
  { x: 6970, y: 1390, candidates: [4, 3] },
  { x: 8725, y: 1420, candidates: [4, 5] },
  { x: 4530, y: 1210, candidates: [4] },
  { x: 5930, y: 1210, candidates: [4] },
  { x: 5230, y: 1035, candidates: [4, 5] },
];

const YARDS_PICKUPS: PickupSpawnDef[] = [
  { x: 1100, y: 1920, kind: "health" },
  { x: 1870, y: 1920, kind: "grenade" },
  { x: 2880, y: 1920, kind: "fuel" },
  { x: 3620, y: 1920, kind: "health" },
  { x: 4640, y: 1920, kind: "grenade" },
  { x: 5950, y: 1920, kind: "fuel" },
  { x: 6800, y: 1920, kind: "health" },
  { x: 7760, y: 1920, kind: "grenade" },
  { x: 8520, y: 1920, kind: "fuel" },
  { x: 9420, y: 1920, kind: "health" },
  { x: 10150, y: 1920, kind: "grenade" },
  { x: 320, y: 1920, kind: "fuel" },
  { x: 1035, y: 1570, kind: "fuel" },
  { x: 3465, y: 1530, kind: "health" },
  { x: 6140, y: 1470, kind: "fuel" },
  { x: 7915, y: 1530, kind: "grenade" },
  { x: 9570, y: 1550, kind: "health" },
  { x: 4900, y: 1195, kind: "fuel" },
  { x: 5600, y: 1195, kind: "fuel" },
];

const YARDS_ZONES: ZoneDef[] = [
  { x: 1035, y: 1830, w: 320, h: 180, label: "Front Yards" },
  { x: 2705, y: 1840, w: 340, h: 180, label: "Chapel Row" },
  { x: 3465, y: 1500, w: 300, h: 140, label: "The Washing Line" },
  { x: 4455, y: 1830, w: 340, h: 180, label: "Barn Side" },
  { x: 5060, y: 1700, w: 300, h: 180, label: "The Water Tower" },
  { x: 6140, y: 1820, w: 340, h: 180, label: "Market Lane" },
  { x: 7915, y: 1820, w: 340, h: 180, label: "The Back Alleys" },
  { x: 5930, y: 1170, w: 360, h: 120, label: "The Gantry" },
  { x: 9570, y: 1820, w: 320, h: 180, label: "The Far Gate" },
];

/**
 * The free-play arena. Same forty rats, same weapons, no stake on any of it.
 */
export const ARENA_YARDS: ArenaDef = {
  id: "the_yards",
  name: "The Yards",
  world: YARDS_WORLD,
  platforms: [
    // The road, running the whole length under everything else.
    { x: YARDS_WORLD.w / 2, y: 1980, w: YARDS_WORLD.w, h: 40, mat: "road" },
    ...houseBodies(YARDS_HOUSES),
    ...YARD_WALLS,
    ...CRATES,
    ...AWNINGS,
    ...BALCONIES,
    ...HIGH_ROUTE,
  ],
  ramps: houseRoofs(YARDS_HOUSES),
  spawnPoints: YARDS_SPAWNS,
  weaponSpawns: YARDS_WEAPONS,
  pickups: YARDS_PICKUPS,
  zones: YARDS_ZONES,
};
