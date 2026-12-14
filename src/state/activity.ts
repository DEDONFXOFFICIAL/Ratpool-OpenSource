import { Connection, PublicKey, type ParsedTransactionWithMeta } from "@solana/web3.js";
import { getAssociatedTokenAddressSync, TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { BorshCoder, EventParser } from "@anchor-lang/core";
import { IDL, PROGRAM_ID } from "@/chain/escrow";
import { CLUSTER, fromBaseUnits, RPC_ENDPOINT } from "@/chain/config";
import { CATALOG } from "@/economy/catalog";

/**
 * The player's history, read from their own USDC account on chain (owner,
 * 2026-10-06: one History for everything money does — pools, payouts,
 * invite rewards, claims, purchases, sends and receipts — and quick).
 *
 * The chain is the record: every movement of the player's USDC is a
 * transaction on their token account, and the escrow's own events say what a
 * pool movement was (the payout event names the winners and the referrers,
 * the refund event the player). What was read is kept on the device, so the
 * list is there at once next time; each visit reads what is new, a page of
 * what is older, and anything a busy RPC did not answer last time.
 */
export type ActivityKind = "stake" | "payout" | "referral" | "refund" | "claim" | "buy" | "send" | "receive";

export interface Activity {
  /** The transaction signature and the row's place in it. */
  id: string;
  at: number;
  kind: ActivityKind;
  /** USDC, signed: positive in, negative out. */
  amount: number;
  /** The match a pool movement belongs to. */
  match?: string;
  /** What was bought, by name. */
  item?: string;
}

const MEMO_PREFIX = "ratpool:buy:";
const PAGE = 25;
const BATCH = 4;
const PAUSE_MS = 350;

/** What the device kept, per cluster, mint and wallet. */
interface Kept {
  rows: Activity[];
  /** Every signature already read; approvals move no money and make no row. */
  seen: string[];
  /** The oldest signature paged back to, and whether the account's start was reached. */
  cursor?: string;
  done?: boolean;
  /** Signatures the RPC did not answer, to read on the next visit. */
  retry?: string[];
  /** Where reading back from the newest stopped short of what was already read: carried on next visit. */
  gap?: string;
}

const key = (wallet: string, mint: string) => `ratpool.activity.${CLUSTER}.${mint}.${wallet}`;

function load(wallet: string, mint: string): Kept {
  try {
    const k = JSON.parse(localStorage.getItem(key(wallet, mint)) ?? "null");
    if (k && Array.isArray(k.rows) && Array.isArray(k.seen)) return k;
  } catch {
    /* unreadable: start again */
  }
  return { rows: [], seen: [] };
}

function keep(wallet: string, mint: string, k: Kept): void {
  try {
    localStorage.setItem(
      key(wallet, mint),
      JSON.stringify({ ...k, rows: k.rows.slice(0, 300), seen: k.seen.slice(0, 2000), retry: k.retry ?? [] }),
    );
  } catch {
    /* storage unavailable: the list is still shown, just not kept */
  }
}

export function cachedActivity(wallet: string, mint: string): Activity[] {
  return load(wallet, mint).rows;
}

const parser = new EventParser(PROGRAM_ID, new BorshCoder(IDL as never));
const round6 = (n: number) => Math.round(n * 1e6) / 1e6;

/** One transaction, as rows of the player's history (none when no USDC of theirs moved). */
function classify(tx: ParsedTransactionWithMeta, sig: string, owner: string, mint: string, ata: string): Activity[] {
  const meta = tx.meta;
  if (!meta || meta.err) return [];
  const at = (tx.blockTime ?? 0) * 1000;
  const units = (list: typeof meta.preTokenBalances) =>
    (list ?? [])
      .filter((b) => b.owner === owner && b.mint === mint)
      .reduce((a, b) => a + BigInt(b.uiTokenAmount.amount), 0n);
  const delta = fromBaseUnits(units(meta.postTokenBalances) - units(meta.preTokenBalances));

  const events: { name: string; data: Record<string, unknown> }[] = [];
  try {
    for (const e of parser.parseLogs(meta.logMessages ?? [])) events.push(e as never);
  } catch {
    /* not ours, or not decodable: the balance change still says what moved */
  }
  const is = (e: { name: string }, name: string) => e.name.toLowerCase() === name.toLowerCase();
  const keyIs = (k: unknown) => (k as PublicKey)?.toBase58?.() === owner;
  const num = (v: unknown) => fromBaseUnits(BigInt(String(v)));

  // Every escrow event that names this player: payouts, invite rewards, refunds.
  const rows: Activity[] = [];
  const row = (r: Omit<Activity, "id" | "at">) => rows.push({ ...r, id: `${sig}:${rows.length}`, at });
  for (const e of events) {
    if (is(e, "MatchSettled")) {
      const d = e.data as { id: unknown; winners: unknown[]; amounts: unknown[]; referrers: unknown[]; referralAmounts?: unknown[]; referral_amounts?: unknown[] };
      const match = String(d.id);
      d.winners.forEach((w, i) => keyIs(w) && row({ kind: "payout", amount: num(d.amounts[i]), match }));
      const refAmounts = d.referralAmounts ?? d.referral_amounts ?? [];
      d.referrers.forEach((r, i) => keyIs(r) && row({ kind: "referral", amount: num(refAmounts[i]), match }));
    } else if (is(e, "StakeRefunded")) {
      const d = e.data as { id: unknown; player: unknown; amount: unknown };
      if (keyIs(d.player)) row({ kind: "refund", amount: num(d.amount), match: String(d.id) });
    }
  }

  // Whatever moved that the events do not account for, as one more row.
  const residual = round6(delta - rows.reduce((a, r) => a + r.amount, 0));
  if (residual !== 0) {
    const ixs = [
      ...tx.transaction.message.instructions,
      ...(meta.innerInstructions ?? []).flatMap((i) => i.instructions),
    ] as { program?: string; parsed?: unknown }[];
    const parsed = (i: { parsed?: unknown }) => i.parsed as { type?: string; info?: { account?: string } } | undefined;
    const collected = events.find((e) => is(e, "StakesCollected"));
    const minted = ixs.some((i) => {
      const p = parsed(i);
      return (p?.type === "mintTo" || p?.type === "mintToChecked") && p.info?.account === ata;
    });
    const memo = ixs.map((i) => (i.program === "spl-memo" && typeof i.parsed === "string" ? i.parsed : "")).find((m) => m.startsWith(MEMO_PREFIX));
    if (collected && residual < 0) row({ kind: "stake", amount: residual, match: String((collected.data as { id: unknown }).id) });
    else if (minted && residual > 0) row({ kind: "claim", amount: residual });
    else if (memo && residual < 0) {
      const itemId = memo.slice(MEMO_PREFIX.length);
      row({ kind: "buy", amount: residual, item: CATALOG.find((c) => c.id === itemId)?.name ?? itemId });
    } else row({ kind: residual > 0 ? "receive" : "send", amount: residual });
  }
  return rows;
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Read these signatures a few at a time; what the RPC refuses comes back as unread. */
async function readAll(conn: Connection, sigs: string[]): Promise<{ read: Map<string, ParsedTransactionWithMeta>; unread: string[] }> {
  const read = new Map<string, ParsedTransactionWithMeta>();
  let i = 0;
  for (; i < sigs.length; i += BATCH) {
    try {
      const chunk = sigs.slice(i, i + BATCH);
      const txs = await conn.getParsedTransactions(chunk, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
      txs.forEach((tx, j) => tx && read.set(chunk[j], tx));
    } catch {
      break;
    }
    if (i + BATCH < sigs.length) await wait(PAUSE_MS);
  }
  return { read, unread: sigs.filter((s) => !read.has(s)) };
}

const inFlight = new Map<string, Promise<Activity[]>>();

/** New, older and retried rows merged into what the device kept, newest first. One refresh per wallet at a time. */
export function refreshActivity(conn: Connection, owner: PublicKey, mint: PublicKey): Promise<Activity[]> {
  const wallet = owner.toBase58();
  const id = `${wallet}.${mint.toBase58()}`;
  const running = inFlight.get(id);
  if (running) return running;
  const run = (async () => {
    const m = mint.toBase58();
    const kept = load(wallet, m);
    const ata = getAssociatedTokenAddressSync(mint, owner, false, TOKEN_PROGRAM_ID);
    const seen = new Set(kept.seen);
    // The newest pages, back to the first signature already read (more than
    // a page may have arrived since the last visit), a few pages at most.
    // A gap left last time is finished first: the run from the newest stopped
    // before it met what was read, and must not be skipped (review 2026-10-06).
    const newest: string[] = [];
    let first: { signature: string; err: unknown }[] = [];
    let gap: string | undefined;
    const readBack = async (from: string | undefined, pages: number, keepFirst: boolean) => {
      let before = from;
      for (let n = 0; n < pages; n++) {
        const page = await conn.getSignaturesForAddress(ata, { limit: PAGE, before }, "confirmed");
        if (keepFirst && n === 0) first = page;
        newest.push(...page.filter((s) => !s.err).map((s) => s.signature));
        if (page.length < PAGE || page.some((s) => seen.has(s.signature))) return undefined;
        before = page[page.length - 1].signature;
      }
      return before;
    };
    const leftOver = kept.gap ? await readBack(kept.gap, 4, false) : undefined;
    gap = (await readBack(undefined, 4, true)) ?? leftOver;
    // Then one older page, from where paging back last stopped. Counted on
    // the raw page: a failed transaction still takes a place in it.
    let cursor = kept.cursor ?? first[first.length - 1]?.signature;
    let done = kept.done ?? first.length < PAGE;
    let older: string[] = [];
    if (!done && cursor) {
      const page = await conn.getSignaturesForAddress(ata, { limit: PAGE, before: cursor }, "confirmed");
      older = page.filter((s) => !s.err).map((s) => s.signature);
      if (page.length) cursor = page[page.length - 1].signature;
      if (page.length < PAGE) done = true;
    }
    const want = [...new Set([...newest, ...older, ...(kept.retry ?? [])])].filter((s) => !seen.has(s));
    const { read, unread } = await readAll(conn, want);
    const fresh = [...read].flatMap(([sig, tx]) => classify(tx, sig, wallet, m, ata.toBase58()));
    // One row per id, whatever was read twice.
    const byId = new Map([...kept.rows, ...fresh].map((r) => [r.id, r] as const));
    const rows = [...byId.values()].sort((a, b) => b.at - a.at);
    keep(wallet, m, { rows, seen: [...read.keys(), ...kept.seen], cursor, done, retry: unread, gap });
    return rows;
  })();
  inFlight.set(id, run);
  void run.finally(() => inFlight.delete(id)).catch(() => {});
  return run;
}

let conn: Connection | null = null;
/** A connection of its own, on the app's RPC, for reading the history. */
export function activityConnection(): Connection {
  return (conn ??= new Connection(RPC_ENDPOINT, "confirmed"));
}

/** One line per row, in the player's words. */
export function activityLabel(a: Activity): string {
  switch (a.kind) {
    case "stake":
      return "Pool entry";
    case "payout":
      return "Pool winnings";
    case "referral":
      return "Referral bonus";
    case "refund":
      return "Refund";
    case "claim":
      return CLUSTER === "mainnet-beta" ? "Received" : "Test USDC";
    case "buy":
      return `Bought ${a.item ?? "an item"}`;
    case "send":
      return "Sent";
    case "receive":
      return "Received";
  }
}
