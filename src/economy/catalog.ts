import type { Loadout, StoreCategory, StoreItem } from "@/state/types";
import { WEAPONS } from "@/arena/shared";
import { STORE_PRICES } from "./prices";

/**
 * The shop's stock: six weapons, and nothing else.
 *
 * Two rules, and the second one is the important one.
 *
 * *The pistol is free, forever.* A rat that never spends a cent is armed, is
 * playable, and can win a pool. Nothing bought here is a requirement.
 *
 * *Nothing sold here is an advantage in every fight.* The store used to sell
 * armour, boots, a bigger fuel tank and throwables, and every one of them was a
 * flat stat: a plate carrier soaked 9% of all incoming damage, runner treads
 * made you 8% faster everywhere. In a game where the pot is real money that is
 * a player buying a better chance of being paid, which is the one thing this
 * game cannot be. They are gone.
 *
 * Weapons are a different kind of purchase. Every one of them has a range it is
 * useless outside of, a magazine that runs dry, and a reload you can be killed
 * during — a sniper is helpless in a corridor and a shotgun cannot reach across
 * the map. Buying one is choosing how you want to fight, not buying the fight.
 *
 * Prices run $0.10 to $2.00 in USDC. The order is the owner's, and it is not
 * the order raw damage would give you: cutlass, then bazooka, then sniper, then
 * shotgun, with the SMG and the rifle below all four.
 *
 * That reads oddly next to the stat bars until you notice what is actually
 * being priced, which is how much of the fight a weapon decides. The cutlass
 * kills in one strike, from any health, through any armour, and costs its owner
 * nothing per swing — the price is the counterweight to the only guaranteed
 * kill in the game. The launcher takes ground rather than rats. The sniper
 * takes the ends of the map. The shotgun only ever decides the room it is
 * standing in, and the rifle and SMG decide nothing on their own at all.
 *
 * The whole ladder still costs $6.20 — deliberately less than one entry into
 * the $10 pool, so the arsenal is something a player finishes owning rather than
 * an endless drip.
 */

/**
 * How a weapon's card fills its three bars.
 *
 * Read off the live {@link WEAPONS} table rather than typed in beside it. Hand-
 * written numbers here would be a second source of truth about lethality, and
 * the first time somebody rebalanced a gun the store would start advertising the
 * old one.
 */
function bars(i: number): { dmg: number; rof: number; range: number } {
  const w = WEAPONS[i];
  const perPull = w.kind === "MELEE" ? w.meleeDamage : w.damage * w.pellets + (w.splashDamage ?? 0);

  // DMG is SUSTAINED damage per second — a full magazine's worth divided by the
  // time to empty it AND reload it. Damage per trigger pull was the obvious
  // choice and the wrong one: it drew the SMG's bar at four percent of the
  // rocket's, when in a real fight the SMG puts out half again what the rocket
  // does. A player reading these cards is choosing how to spend money on a
  // weapon they cannot try first, so the bar has to answer "how fast does this
  // take a rat down", not "how big is one number in the table".
  const emptyIn = w.magazine > 0 ? w.magazine / w.fireRate : 1 / w.fireRate;
  const shots = w.magazine > 0 ? w.magazine : 1;
  const dps = (perPull * shots) / (emptyIn + w.reload);

  return {
    dmg: Math.round(Math.min(100, (dps / 120) * 100)),
    rof: Math.round(Math.min(100, (w.fireRate / 10) * 100)),
    range: Math.round(Math.min(100, (w.range / 1500) * 100)),
  };
}

// Index into WEAPONS. Named so a reordered table is a compile error rather than
// a store that silently sells the wrong gun.
const W_PISTOL = 0;
const W_SMG = 1;
const W_SHOTGUN = 2;
const W_RIFLE = 3;
const W_SNIPER = 4;
const W_ROCKET = 5;
const W_CUTLASS = 6;

export const CATALOG: StoreItem[] = [
  {
    id: "w_pistol",
    name: WEAPONS[W_PISTOL].name,
    category: "weapon",
    price: STORE_PRICES.w_pistol,
    blurb: "Standard issue. Free, forever, and still kills.",
    stats: bars(W_PISTOL),
    icon: "pistol",
    weaponKind: "PISTOL",
  },
  {
    id: "w_smg",
    name: WEAPONS[W_SMG].name,
    category: "weapon",
    price: STORE_PRICES.w_smg,
    blurb: "Eighty in the clip and 500 behind it. The gun you can afford to miss with.",
    stats: bars(W_SMG),
    icon: "smg",
    weaponKind: "SMG",
  },
  {
    id: "w_rifle",
    name: WEAPONS[W_RIFLE].name,
    category: "weapon",
    price: STORE_PRICES.w_rifle,
    blurb: "Seventy rounds, eight hundred pixels of reach, no weight penalty. The honest one.",
    stats: bars(W_RIFLE),
    icon: "rifle",
    weaponKind: "RIFLE",
  },
  {
    id: "w_shotgun",
    name: WEAPONS[W_SHOTGUN].name,
    category: "weapon",
    price: STORE_PRICES.w_shotgun,
    blurb: "Six pellets at once. Two shots up close, three if you hang back — so don't.",
    stats: bars(W_SHOTGUN),
    icon: "shotgun",
    weaponKind: "SHOTGUN",
  },
  {
    id: "w_sniper",
    name: WEAPONS[W_SNIPER].name,
    category: "weapon",
    price: STORE_PRICES.w_sniper,
    blurb: "Seventy-five across the whole map. Finishes anyone already bleeding.",
    stats: bars(W_SNIPER),
    icon: "sniper",
    weaponKind: "SNIPER",
  },
  {
    id: "w_rocket",
    name: WEAPONS[W_ROCKET].name,
    category: "weapon",
    price: STORE_PRICES.w_rocket,
    blurb: "Six in the tube. Everything inside the blast goes with the rat you aimed at.",
    stats: bars(W_ROCKET),
    icon: "rocket",
    weaponKind: "ROCKET",
  },
  {
    id: "w_cutlass",
    name: WEAPONS[W_CUTLASS].name,
    category: "weapon",
    price: STORE_PRICES.w_cutlass,
    blurb: "One strike, one rat — if you can get close enough to swing it.",
    stats: bars(W_CUTLASS),
    icon: "melee",
    weaponKind: "MELEE",
  },
];

export const CATEGORY_LABEL: Record<StoreCategory, string> = {
  weapon: "Weapons",
};

export const CATEGORY_ORDER: StoreCategory[] = ["weapon"];

/** Everything priced at zero — what a brand-new account already owns. */
export const FREE_ITEM_IDS = CATALOG.filter((i) => i.price === 0).map((i) => i.id);

export function itemById(id: string | undefined): StoreItem | undefined {
  return id ? CATALOG.find((i) => i.id === id) : undefined;
}

/** The WEAPONS index a store item equips, or -1 if it is not a weapon. */
export function weaponIndexOf(id: string): number {
  const kind = itemById(id)?.weaponKind;
  return kind ? WEAPONS.findIndex((w) => w.kind === kind) : -1;
}

/**
 * What a loadout means in drawing terms: which weapon the rat holds, and which
 * items it wears.
 *
 * `worn` survives the store's reduction to weapons because the rig still takes
 * a set of worn ids and nothing but an empty set is passed to it now. It is a
 * hook for free cosmetics later, not a place stats can come back in — the
 * arena reads no bonuses off it at all any more.
 */
export function figureLoadout(loadout: Loadout): { weapon: number; worn: string[] } {
  const kind = itemById(selectedWeapons(loadout)[0])?.weaponKind ?? "PISTOL";
  return {
    weapon: Math.max(0, WEAPONS.findIndex((w) => w.kind === kind)),
    worn: [],
  };
}

/**
 * The chosen combat slots, never the player's entire owned collection.
 */
export function ownedArsenal(loadout: Loadout): number[] {
  return selectedWeapons(loadout).map(weaponIndexOf);
}

/** Legacy saves keep their equipped weapon and one owned backup. New saves
 * respect an explicitly empty second slot; the free pistol is a safe fallback. */
export function selectedWeapons(loadout: Loadout): string[] {
  const owned = new Set([...FREE_ITEM_IDS, ...loadout.owned]);
  const candidates = Array.isArray(loadout.weapons) ? loadout.weapons
    : [loadout.equipped.weapon, ...FREE_ITEM_IDS, ...loadout.owned];
  const chosen = [...new Set(candidates)].filter((id): id is string => typeof id === "string" && owned.has(id) && weaponIndexOf(id) >= 0).slice(0, 2);
  return chosen.length ? chosen : [FREE_ITEM_IDS[0]];
}

export function normalizeLoadout(loadout: Loadout): Loadout {
  const owned = [...new Set([...FREE_ITEM_IDS, ...loadout.owned])].filter(id => !!itemById(id));
  const weapons = selectedWeapons({ ...loadout, owned });
  return { owned, weapons, equipped: { weapon: weapons[0] } };
}

/** Choosing a weapon already in the other slot swaps the pair. */
export function chooseWeapon(loadout: Loadout, slot: 0 | 1, id: string): Loadout {
  const current = normalizeLoadout(loadout);
  if (!id && slot === 1) return normalizeLoadout({ ...current, weapons: current.weapons!.slice(0, 1) });
  if (!current.owned.includes(id) || weaponIndexOf(id) < 0) return current;
  const weapons = [...current.weapons!];
  const other = slot === 0 ? 1 : 0;
  if (weapons[other] === id) {
    const replaced = weapons[slot];
    weapons[slot] = id;
    if (replaced) weapons[other] = replaced;
    else weapons.splice(other, 1);
  } else weapons[slot] = id;
  return normalizeLoadout({ ...current, weapons });
}
