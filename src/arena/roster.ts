import { randomTraits } from "@/state/traits";
import type { CharacterTraits } from "@/state/types";

/**
 * The bots: who they are and what they carry.
 *
 * Pure data and a couple of functions, with no Phaser in sight, because two
 * places need the same rats: the arena when it builds a local match, and the
 * room server when it fills a Free Play room's empty seats. A bot the server
 * seats and a bot the arena spawns on its own must be the same rat, name for
 * name and gun for gun, or the first tester to play both would notice.
 */

export const BOT_NAMES = [
  "SewerKing",
  "RatBastard",
  "PlagueDoc",
  "Whiskers",
  "TailBiter",
  "DrainRat",
  "ScurvyJoe",
  "NibbleNick",
  "TunnelRat",
  "Squeaks",
  "CheeseThief",
];

/**
 * What the other rats brought.
 *
 * A spread, not a uniform: some turned up with the free pistol and nothing
 * else, most bought one gun, a few bought two. That is roughly what a real
 * lobby looks like, and it means a player who has bought nothing is not the
 * only rat in the room holding a pistol.
 *
 * The cutlass is deliberately absent. The bot controller reads range and
 * shoots; it has no idea how to close four hundred pixels to swing a blade, so
 * a bot carrying one would stand at distance waving it at nobody. It is the
 * player's weapon until the bots can use it.
 */
export const BOT_ARSENALS: number[][] = [
  [0],
  [0, 1],
  [0, 3],
  [0, 2],
  [0, 1, 3],
  [0],
  [0, 4],
  [0, 3, 2],
  [0, 5],
  [0, 2, 1],
];

export interface BotSpec {
  name: string;
  traits: CharacterTraits;
  arsenal: number[];
  /** Whatever they own that is not the pistol — a rat that bought nothing still opens with it. */
  weapon: number;
}

/** The i-th bot of a roster. Past the end of the name list, the repeats are numbered. */
export function botSpec(i: number, traits: CharacterTraits = randomTraits()): BotSpec {
  const base = BOT_NAMES[i % BOT_NAMES.length];
  const lap = Math.floor(i / BOT_NAMES.length);
  const arsenal = BOT_ARSENALS[i % BOT_ARSENALS.length];
  return {
    name: lap === 0 ? base : `${base} ${lap + 1}`,
    traits,
    arsenal,
    weapon: arsenal[arsenal.length - 1],
  };
}
