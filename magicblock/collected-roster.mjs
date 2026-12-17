// Read-only comparison input for M3. No instruction builder, signer, or payout
// authority. An escrow program must enforce its own checks before any cutover.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import anchor from "@anchor-lang/core";
import { PublicKey, SYSVAR_CLOCK_PUBKEY } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, unpackAccount } from "@solana/spl-token";
import { grossShares } from "../src/state/payout.ts";

const idl = JSON.parse(readFileSync(new URL("../src/chain/idl/ratpool_escrow.json", import.meta.url)));
const coder = new anchor.BorshCoder(idl);
const escrow = new PublicKey(idl.address);
const genesis = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
const u64 = (n) => {
  const value = Buffer.alloc(8);
  value.writeBigUInt64LE(BigInt(n.toString()));
  return value;
};
const derive = (...seeds) => PublicKey.findProgramAddressSync(seeds, escrow);
const owned = (account, owner) => {
  assert(account && !account.executable && account.owner.equals(owner), "unexpected account owner");
  return account.data;
};

// The caller supplies trusted deployment settings and the frozen room order,
// never data from a client message. All reads share a single RPC slot.
export async function readCollectedRoster(connection, { id, collectedAt, mint, room, minContextSlot }) {
  assert.equal(typeof id, "bigint");
  assert.equal(typeof collectedAt, "bigint");
  assert(collectedAt > 0n && mint instanceof PublicKey && !mint.equals(PublicKey.default));
  assert(Number.isSafeInteger(minContextSlot) && minContextSlot > 0);
  assert.equal(await connection.getGenesisHash(), genesis, "wrong cluster");
  const [configKey, configBump] = derive(Buffer.from("config_v6"));
  const [matchKey, bump] = derive(Buffer.from("match_v6"), u64(id));
  const [vault] = derive(Buffer.from("vault"), matchKey.toBuffer());
  const { context, value: [configInfo, matchInfo, vaultInfo, clockInfo] } =
    await connection.getMultipleAccountsInfoAndContext([configKey, matchKey, vault, SYSVAR_CLOCK_PUBKEY],
      { commitment: "finalized", minContextSlot });
  assert(Number.isSafeInteger(context.slot) && context.slot >= minContextSlot, "stale snapshot");
  const config = coder.accounts.decode("Config", owned(configInfo, escrow));
  const match = coder.accounts.decode("Match", owned(matchInfo, escrow));
  assert.equal(config.bump, configBump);
  assert(config.mint.equals(mint), "wrong mint");
  assert.equal(match.bump, bump);
  assert.equal(BigInt(match.id.toString()), id);
  assert.equal(match.economy_version, 7, "only v7 comparison is supported");
  assert("Collected" in match.state, "unsealed match");
  assert.equal(BigInt(match.collected_at.toString()), collectedAt, "different collection");
  const now = owned(clockInfo, new PublicKey("Sysvar1111111111111111111111111111111111111")).readBigInt64LE(32);
  assert(collectedAt <= now && now < BigInt(match.refund_after.toString()), "outside collection window");
  assert.equal(match.fee_bps, 1000);
  assert.equal(match.min_players, 2);
  assert(!match.fee_wallet.equals(PublicKey.default));
  const entry = BigInt(match.entry.toString());
  assert([1n, 10n, 20n, 50n].includes(entry / 1000000n) && entry % 1000000n === 0n);
  assert(match.players.length <= 50);
  const players = match.players.filter(p => {
    assert("Collected" in p.status || "Dropped" in p.status, "partial or refunded roster");
    return "Collected" in p.status;
  });
  const count = players.length;
  assert(count >= 2 && count <= 40 && room.length === count, "invalid roster size");
  const weights = grossShares(count);
  assert.equal(match.winner_count, weights.length);
  assert.deepEqual(match.winner_weights, [...weights, ...Array(12 - weights.length).fill(0)], "wrong prize terms");
  const pool = entry * BigInt(count);
  assert.equal(BigInt(match.pool.toString()), pool);
  owned(vaultInfo, TOKEN_PROGRAM_ID);
  const tokens = unpackAccount(vault, vaultInfo);
  assert(tokens.isInitialized && !tokens.isFrozen && tokens.owner.equals(matchKey)
    && tokens.mint.equals(mint) && !tokens.delegate && !tokens.closeAuthority
    && tokens.amount >= pool, "invalid escrow vault");

  // Arrival order in a room can differ from collection order. Never use the
  // room index to look up a wallet in an on-chain ranking.
  const chainOrder = players.map(p => p.key.toBase58());
  const destinations = players.map(p => p.token_account.toBase58());
  for (const keys of [chainOrder, destinations, room]) {
    assert(!keys.includes(PublicKey.default.toBase58()) && new Set(keys).size === count, "duplicate or zero seat");
  }
  const toChain = room.map(wallet => chainOrder.indexOf(wallet));
  assert(toChain.every(slot => slot >= 0), "room differs from collected roster");
  const toRoom = chainOrder.map(wallet => room.indexOf(wallet));
  const hash = createHash("sha256").update("ratpool-comparison-v1").update(genesis)
    .update(escrow.toBuffer()).update(matchKey.toBuffer()).update(mint.toBuffer()).update(vault.toBuffer())
    .update(u64(id)).update(u64(collectedAt)).update(u64(entry)).update(u64(match.refund_after))
    .update(match.fee_wallet.toBuffer()).update(Buffer.from([match.economy_version, count]));
  for (const p of players) hash.update(p.key.toBuffer()).update(p.token_account.toBuffer());
  return Object.freeze({
    collectionHash: hash.digest("hex"), observedSlot: context.slot,
    wallets: Object.freeze(chainOrder), toChain: Object.freeze(toChain), toRoom: Object.freeze(toRoom),
    entry, pool, refundAfter: BigInt(match.refund_after.toString()),
  });
}
