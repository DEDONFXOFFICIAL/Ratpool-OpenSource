import type { BodyFrame, Character, CharacterTraits, Gender } from "./types";

export interface TraitOption {
  id: string;
  label: string;
  value: string;
}

export interface TraitCategory {
  key: keyof CharacterTraits;
  label: string;
  options: TraitOption[];
}

const opt = (id: string, label: string, value: string): TraitOption => ({ id, label, value });

/** Saved IDs select procedural proportions in both camera views. */
export const BODY_FRAMES: TraitOption[] = [
  opt("slim", "Wire", "slim"),
  opt("fit", "Runner", "fit"),
  opt("thick", "Bruiser", "thick"),
  opt("fat", "Heavy", "fat"),
];

// Fur is re-tinted onto the artwork, so these can go light OR dark.
export const FUR_COLORS: TraitOption[] = [
  opt("grey", "Ash Grey", "#8d877c"),
  opt("brown", "Sewer Brown", "#7d5c40"),
  opt("black", "Midnight", "#4a4540"),
  opt("albino", "Albino", "#efe9dc"),
  opt("rust", "Rust", "#a8543a"),
  opt("gold", "Gutter Gold", "#c8913f"),
  opt("toxic", "Toxic Green", "#7c8a4a"),
  opt("blue", "Steel Blue", "#5f7288"),
  opt("chalk", "Chalk", "#bcb8ad"),
  opt("clay", "Clay", "#a17861"),
  opt("moss", "Moss", "#59664d"),
  opt("slate", "Slate", "#626674"),
];

export const CHEST_COLORS: TraitOption[] = [
  opt("cream", "Cream", "#e6dcc4"),
  opt("bone", "Bone", "#d4c9ad"),
  opt("ash", "Ash", "#aaa69b"),
  opt("sand", "Sand", "#c9af82"),
  opt("soot", "Soot", "#514b45"),
  opt("rust", "Rust", "#ad7050"),
  opt("gold", "Gold", "#dab453"),
  opt("snow", "Snow", "#f5f0e7"),
  opt("moss", "Moss", "#8a956a"),
  opt("slate", "Slate", "#87939f"),
];

export const SKIN_COLORS: TraitOption[] = [
  opt("pink", "Pink", "#e8a0a0"),
  opt("rose", "Rose", "#c87c88"),
  opt("peach", "Peach", "#eab393"),
  opt("grey", "Grey", "#a39b9c"),
  opt("charcoal", "Charcoal", "#595153"),
  opt("tan", "Tan", "#ba9275"),
  opt("lilac", "Lilac", "#bb9bc8"),
  opt("coral", "Coral", "#e18278"),
  opt("pale", "Pale", "#f0cebd"),
  opt("black", "Black", "#342b30"),
];

export const EYE_COLORS: TraitOption[] = [
  opt("black", "Black", "#1b1714"),
  opt("amber", "Amber", "#d38c26"),
  opt("red", "Blood Red", "#b62d22"),
  opt("green", "Sewer Green", "#4f9a45"),
  opt("blue", "Ice Blue", "#4a8fc0"),
  opt("violet", "Violet", "#8a5bbf"),
];

export const HAIR_COLORS: TraitOption[] = [
  opt("black", "Black", "#241f1b"),
  opt("brown", "Brown", "#6b4a2e"),
  opt("blonde", "Blonde", "#c9a75a"),
  opt("red", "Ginger", "#a9502a"),
  opt("white", "Bleached", "#ddd6c8"),
  opt("green", "Toxic", "#6f9a45"),
  opt("copper", "Copper", "#c07948"),
  opt("plum", "Bruise", "#76506f"),
];

export const MOUSTACHES: TraitOption[] = [
  opt("none", "Clean Shaven", "none"),
  opt("pencil", "Pencil", "pencil"),
  opt("walrus", "Walrus", "walrus"),
  opt("handlebar", "Handlebar", "handlebar"),
  opt("fork", "Fork", "fork"),
  opt("tuft", "Chin Tuft", "tuft"),
  opt("chops", "Mutton Chops", "chops"),
];

export const HAIRSTYLES: TraitOption[] = [
  opt("none", "Bald", "none"),
  opt("mohawk", "Mohawk", "mohawk"),
  opt("spikes", "Spikes", "spikes"),
  opt("topknot", "Topknot", "topknot"),
  opt("quiff", "Quiff", "quiff"),
  opt("bristles", "Bristles", "bristles"),
  opt("split", "Split Hawk", "split"),
  opt("slick", "Slickback", "slick"),
  opt("dreads", "Dreads", "dreads"),
  opt("sweep", "Side Sweep", "sweep"),
];

export const OUTFITS: TraitOption[] = [
  opt("olive", "Plate Carrier", "olive"),
  opt("scrap", "Scrap Vest", "scrap"),
  opt("boiler", "Boiler Suit", "boiler"),
  opt("cropped", "Cropped Jacket", "cropped"),
  opt("longcoat", "Leather Coat", "longcoat"),
  opt("harness", "Harness", "harness"),
  opt("tank", "Black Tank", "tank"),
  opt("quilted", "Puffer Vest", "quilted"),
  opt("utility", "Utility Vest", "utility"),
];

export const TROUSERS: TraitOption[] = [
  opt("cargo", "Cargos", "cargo"),
  opt("denim", "Jeans", "denim"),
  opt("shorts", "Cargo Shorts", "shorts"),
  opt("knees", "Combat Trousers", "knees"),
  opt("track", "Track Pants", "track"),
  opt("wraps", "Wrapped Legs", "wraps"),
  opt("utility", "Utility Trousers", "utility"),
];

export const GLASSES: TraitOption[] = [
  opt("none", "None", "none"),
  opt("goggles", "Goggles", "goggles"),
  opt("shades", "Shades", "shades"),
  opt("round", "Round Specs", "round"),
  opt("welding", "Welding Goggles", "welding"),
  opt("visor", "Visor", "visor"),
  opt("patch", "Eyepatch", "patch"),
];

export const FOOTWEAR: TraitOption[] = [
  opt("bare", "Barefoot", "bare"),
  opt("sandals", "Sandals", "sandals"),
  opt("boots", "Combat Boots", "boots"),
  opt("work", "Work Boots", "work"),
  opt("high", "High-Tops", "high"),
  opt("wraps", "Foot Wraps", "wraps"),
  opt("trainers", "Trainers", "trainers"),
];

export const HEADWEAR: TraitOption[] = [
  opt("none", "Bare Head", "none"),
  opt("helmet", "Combat Helmet", "helmet"),
  opt("cap", "Cap", "cap"),
  opt("beanie", "Beanie", "beanie"),
  opt("bandana", "Bandana", "bandana"),
];

export const NECKWEAR: TraitOption[] = [
  opt("none", "Bare Neck", "none"),
  opt("scarf", "Red Scarf", "scarf"),
  opt("chain", "Gold Chain", "chain"),
  opt("bandana", "Blue Bandana", "bandana"),
];

export const GENDERS: TraitOption[] = [
  opt("male", "Male", "male"),
  opt("female", "Female", "female"),
];

// Every offered shape has a shared art definition and renders in both rigs.
// Gender is deliberately absent: a choice with no drawn effect is a dead option.
/**
 * What has drawn art, per slot (art/parts + art/front). Only these are offered and
 * randomised; the other options come back as their drawings land. The first value of
 * a required slot is what a rat wears when a saved choice has no art.
 */
export const DRAWN: Record<"headwear" | "neckwear" | "outfit" | "trousers" | "footwear" | "hairstyle" | "moustache" | "glasses", string[]> = {
  hairstyle: ["none", "quiff", "spikes"],
  // Handlebar and walrus are drawn (art/*/cut-face-handlebar, -walrus) but held
  // back: in the side view they sit on the nose tip and read as a coloured
  // nose at match size. Offered again once the side drawings sit on the lip.
  moustache: ["none"],
  glasses: ["none", "round", "shades"],
  headwear: ["none", "helmet", "beanie", "cap"],
  neckwear: ["none", "scarf", "chain", "bandana"],
  outfit: ["olive", "quilted", "tank", "longcoat", "utility"],
  trousers: ["knees", "denim", "shorts", "track", "utility"],
  footwear: ["boots", "high", "work", "wraps", "trainers"],
};
/**
 * Rats saved before the drawn rat went out (2026-09-29) are built once more:
 * most of the old 3D wardrobe has no drawing, and the owner wants every
 * returning player to set up the new rat and, if they like, a new name. Until
 * they do, the hub offers only Create Your Rat, as it does a new player.
 */
export const DRAWN_RAT_SINCE = Date.parse("2026-09-29T16:30:00Z");

/** A rat that is locked in and was made with the drawn wardrobe. */
export function ratIsCurrent(c: Character | null | undefined): c is Character {
  return !!c?.lockedAt && c.lockedAt >= DRAWN_RAT_SINCE;
}

/**
 * A saved rat's look carried into Build Your Rat: its colours kept, and any
 * piece of gear with no drawing swapped for the default one.
 */
export function drawnTraits(t: CharacterTraits): CharacterTraits {
  const fallback = defaultTraits();
  const out: CharacterTraits = { ...fallback, ...t };
  // Old randomization stored invisible procedural face choices. Keep the look
  // the player actually saw until they choose drawn face items in the builder.
  if (t.faceArt !== 1) {
    out.hairstyle = out.moustache = out.glasses = "none";
  }
  out.faceArt = 1;
  for (const slot of Object.keys(DRAWN) as (keyof typeof DRAWN)[]) {
    const value = out[slot];
    if (!value || !DRAWN[slot].includes(value)) out[slot] = fallback[slot] as string;
  }
  return out;
}

/** Every rat wears a top, trousers and shoes. */
const REQUIRED = ["outfit", "trousers", "footwear"] as const;

/** Ready-made looks, one per drawn outfit set. */
export const SETS: { label: string; traits: Partial<CharacterTraits> }[] = [
  { label: "Soldier", traits: { headwear: "helmet", neckwear: "scarf", outfit: "olive", trousers: "knees", footwear: "boots" } },
  { label: "Street", traits: { headwear: "beanie", neckwear: "chain", outfit: "quilted", trousers: "denim", footwear: "high" } },
  { label: "Worker", traits: { headwear: "cap", neckwear: "bandana", outfit: "tank", trousers: "shorts", footwear: "work" } },
  { label: "Drifter", traits: { headwear: "none", neckwear: "none", outfit: "longcoat", trousers: "track", footwear: "wraps" } },
  { label: "Courier", traits: { headwear: "none", neckwear: "none", outfit: "utility", trousers: "utility", footwear: "trainers" } },
];

const drawnOnly = (key: keyof typeof DRAWN, options: TraitOption[]) =>
  options.filter(o => DRAWN[key].includes(o.value));

export const CATEGORIES: TraitCategory[] = [
  // Eye colour and body frame return when both drawings support them.
  { key: "furColor", label: "Fur Color", options: FUR_COLORS },
  { key: "chestColor", label: "Chest Color", options: CHEST_COLORS },
  { key: "skinColor", label: "Skin Color", options: SKIN_COLORS },
  { key: "hairstyle", label: "Hair", options: drawnOnly("hairstyle", HAIRSTYLES) },
  { key: "hairColor", label: "Hair Color", options: HAIR_COLORS },
  { key: "glasses", label: "Glasses", options: drawnOnly("glasses", GLASSES) },
  { key: "headwear", label: "Headwear", options: drawnOnly("headwear", HEADWEAR) },
  { key: "neckwear", label: "Neckwear", options: drawnOnly("neckwear", NECKWEAR) },
  { key: "outfit", label: "Outfit", options: drawnOnly("outfit", OUTFITS) },
  { key: "trousers", label: "Trousers", options: drawnOnly("trousers", TROUSERS) },
  { key: "footwear", label: "Footwear", options: drawnOnly("footwear", FOOTWEAR) },
];

/** Selectable configurations; occluded eyes and bald hair dyes can look alike. */
export const TOTAL_COMBINATIONS = CATEGORIES.reduce((n, c) => n * c.options.length, 1);

export function randomTraits(): CharacterTraits {
  const pick = (a: TraitOption[]) => a[Math.floor(Math.random() * a.length)].value;
  return {
    faceArt: 1,
    bodyFrame: pick(BODY_FRAMES) as BodyFrame,
    furColor: pick(FUR_COLORS),
    chestColor: pick(CHEST_COLORS),
    skinColor: pick(SKIN_COLORS),
    eyeColor: pick(EYE_COLORS),
    hairstyle: pick(drawnOnly("hairstyle", HAIRSTYLES)),
    hairColor: pick(HAIR_COLORS),
    moustache: pick(drawnOnly("moustache", MOUSTACHES)),
    gender: pick(GENDERS) as Gender,
    outfit: pick(drawnOnly("outfit", OUTFITS)),
    trousers: pick(drawnOnly("trousers", TROUSERS)),
    glasses: pick(drawnOnly("glasses", GLASSES)),
    footwear: pick(drawnOnly("footwear", FOOTWEAR)),
    headwear: pick(drawnOnly("headwear", HEADWEAR)),
    neckwear: pick(drawnOnly("neckwear", NECKWEAR)),
  };
}

export function defaultTraits(): CharacterTraits {
  return {
    faceArt: 1,
    bodyFrame: "fit",
    furColor: FUR_COLORS[0].value,
    chestColor: "#e6dcc4",
    skinColor: "#e8a0a0",
    eyeColor: EYE_COLORS.find(option => option.id === "red")!.value,
    hairstyle: HAIRSTYLES[0].value,
    hairColor: HAIR_COLORS[0].value,
    moustache: MOUSTACHES[0].value,
    gender: "male",
    outfit: OUTFITS[0].value,
    trousers: "knees",
    glasses: GLASSES[0].value,
    footwear: "boots",
    headwear: "helmet",
    neckwear: "scarf",
  };
}

/**
 * The gear a rat wears, as "slot.value" keys that name the art: `Gear.<slot>.<value>`
 * meshes in the 3D model and `<part>--<slot>.<value>.png` layers in the 2D parts.
 * Saves from before the gear art stored the plate carrier as its colour.
 */
export function gearKeys(t: CharacterTraits): string[] {
  const legacy: Record<string, string> = { "#4a4a2e": "olive" };
  const worn: [string, string | undefined][] = [
    ["outfit", t.outfit], ["trousers", t.trousers], ["footwear", t.footwear],
    ["headwear", t.headwear], ["neckwear", t.neckwear], ["glasses", t.glasses],
    ["hairstyle", t.hairstyle], ["moustache", t.moustache],
  ];
  return worn
    .filter(([slot]) => t.faceArt === 1 || !["hairstyle", "moustache", "glasses"].includes(slot))
    .map(([slot, value]): [string, string] => [slot, ((value && Object.prototype.hasOwnProperty.call(legacy, value) ? legacy[value] : value) ?? "none").toLowerCase()])
    // a saved choice without drawn art: required slots fall back to the first drawn item
    .map(([slot, value]): [string, string] => {
      const drawn = (DRAWN as Record<string, string[]>)[slot];
      if (!drawn || drawn.includes(value)) return [slot, value];
      return [slot, (REQUIRED as readonly string[]).includes(slot) ? drawn[0] : "none"];
    })
    .map(([slot, value]) => `${slot}.${value}`)
    .filter(key => !/\.(none|bare)$/.test(key));
}
