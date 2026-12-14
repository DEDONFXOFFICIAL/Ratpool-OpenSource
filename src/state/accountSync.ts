import type { Loadout, MatchHistoryEntry, PlayerStats } from "./types";
import type { Settings } from "./settings";
import type { TierPlays } from "./progression";
import { normalizeLoadout } from "@/economy/catalog";

/**
 * One account, every device.
 *
 * Everything that describes a player besides their rat (which has its own
 * table, see chain/db.ts) travels as one document under their wallet. On
 * sign-in a device reads the saved copy, merges it with what it holds, keeps
 * the result and saves it back; after that every change is saved a moment
 * after it happens.
 *
 * The merge never loses anything a player earned, whichever device earned
 * it: owned items are the union, counters take the larger, the record with
 * more matches in it wins. Preferences — settings, the HUD, what is equipped
 * — are choices rather than earnings, so the most recent choice wins.
 */
export interface AccountState {
  v: 1;
  /** When a preference (settings, equipped item) last changed, epoch ms. */
  prefsAt: number;
  settings?: Settings;
  termsAt: number | null;
  /**
   * Which terms `termsAt` accepted (terms.ts TERMS_VERSION). Accounts saved
   * before it was kept accepted the first, so they read as 1: a new version
   * is asked for once more, on every device, instead of being restored from
   * an acceptance of the old one.
   */
  termsVersion?: number;
  guideSeen: boolean;
  /**
   * The newest walkthrough offered to this account (played or skipped), by
   * its version (store.tsx TUTORIAL_VERSION): a new one is offered once
   * more, on any device. `tutorialOffered` is how 0.4.8.1 kept the first.
   */
  tutorialOffer?: number;
  tutorialOffered?: boolean;
  loadout: Loadout;
  skulls: number;
  tierPlays: TierPlays;
  stats: PlayerStats;
  history: MatchHistoryEntry[];
}

/** The walkthrough version an account was last offered (0.4.8.1 kept only "offered": the first). */
export function offeredVersion(a: AccountState): number {
  return typeof a.tutorialOffer === "number" && Number.isFinite(a.tutorialOffer) ? a.tutorialOffer : a.tutorialOffered ? 1 : 0;
}

/** The terms version an account accepted, 0 for none (saves before the field accepted the first). */
export function termsVersionOf(a: AccountState): number {
  if (a.termsAt == null) return 0;
  return typeof a.termsVersion === "number" && Number.isFinite(a.termsVersion) ? a.termsVersion : 1;
}

export function isAccountState(x: unknown): x is AccountState {
  const s = x as AccountState;
  return !!s && typeof s === "object" && s.v === 1 && !!s.loadout && Array.isArray(s.loadout.owned);
}

export function mergeAccounts(a: AccountState, b: AccountState): AccountState {
  const [newer, older] = a.prefsAt >= b.prefsAt ? [a, b] : [b, a];
  const owned = Array.from(new Set([...a.loadout.owned, ...b.loadout.owned]));
  const equipped = { ...older.loadout.equipped, ...newer.loadout.equipped };
  for (const [cat, id] of Object.entries(equipped)) {
    if (id && !owned.includes(id)) delete equipped[cat as keyof typeof equipped];
  }
  const tierPlays: TierPlays = { ...a.tierPlays };
  for (const [t, n] of Object.entries(b.tierPlays)) tierPlays[t] = Math.max(tierPlays[t] ?? 0, n);
  const record = a.stats.matchesPlayed >= b.stats.matchesPlayed ? a : b;
  const seen = new Set<string>();
  const history = [...record.history, ...(record === a ? b : a).history]
    .filter((h) => (seen.has(h.id) ? false : (seen.add(h.id), true)))
    .slice(0, 24);
  // The newest terms either side accepted, and the first time they were.
  const termsVersion = Math.max(termsVersionOf(a), termsVersionOf(b));
  const terms = [a, b].filter((s) => termsVersion > 0 && termsVersionOf(s) === termsVersion).map((s) => s.termsAt as number);
  return {
    v: 1,
    prefsAt: newer.prefsAt,
    settings: newer.settings ?? older.settings,
    termsAt: terms.length ? Math.min(...terms) : null,
    ...(termsVersion > 0 ? { termsVersion } : {}),
    guideSeen: a.guideSeen || b.guideSeen,
    tutorialOffer: Math.max(offeredVersion(a), offeredVersion(b)),
    tutorialOffered: Math.max(offeredVersion(a), offeredVersion(b)) >= 1,
    // A legacy app cannot erase a saved pair. A fresh device's untouched
    // starter loadout (prefsAt=0) must not override an older account's weapon.
    loadout: normalizeLoadout({ owned, equipped, weapons: newer.loadout.weapons ?? (older.prefsAt > 0 ? older.loadout.weapons : undefined) }),
    // The first argument is this device’s board cache. Remote preferences
    // must never reinstate a stale or refunded placement.
    skulls: a.skulls,
    tierPlays,
    stats: record.stats,
    history,
  };
}

/** Same account, ignoring when preferences were touched. */
export function sameAccount(a: AccountState, b: AccountState): boolean {
  return JSON.stringify({ ...a, prefsAt: 0 }) === JSON.stringify({ ...b, prefsAt: 0 });
}
