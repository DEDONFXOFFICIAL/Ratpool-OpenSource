import { scoreless } from "@/state/payout";
import type { MatchResult, PriceTier, RankedPlayer } from "@/state/types";
import { readSealed, writeSealed } from "@/state/integrity";
import {
  computePayouts,
  type EconomyService,
  type EscrowReceipt,
  type SettleOptions,
} from "./EconomyService";

// v2, and the version bump is the point.
//
// The owner asked for a 200 USDC demo balance for EVERYONE, which a seed
// change alone would not deliver: the seed is only consulted when there is
// nothing stored, so anyone who has already played would have kept whatever
// their old 1245.50 had turned into. Reading from a new key retires those
// balances in one step and puts every install on the same footing.
//
// Safe to do precisely because this is play money. The moment a balance
// means real USDC it lives on chain and in a server's ledger, not here, and
// a key rename stops being a thing anyone may do.
const LS_KEY = "ratpool.balance.v2";
const SEED = 200; // the demo stake everyone starts with

/**
 * The balance was a bare number in local storage, which is to say it was a
 * text box for setting your own balance. Sealed, and an unsealed value is
 * REFUSED rather than migrated: this is the money, and accepting a plain
 * number here would leave the one door open that all of this exists to shut.
 * The cost of that strictness is that balances written by an older build reset
 * to the seed, once.
 */
function load(): number {
  const v = readSealed<number>(LS_KEY, SEED, "reject");
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : SEED;
}
function save(v: number) {
  writeSealed(LS_KEY, v);
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Local, no-chain implementation used for the build/demo. Deterministic and
 * synchronous-ish (small delays to mimic network) so the whole flow works
 * before any wallet or escrow provider is wired in.
 */
export class MockEconomy implements EconomyService {
  private balance = load();

  async getBalance(): Promise<number> {
    return this.balance;
  }

  async deposit(amount: number): Promise<number> {
    await wait(200);
    this.balance = +(this.balance + amount).toFixed(2);
    save(this.balance);
    return this.balance;
  }

  async withdraw(amount: number): Promise<number> {
    await wait(200);
    // Refused, not clamped. `Math.max(0, balance - amount)` meant asking for
    // more than you hold emptied the account and reported success — in a real
    // rail that is a transfer request for money that is not there, and here it
    // was a way to make a balance vanish with one mistyped number.
    if (!Number.isFinite(amount) || amount <= 0) throw new Error("Enter an amount to withdraw");
    if (amount > this.balance) throw new Error("You cannot withdraw more than your balance");
    this.balance = +(this.balance - amount).toFixed(2);
    save(this.balance);
    return this.balance;
  }

  async purchase(amount: number, memo: string): Promise<number> {
    await wait(220);
    if (this.balance < amount) throw new Error(`Not enough USDC for ${memo}`);
    this.balance = +(this.balance - amount).toFixed(2);
    save(this.balance);
    return this.balance;
  }

  // A seat in the mock costs nothing to take or give back; the stake is
  // collected in joinMatch, as it always was.
  async enterLobby(_tier: PriceTier): Promise<void> {}
  async leaveLobby(): Promise<void> {}

  async joinMatch(tier: PriceTier, roster: number): Promise<EscrowReceipt> {
    await wait(150);
    if (!Number.isInteger(roster) || roster < 2 || roster > 40) throw new Error("Invalid room size");
    if (this.balance < tier.entry) throw new Error("Insufficient USDC balance");
    this.balance = +(this.balance - tier.entry).toFixed(2);
    save(this.balance);
    return {
      matchId: `m_${tier.id}_${Date.now().toString(36)}`,
      tier,
      held: tier.entry,
      roster,
      stakers: roster,
    };
  }

  async refund(receipt: EscrowReceipt): Promise<number> {
    await wait(150);
    this.balance = +(this.balance + receipt.held).toFixed(2);
    save(this.balance);
    return this.balance;
  }

  async settleMatch(
    receipt: EscrowReceipt,
    ranked: RankedPlayer[],
    opts: SettleOptions = {},
  ): Promise<MatchResult> {
    await wait(300);
    // The receipt says how many stakes were collected. Nothing the match
    // reports is allowed a say in the size of the pot.
    const { pool, fee, ranked: paid } = computePayouts(receipt.tier.entry, receipt.roster, ranked);
    // A board with no "you" on it is a settlement for somebody else's match.
    const self = paid.find((p) => p.isSelf);
    if (!self) throw new Error("This board has no result for you — nothing settled");
    if (opts.credit !== false && scoreless(ranked)) {
      await this.refund(receipt);
      const players = paid.map(player => ({ ...player, payout: 0 }));
      return { tier: receipt.tier, players, self: players.find(p => p.isSelf)!, pool, fee: 0, draw: "refunded", skullsAwarded: 0 };
    }
    // Rewards sent automatically — credit the local player (GDD §8, no claim),
    // unless the match was flagged. See SettleOptions.credit.
    if (self.payout > 0 && opts.credit !== false) {
      this.balance = +(this.balance + self.payout).toFixed(2);
      save(this.balance);
    }
    return { tier: receipt.tier, players: paid, self, pool, fee };
  }
}
