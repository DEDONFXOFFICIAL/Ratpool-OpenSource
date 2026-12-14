// The guide rail: which pools a player is allowed to walk into, and when.
//
// The problem this solves is not a game-design problem, it is the reason the
// owner asked for it: somebody arrives with money, has never played, drops
// straight into the 50 USDC room, finishes thirty-first out of forty and
// leaves. Nothing was broken — they simply paid fifty USDC to find out
// that this is a game with aim in it, and there is no version of that where
// the platform comes out looking honest.
//
// So the ladder is climbed rather than skipped. The cheapest pool is open to
// everyone from the first minute; every pool above it opens once the player has
// actually played the one below it enough times to know what they are buying.
// The counts are the owner's:
//
//   1     open from the start
//   10    after 2 matches in the 1 pool
//   20    after 2 matches in the 10 pool
//   50    after 2 matches in the 20 pool
//
// Note what is NOT required: winning. A rail that opened on results would be a
// skill gate on access to a wagering product, which punishes exactly the person
// it is supposed to protect and rewards nobody. Turning up and playing is the
// requirement, because the thing being taught is what the game feels like.
//
// A match counts the moment the stake is actually collected — see recordPlay's
// one caller. Leaving early still counts: they paid, they were in a pool, they
// saw the room. It is not an exam.

import { readSealed, writeSealed } from "./integrity";
import { PRICE_TIERS } from "./types";

const KEY = "ratpool.tierPlays";

/** Matches entered per tier id. Missing means none. */
export type TierPlays = Record<string, number>;

export interface TierGate {
  /** The tier that has to be played first. */
  requires: string;
  /** How many matches in it. */
  plays: number;
}

/**
 * The rungs, keyed by the tier they unlock.
 *
 * Written against tier ids rather than positions so that reordering or
 * repricing PRICE_TIERS is a visible change here too, instead of quietly
 * re-pointing a rung at a different pool.
 */
// Two plays open the next pool, at every step (owner, 2026-10-06; it was five,
// and before that 10 then 5 then 5).
//
// What the rail is actually spending is a new player's TIME, not their match
// count, and a ten-minute pool buys more practice per play. One number across
// the board is a rule a player can hold in their head: play any pool twice and
// the next one opens.
export const TIER_GATES: Record<string, TierGate> = {
  t2: { requires: "t1", plays: 2 },
  t3: { requires: "t2", plays: 2 },
  t4: { requires: "t3", plays: 2 },
};

/**
 * Sealed, and an unsealed record is refused.
 *
 * This gates access to pools that cost real money, which makes it worth exactly
 * as much to forge as the balance is — and the balance is sealed for the same
 * reason. Refusing an unsealed record costs an early player their counter once;
 * accepting one would mean the rail is a suggestion you can type past.
 */
export function loadTierPlays(): TierPlays {
  const raw = readSealed<TierPlays | null>(KEY, null, "reject");
  if (!raw || typeof raw !== "object") return {};
  const out: TierPlays = {};
  for (const t of PRICE_TIERS) {
    const n = (raw as TierPlays)[t.id];
    if (typeof n === "number" && Number.isFinite(n) && n > 0) out[t.id] = Math.floor(n);
  }
  return out;
}

export function saveTierPlays(p: TierPlays): void {
  writeSealed(KEY, p);
}

/** One more match entered in this tier. Returns the new table. */
export function recordPlay(plays: TierPlays, tierId: string): TierPlays {
  const next = { ...plays, [tierId]: (plays[tierId] ?? 0) + 1 };
  saveTierPlays(next);
  return next;
}

export interface TierStatus {
  unlocked: boolean;
  /** Matches played in the tier below, and how many are needed. */
  done: number;
  need: number;
  /** The pool that has to be played first, for the message. */
  requires?: (typeof PRICE_TIERS)[number];
}

/**
 * Is this pool open, and if not, what opens it?
 *
 * The whole rung is evaluated, not just the one below: a table that somehow
 * shows five plays at 10 USDC but none at 1 does not open the vault, because
 * the rung below it is not met either. Cheap, and it means a single forged or
 * corrupted number cannot skip two rungs at once.
 */
export function tierStatus(tierId: string, plays: TierPlays): TierStatus {
  const gate = TIER_GATES[tierId];
  if (!gate) return { unlocked: true, done: 0, need: 0 };

  const below = tierStatus(gate.requires, plays);
  const done = plays[gate.requires] ?? 0;
  const requires = PRICE_TIERS.find((t) => t.id === gate.requires);
  return {
    unlocked: below.unlocked && done >= gate.plays,
    done: Math.min(done, gate.plays),
    need: gate.plays,
    requires,
  };
}

/** One line a player can act on, or null if the pool is already open. */
export function lockReason(tierId: string, plays: TierPlays): string | null {
  const s = tierStatus(tierId, plays);
  if (s.unlocked || !s.requires) return null;
  const left = s.need - s.done;
  return `Play ${left} more ${left === 1 ? "match" : "matches"} in the ${s.requires.label} USDC pool to open this`;
}
