/**
 * Whose data the store is reading.
 *
 * Everything that describes a player — the rat, the loadout, the skulls, the
 * tier plays, the stats, the history, a match in progress — is stored under
 * the wallet that owns it. The owner's finding on the first devnet day:
 * disconnect one wallet, connect another, same name, same rat. A profile
 * that belongs to a browser belongs to nobody; on chain the wallet is the
 * identity and the profile follows it. It follows it across devices once a
 * database holds it (Supabase, Round 16b); here it follows it within one.
 *
 * Module state rather than a React context because the readers are plain
 * functions in progression.ts, leaderboard.ts and friends that predate this,
 * and the store sets the scope once per wallet change and re-reads.
 *
 * Settings, HUD layout, mute, and the install secret belong to the device.
 * Stake consent follows the wallet that approved it.
 */

let scope: string | null = null;

/** The device-level keys. Everything else is per wallet. */
const DEVICE_KEYS = new Set(["ratpool.settings", "ratpool.k"]);

export function setProfileScope(publicKey: string | null): void {
  scope = publicKey;
}

export function profileScope(): string | null {
  return scope;
}

/** The storage key for a piece of data under the current wallet. */
export function scopedKey(key: string): string {
  if (!scope || DEVICE_KEYS.has(key)) return key;
  return `${key}@${scope}`;
}

/**
 * Whether a bare, pre-scoping record under `key` should be adopted by the
 * current wallet. Profiles written before this file existed sit under the
 * bare key; the first wallet to connect on that device takes them over, so
 * the owner's rat survives the upgrade and the judges' demo does not reset.
 * The second wallet on the same device starts fresh, which is the point.
 */
export function legacyKey(key: string): string | null {
  return scope && !DEVICE_KEYS.has(key) ? key : null;
}
