import type { EscrowReceipt } from "@/economy/EconomyService";
import type { RankedPlayer } from "./types";
import { comparePool, KILL_POINTS, type PlacementOrder } from "@/arena/shared";

/**
 * The in-progress match record.
 *
 * A player's stake is already in the pool the moment a match starts, so a phone
 * that locks, a call that comes in, or a browser tab that gets reaped must not
 * cost them the entry. This is the crash-survivable record of where they were:
 * written when the match begins, refreshed a few times a second-ish while it
 * runs, and cleared only when the match is properly settled.
 *
 * Coming back, there are exactly two cases:
 *
 *   * the match is still running — drop them back in with their score intact and
 *     whatever time is left on the clock;
 *   * the match ended while they were away — settle it. They keep the points they
 *     were holding, and their placing is whatever those points are worth once
 *     everyone else's final score is known. Leading when the phone died is not a
 *     guaranteed win; it is a win only if nobody caught them.
 *
 * The rival scores here are what makes that second case honest rather than
 * charitable: we know each opponent's rate of scoring, so their final totals are
 * projected from the last observed state rather than invented.
 */

import { readSealed, writeSealed } from "./integrity";
import { scopedKey } from "./profileScope";

const KEY = "ratpool.activeMatch";

export interface RivalSnapshot extends PlacementOrder {
  deaths?: number;
  name: string;
  score: number;
  kills: number;
  /** Points per second this rival was averaging when we last saw them. */
  rate: number;
}

export interface ActiveMatch {
  matchId: string;
  /** The room this match is in, on a build with a room server — to rejoin by. */
  roomId?: string;
  tierId: string;
  tierLabel: string;
  receipt: EscrowReceipt;
  startedAt: number; // epoch ms — when the stake was placed
  endsAt: number; // epoch ms — when the clock runs out
  /**
   * When the arena actually opened on this record.
   *
   * Absent means "staked, never played". That distinction is the whole reason
   * this field exists: without it a brand-new match record looks exactly like a
   * resumable one, so the arena treated every fresh match as a rejoin and wound
   * its clock forward by however long the lobby had taken to fill. Long enough
   * and the match ended on its first frame — which is precisely the "I joined
   * and it immediately announced me as first with no points" the owner hit.
   *
   * It is also what makes the match length constant: the countdown is measured
   * from here, not from the moment money changed hands.
   */
  enteredAt?: number;
  /**
   * When the player deliberately walked out, if they did.
   *
   * Absent means they are still in it, or the tab died — which are settled
   * the same way, because a dropped connection is not a decision. This is
   * the decision, and it costs more: an abandoned rat stands in the arena
   * being farmed for the rest of the clock. See {@link settleAbsentMatch}.
   *
   * Cleared by any frame of real play, so rejoining un-abandons the record
   * without anyone having to remember to do it.
   */
  abandonedAt?: number;
  playerCount: number;
  self: Omit<RivalSnapshot, "rate">;
  rivals: RivalSnapshot[];
  savedAt: number;
}

export function saveActiveMatch(m: ActiveMatch) {
  writeSealed(KEY, m);
}

/**
 * Sealed, and an unsealed record is refused. This one holds an escrow receipt
 * and a score that gets settled against a pool if the player never comes back —
 * an editable copy of it is an editable copy of the payout.
 */
export function loadActiveMatch(): ActiveMatch | null {
  try {
    const m = readSealed<ActiveMatch | null>(KEY, null, "reject");
    if (!m) return null;
    // Anything older than an hour is a stale record from a build or a crash we
    // cannot reason about; do not offer to resume into it.
    if (!m.endsAt || Date.now() - m.endsAt > 3600_000) {
      clearActiveMatch();
      return null;
    }
    return m;
  } catch {
    return null;
  }
}

export function clearActiveMatch() {
  try {
    // The record is written under the wallet's key (writeSealed scopes it);
    // clearing the bare key left it in place, and the "See Result" card came
    // back after every visit to the results it had already shown. Both keys
    // go, in case a record predates the scoping.
    localStorage.removeItem(scopedKey(KEY));
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}

export const matchIsLive = (m: ActiveMatch) => Date.now() < m.endsAt;

/**
 * Is this a match already in progress that we are returning to?
 *
 * Only a record that has been PLAYED can be resumed. A staked-but-never-entered
 * record is a match about to begin, and beginning it is not rejoining it.
 *
 * The owner's rule is absolute: nobody may ever join a match that has already
 * started. This is the client half of enforcing it — the other half is that a
 * lobby which has started must stop accepting arrivals at all.
 */
export const isRejoinable = (m: ActiveMatch | null | undefined): m is ActiveMatch =>
  !!m && m.enteredAt != null && Date.now() < m.endsAt;

/** Seconds still on the clock, floored at zero. */
export const secondsLeft = (m: ActiveMatch) => Math.max(0, Math.ceil((m.endsAt - Date.now()) / 1000));

/**
 * Work out the final table for a match the player was absent from the end of.
 *
 * Their own score is frozen at the moment they dropped — they were not there to
 * earn more. Everyone else is projected forward at the rate they were scoring
 * at, which is what decides whether the player's lead survived.
 */
/**
 * How often a motionless rat gets found, killed and left to respawn.
 *
 * Twenty-five seconds is somebody crossing a 10,400px arena to it, killing
 * it, and the corpse respawning somewhere else to be found again. It is
 * deliberately slow: an abandoned rat is a standing target, not a vending
 * machine, and the rivals' own scoring rate is what should decide the board.
 *
 * At twelve it was worth 250 points over five minutes, which is enough to
 * lift a rat from fourth on 40 points over a quitter on 100 — the farming
 * term drowning out everything that had actually been played. The bonus is
 * flavour on top of the honest projection, not the thing that ranks people.
 */
const ABANDON_KILL_PERIOD = 25;

export function settleAbsentMatch(m: ActiveMatch): RankedPlayer[] {
  // The moment they stopped playing. A deliberate quit stamps itself; a
  // phone that died only has the last progress write, which is a few times a
  // second, so the two are the same instant to within a blink.
  const stoppedAt = m.abandonedAt ?? m.savedAt;
  const missedSeconds = Math.max(0, (m.endsAt - stoppedAt) / 1000);

  const rivals = m.rivals.map((r, i) => ({
    ...r, slot: i + 1,
    isSelf: false,
    kills: r.kills + Math.floor((r.rate * missedSeconds) / 10),
    score: Math.round(r.score + r.rate * missedSeconds),
    rate: r.rate,
  }));

  // A rat that was WALKED OUT ON is left standing in the arena, and a
  // standing rat is free points to everybody still playing.
  //
  // Without this, quitting is the safest thing a leader can do: the board
  // used to be ranked on the scores held at the instant of the press, so
  // being first at minute three and pressing Quit banked the top share of
  // the pool without ever defending it. Leaving has to cost the thing it
  // actually costs — you stop earning, and you become somebody else's
  // easiest kill for the rest of the clock.
  //
  // The kills go to the rivals scoring fastest, because those are the rats
  // moving around the map and finding it. What this does NOT do is take
  // anything off the quitter: dying costs no points here, so a third place
  // that survives the remaining minutes is still paid as third. The
  // position has to hold; it is simply no longer frozen.
  if (m.abandonedAt != null && rivals.length > 0) {
    const farmed = Math.floor(missedSeconds / ABANDON_KILL_PERIOD);
    const byPace = [...rivals].sort((a, b) => b.rate - a.rate);
    for (let i = 0; i < farmed; i++) {
      const taker = byPace[i % byPace.length];
      taker.kills += 1;
      taker.score += KILL_POINTS;
    }
  }

  const rows = [
    {
      ...m.self, slot: 0,
      isSelf: true,
      kills: m.self.kills,
      score: m.self.score, // frozen: they stopped playing here
    },
    ...rivals,
  ];

  rows.sort(comparePool);
  return rows.map((r, i) => ({
    rank: i + 1,
    name: r.name,
    isSelf: r.isSelf,
    kills: r.kills,
    score: r.score,
    payout: 0,
  }));
}
