// Core domain types for RatPool.

import type { IconName } from "./iconNames";

export type Screen =
  | "landing"
  | "wallet"
  | "terms"
  | "modeselect"
  | "hub"
  | "character"
  | "lobby"
  | "arena"
  | "results"
  | "profile"
  | "store"
  | "settings"
  | "leaderboard"
  | "guide"
  | "freequeue";

/**
 * What kind of match the arena is about to run.
 *
 * The arena used to be one thing — a staked match in the sewer — and every
 * decision inside it could assume a receipt, a pool and a price tier. Free play
 * has none of those and the tutorial has none of them plus training dummies, so
 * the mode has to be a value the arena reads rather than a guess it makes from
 * whether a receipt happens to be lying around.
 *
 *   * "pool"     — the paid match. A stake, a pool, a payout.
 *   * "free"     — the Yards. Forty rats, no money anywhere near it.
 *   * "tutorial" — the Yards with dummies and a coach, for a first-timer.
 */
export type MatchMode = "pool" | "free" | "tutorial";

// --- Character (locked permanently after creation, per GDD §3) ---
export type Gender = "male" | "female";

/** Physique the player picks in the creator; each selects procedural proportions. */
export type BodyFrame = "slim" | "fit" | "thick" | "fat";

export const BODY_FRAME_IDS: BodyFrame[] = ["slim", "fit", "thick", "fat"];

export interface CharacterTraits {
  gender: Gender;
  bodyFrame: BodyFrame; // saved ID, shared by portrait and arena
  furColor: string; // hex — re-tinted onto the artwork's fur mask
  chestColor?: string; // hex; legacy default #e6dcc4
  skinColor?: string; // hex; legacy default #e8a0a0
  eyeColor: string; // hex — iris colour drawn over the artwork's eyes
  hairstyle: string;
  hairColor: string; // hex
  moustache: string;
  /** Face items were chosen after their drawn layers shipped; absent in old saves. */
  faceArt?: 1;
  outfit: string; // named cut or legacy hex; locked characters keep their values
  trousers: string; // named cut or legacy hex
  glasses: string;
  footwear: string;
  headwear?: string; // legacy default "none"
  neckwear?: string; // legacy default "none"
}

export interface Character {
  traits: CharacterTraits;
  displayName: string;
  lockedAt: number | null; // epoch ms once locked; null while editing
}

// --- Price tiers (owner 2026-11-24: 1, 10, 20 and 50 USDC) ---
export interface PriceTier {
  id: string;
  entry: number; // USDC
  /**
   * The stake as text — the amount alone, with no currency symbol on it.
   *
   * There is no dollar sign anywhere in this game any more. The pool is USDC,
   * and a `$` in front of the number is a small untruth that the one screen
   * where money is actually committed cannot afford: it invites the reading
   * that a balance is dollars in an account somewhere. Every place this is
   * rendered either sets the USDC mark beside it or writes "USDC" after it.
   */
  label: string;
  /** The room this pool is fought in. Named here rather than in the arena's
   *  palette table so the lobby can say where you are going without dragging
   *  Phaser into the menu bundle — the backdrop reads the name back from here. */
  room: string;
  /** One-line character of the room, for the lobby card. */
  blurb: string;
  /** The room's signature colour, as CSS. The arena's full palette lives in
   *  `backdrop.ts`; this is the single hue the menus borrow from it so a pool
   *  looks like the place it drops you into. */
  tint: string;
}

export const PRICE_TIERS: PriceTier[] = [
  { id: "t1", entry: 1, label: "1", room: "The Drain", blurb: "Cold violet runoff. Where every rat starts.", tint: "#8fa6d8" },
  { id: "t2", entry: 10, label: "10", room: "Sewer Works", blurb: "Weathered brick, moss and rust. The classic.", tint: "#e8b877" },
  { id: "t3", entry: 20, label: "20", room: "The Furnace", blurb: "Rust, embers and amber light. It runs hot.", tint: "#f0a860" },
  { id: "t4", entry: 50, label: "50", room: "The Vault", blurb: "Black stone and gold. Cold, and expensive.", tint: "#f0cd6e" },
];

// Current game capacity is 2-40 paid players; the escrow retains its 50-seat cap.
// The room worker uses the same floor through MIN_POOL_PLAYERS.
export const MIN_PLAYERS = 2;
// Forty, not fifty. A smaller pool is a bigger share each and a room you can
// actually find a fight in; MAX_FIGHTERS in the arena moves with it, because the
// board must never show fewer names than the pool collected stakes from.
export const MAX_PLAYERS = 40;
/**
 * The platform's cut of a pool: 10%, with no cash referral deduction. The
 * escrow's config holds the real figure and pins it into each match when the
 * match is opened; the real game reads it on start (ChainEconomy) so the
 * lobby shows what the program pays. This value is the demo's, and the
 * fallback.
 */
export let PLATFORM_FEE = 0.1;
/** The escrow's fee setting, in basis points, as read from its config. */
export function setPlatformFee(bps: number): void {
  if (Number.isInteger(bps) && bps >= 0 && bps <= 2_000) PLATFORM_FEE = bps / 10_000;
}

// --- Match / results ---
export interface RankedPlayer {
  rank: number;
  name: string;
  isSelf: boolean;
  kills: number;
  score: number;
  payout: number; // USDC (0 if outside paid ranks)
  traits?: CharacterTraits; // so results can show the rat that actually placed
  /** The staker's wallet, when this rat is a real one. Bots have none. */
  wallet?: string;
}

export interface MatchResult {
  draw?: "pending" | "refunded";
  /** A scored room returned every entry after payout expired. */
  refunded?: boolean;
  /** Receipt used to show this match's Free Play credit independently of paid points. */
  freePlay?: { sessionId: string; rewardVersion: number; eligible: boolean };
  /** Exact placement score credited to the paid-match leaderboard. */
  skullsAwarded?: number;
  tier: PriceTier;
  players: RankedPlayer[];
  self: RankedPlayer;
  pool: number;
  fee: number;
  /**
   * Why this match was not credited, if it was not.
   *
   * Set when the integrity audit finds the reported match physically
   * impossible — see `state/integrity.ts`. It is a sentence for the player,
   * not a code: somebody whose match is thrown out is owed a reason, and if
   * the reason ever lands on an honest player it needs to be legible enough
   * that they can tell us what we got wrong.
   */
  flagged?: string;
  /**
   * A staked match whose payout has not been confirmed on chain: the room
   * could not settle it (or the connection went before it said so). The
   * results say so instead of "rewards sent".
   */
  unsettled?: boolean;
  /** The match to check when settlement finishes after leaving the room. */
  matchId?: string;
}

// --- Player profile / stats (GDD §16 Player entity) ---
export interface PlayerStats {
  kills: number;
  matchesPlayed: number;
  winRate: number; // 0..1
  totalEarnings: number;
}

export interface MatchHistoryEntry {
  id: string;
  entry: number;
  won: boolean;
  delta: number; // +/- USDC
  /** The on-chain match, so its stake and payout fold into this row in the History. */
  matchId?: string;
  /**
   * Ended before its payout was known: recorded as the board stood, and
   * corrected once the room's payout (or a refund) can be read, wherever the
   * player is by then (store.tsx, late payouts).
   */
  pending?: boolean;
}

// --- Store (one free default weapon, everything else bought in USDC) ---
// Icons are drawn SVGs, never emoji: emoji are rendered by the operating system
// and so refuse to match the rest of the art on any given device.

/**
 * The store sells weapons and nothing else.
 *
 * It used to sell armour, boots and throwables too, and every one of them
 * carried a stat: a plate carrier absorbed 9% of incoming damage, runner treads
 * moved you 8% faster. In a game where the pool is real money, that is a player
 * buying a better chance of being paid — which is the definition of the thing
 * this game cannot afford to be. Weapons are different in kind: every weapon has
 * a range it is useless outside of and a reload you can be killed during, so
 * buying one is choosing a way to fight rather than an advantage in every fight.
 */
export type StoreCategory = "weapon";

export interface StoreItem {
  id: string;
  name: string;
  category: StoreCategory;
  price: number; // USDC — 0 means it ships with the game
  blurb: string;
  /** Rough combat feel, shown as bars on the card. */
  stats: { dmg: number; rof: number; range: number };
  icon: IconName;
  /** For weapons: which entry of the arena's weapon table this equips. */
  weaponKind?: "PISTOL" | "SMG" | "SHOTGUN" | "RIFLE" | "SNIPER" | "ROCKET" | "MELEE";
}

/** What the player owns and what they are taking into the next match. */
export interface Loadout {
  owned: string[]; // store item ids
  equipped: Partial<Record<StoreCategory, string>>;
  /** Ordered combat slots, maximum two. Absent only in legacy saves. */
  weapons?: string[];
}
