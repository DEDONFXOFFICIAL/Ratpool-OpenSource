/**
 * The free yards.
 *
 * Free play has no stake, no fee and no payout, so it has no *lobby* either —
 * there is nothing to collect and nothing to agree to. What it does have is the
 * same thing the paid pools have: rooms that fill up, run, and open again. A
 * player who finishes a free match and presses PLAY AGAIN is not restarting a
 * level, they are joining the next yard that has room in it, and the screen
 * that shows them doing it is the only place that fact is visible.
 *
 * Simulated on the device, because Free Play is played there: the rats in a
 * yard are bots, and no server is involved (owner, 2026-10-08: a match that
 * earns nothing should cost no server time).
 */

import { MAX_FIGHTERS } from "@/arena/shared";

export interface FreeYard {
  id: string;
  /** What the room is called on screen: "The Yards 3". */
  label: string;
  /** Rats already in it, out of {@link MAX_FIGHTERS}. */
  players: number;
}

/** Yards are numbered from one and keep counting for the life of the session. */
let counter = 0;

function openYard(): FreeYard {
  counter += 1;
  return {
    id: `yard_${counter}`,
    label: `The Yards ${counter}`,
    // Somewhere between a third and nearly full. A room that is always empty
    // reads as "nobody plays this", and one that is always nearly full reads as
    // a progress bar rather than a population.
    players: Math.round(MAX_FIGHTERS * (0.3 + Math.random() * 0.55)),
  };
}

let yards: FreeYard[] = [openYard(), openYard()];

/**
 * The yard a player joining right now would land in.
 *
 * The emptiest one with room in it, so arrivals spread across the open rooms
 * instead of piling into whichever was made first. If every yard is full, one
 * more opens — free play never queues behind a full room, because there is no
 * reason for it to: nobody has paid for a seat in a particular match.
 */
export function nextFreeYard(): FreeYard {
  const open = yards.filter((y) => y.players < MAX_FIGHTERS - 1);
  if (!open.length) {
    const fresh = openYard();
    yards = [...yards, fresh];
    return fresh;
  }
  return open.reduce((a, b) => (a.players <= b.players ? a : b));
}

/**
 * Take a seat in `id`, and report how full the room is now.
 *
 * Retires the yard once it is full and opens another, so the list stays about
 * the size of the traffic rather than growing forever across a session.
 */
export function joinFreeYard(id: string): number {
  const y = yards.find((v) => v.id === id);
  if (!y) return MAX_FIGHTERS;
  y.players = Math.min(MAX_FIGHTERS, y.players + 1);
  if (y.players >= MAX_FIGHTERS) {
    yards = yards.filter((v) => v.id !== id);
    yards = [...yards, openYard()];
  }
  return y.players;
}

/** Arrivals into a filling yard, called once a second by the queue screen. */
export function fillFreeYard(id: string): number {
  const y = yards.find((v) => v.id === id);
  if (!y) return MAX_FIGHTERS;
  y.players = Math.min(MAX_FIGHTERS, y.players + 1 + Math.floor(Math.random() * 4));
  return y.players;
}
