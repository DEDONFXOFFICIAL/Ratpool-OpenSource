// What a player has to agree to before any of their money is at risk.
//
// Three affirmations, taken immediately after the wallet is connected and
// before the game will show a single pool:
//
//   * that they are 18 or older;
//   * that the decision to stake is theirs, and so is the outcome.
//   * that RatPool may process approved stakes and cover the network fees.
//
// Neither is a formality. RatPool settles real USDC on the result of a match,
// which in most of the world puts it in reach of rules about who may take part
// and what they must be told first. This file is not legal advice and does not
// pretend to be a compliance system — a real one needs geography, and a real
// age check needs more than a tick box. What it is, is the record that the
// question was asked and answered, kept somewhere it can be produced.
//
// Versioned on purpose. Change what is being agreed to and the version moves,
// and everybody is asked again; an acceptance of terms nobody can name is not
// worth keeping.

import { readSealed, writeSealed } from "./integrity";
import { profileScope } from "./profileScope";

const KEY = "ratpool.terms";

/** Bump this whenever the wording below changes materially. */
// Version 4 covers dynamic room sizes, scaled prizes and scoreless refunds.
export const TERMS_VERSION = 4;

export interface TermsRecord {
  version: number;
  /** Epoch ms. When, not just whether — a record with no date answers nothing. */
  acceptedAt: number;
  /** The wallet that agreed, so the record is attached to somebody. */
  publicKey: string | null;
}

/**
 * Sealed, and an unsealed record is refused.
 *
 * A record of consent that anyone can type is not a record of anything. The
 * cost of strictness here is one extra tap for a player whose storage was
 * written by an older build, which is the right side to be wrong on.
 */
export function loadTerms(): TermsRecord | null {
  const t = readSealed<TermsRecord | null>(KEY, null, "reject");
  if (!t || typeof t !== "object") return null;
  if (t.version !== TERMS_VERSION) return null;
  if (t.publicKey !== profileScope()) return null;
  if (typeof t.acceptedAt !== "number" || !Number.isFinite(t.acceptedAt)) return null;
  return t;
}

export function saveTerms(publicKey: string | null): TermsRecord {
  const rec: TermsRecord = { version: TERMS_VERSION, acceptedAt: Date.now(), publicKey };
  writeSealed(KEY, rec);
  return rec;
}

export const hasAcceptedTerms = () => loadTerms() !== null;

/** The account accepted on another device, at `acceptedAt`: record it here too. */
export function restoreTerms(publicKey: string | null, acceptedAt: number): TermsRecord {
  const record = { version: TERMS_VERSION, acceptedAt, publicKey };
  writeSealed(KEY, record);
  return record;
}
