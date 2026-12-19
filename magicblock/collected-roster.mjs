// Read-only comparison input for M3. No instruction builder, signer, or payout
// authority. An escrow program must enforce its own checks before any cutover.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import anchor from "@anchor-lang/core";
import { PublicKey, SYSVAR_CLOCK_PUBKEY } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, unpackAccount } from "@solana/spl-token";
import { ARENA_SEWER } from "../src/arena/arenas.ts";
import { matchSecondsFor, COUNTDOWN_SECONDS } from "../src/state/poolClock.ts";
import { decodeOutcome } from "./collection-outcome.mjs";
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
export async function readCollectedRoster(connection, options) {
  return (await snapshot(connection, options, [])).roster;
}

async function snapshot(connection, { id, collectedAt, mint, room, minContextSlot }, extra, expectedGenesis = genesis) {
  assert.equal(typeof id, "bigint");
  assert.equal(typeof collectedAt, "bigint");
  assert(collectedAt > 0n && mint instanceof PublicKey && !mint.equals(PublicKey.default));
  assert(Number.isSafeInteger(minContextSlot) && minContextSlot > 0);
  assert.equal(await connection.getGenesisHash(), expectedGenesis, "wrong cluster");
  const [configKey, configBump] = derive(Buffer.from("config_v6"));
  const [matchKey, bump] = derive(Buffer.from("match_v6"), u64(id));
  const [vault] = derive(Buffer.from("vault"), matchKey.toBuffer());
  const { context, value: [configInfo, matchInfo, vaultInfo, clockInfo, ...additional] } =
    await connection.getMultipleAccountsInfoAndContext([configKey, matchKey, vault, SYSVAR_CLOCK_PUBKEY, ...extra],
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
    && tokens.mint.equals(mint) && !tokens.isNative && !tokens.delegate && !tokens.closeAuthority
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
  const hash = createHash("sha256").update("ratpool-comparison-v1").update(expectedGenesis)
    .update(escrow.toBuffer()).update(matchKey.toBuffer()).update(mint.toBuffer()).update(vault.toBuffer())
    .update(u64(id)).update(u64(collectedAt)).update(u64(entry)).update(u64(match.refund_after))
    .update(match.fee_wallet.toBuffer()).update(Buffer.from([match.economy_version, count]));
  for (const p of players) hash.update(p.key.toBuffer()).update(p.token_account.toBuffer());
  const roster = Object.freeze({
    collectionHash: hash.digest("hex"), observedSlot: context.slot,
    wallets: Object.freeze(chainOrder), toChain: Object.freeze(toChain), toRoom: Object.freeze(toRoom),
    entry, pool, refundAfter: BigInt(match.refund_after.toString()),
  });
  return { now, roster, matchBytes: matchInfo.data, vault, additional };
}

const engine = new PublicKey("8SbhbCEviiR2BSTVP8fPKxLmtb93gVKapTRYPWTR2zqB");
const delegation = new PublicKey("DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh");
const seed = Buffer.from("ratpool-collection-v1");
const digest = (...parts) => parts.reduce((hash, part) => hash.update(part), createHash("sha256")).digest();
const discriminator = digest("account:Collection").subarray(0, 8);
const map = digest("ratpool-sewer-v1", ...ARENA_SEWER.zones.map(({x,y,w,h}) => {
  const bytes = Buffer.alloc(16);
  bytes.writeInt32LE(x); bytes.writeInt32LE(y, 4);
  bytes.writeUInt32LE(w, 8); bytes.writeUInt32LE(h, 12);
  return bytes;
}));

// Read-only comparison gate. Keep the expected operator, validator, initial
// zone, mint and room order in trusted server configuration. The ER adapter
// must read identity and account state from the same pinned endpoint.
export function readActiveCollection(base, er, options) {
  return verifyActive(base, er, options, genesis);
}

// Local test ledgers have a fresh genesis on each run. Never relax the
// Devnet reader or accept a remote endpoint for the local fixture.
export function readLocalCollection(base, er, options, pinnedGenesis) {
  assert.equal(er.rpcEndpoint, "http://127.0.0.1:7799");
  localGenesis(base, pinnedGenesis);
  return verifyActive(base, er, options, pinnedGenesis);
}

function localGenesis(base, pinnedGenesis) {
  assert.equal(base.rpcEndpoint, "http://127.0.0.1:8899");
  assert(typeof pinnedGenesis === "string" && pinnedGenesis !== genesis &&
    new PublicKey(pinnedGenesis).toBase58() === pinnedGenesis);
}

async function verifyActive(base, er, options, expectedGenesis) {
  const { key, validator, initial, collectedAt, source } = binding(options);
  const [record] = PublicKey.findProgramAddressSync([Buffer.from("delegation"), key.toBuffer()], delegation);
  const { roster, matchBytes, vault, additional } = await snapshot(base, options, [key, record], expectedGenesis);
  const delegated = owned(additional[0], delegation);
  const proof = owned(additional[1], delegation);
  assert(proof.length === 96 && proof.readBigUInt64LE() === 100n &&
    proof.subarray(8, 40).equals(validator.toBuffer()) && proof.subarray(40, 72).equals(engine.toBuffer()),
    "wrong delegation");
  assert.equal(await er.getIdentity(), validator.toBase58(), "wrong validator");
  const active = owned(await er.getAccountInfo(key, "confirmed"), engine);
  const { n, nonce, checkAccount } = collectionChecks(options, source, roster, matchBytes, vault);
  checkAccount(delegated, 1);
  checkAccount(active, 1);
  assert.equal(active[225], 2, "collection not running");
  assert([1,2].includes(delegated[225]), "terminal collection");
  const start = Number(active.readBigInt64LE(234)), deadline = Number(active.readBigInt64LE(242));
  assert(Number.isSafeInteger(start) && Number.isSafeInteger(deadline) &&
    start >= (Number(collectedAt) + COUNTDOWN_SECONDS) * 1000 &&
    deadline === start + matchSecondsFor(null, n) * 1000 &&
    BigInt(deadline) < roster.refundAfter * 1000n, "collection clock");
  if (delegated[225] === 2) assert(delegated.subarray(234,250).equals(active.subarray(234,250)), "clock changed");
  const observedSequence = Number(active.readBigUInt64LE(250));
  assert(Number.isSafeInteger(observedSequence), "invalid sequence");
  return Object.freeze({ observedSequence, address:key.toBuffer().toString("hex"), context:nonce.toString("hex"),
    start, deadline, initial, toChain:roster.toChain });
}

function binding(options) {
  const { id, collectedAt, mint, delivery, validator, initial } = options;
  for (const key of [delivery, validator]) assert(key instanceof PublicKey && !key.equals(PublicKey.default));
  assert(!delivery.equals(validator) && Number.isInteger(initial) && initial >= 0 && initial < 17);
  const [source] = derive(Buffer.from("match_v6"), u64(id));
  const [key] = PublicKey.findProgramAddressSync([seed, source.toBuffer(), u64(collectedAt)], engine);
  return { key, validator, initial, collectedAt, source };
}

function collectionChecks(options, source, roster, matchBytes, vault) {
  const { collectedAt, mint, delivery, validator, initial } = options;
  const n = roster.wallets.length;
  const nonce = digest(seed, engine.toBuffer(), Buffer.from([1, 0]), escrow.toBuffer(), source.toBuffer(),
    matchBytes, mint.toBuffer(), vault.toBuffer(), delivery.toBuffer(), validator.toBuffer(), map, Buffer.from([initial]));
  const checkAccount = (bytes, version) => {
    assert.equal(bytes.length, 1216 + 184 * n, "collection size");
    const prefix = Buffer.concat([discriminator, Buffer.from([1,0,1,0]), source.toBuffer(), u64(collectedAt),
      mint.toBuffer(), u64(roster.refundAfter), map, Buffer.from([initial, 1]), delivery.toBuffer(),
      nonce, validator.toBuffer(), Buffer.from([version,0,n])]);
    assert(bytes.subarray(0, 225).equals(prefix), "collection identity");
    assert.equal(bytes.readBigUInt64LE(226), roster.entry);
    assert.equal(bytes.readUInt32LE(258), n);
    roster.wallets.forEach((wallet, i) => assert(bytes.subarray(262 + 32*i, 294 + 32*i)
      .equals(new PublicKey(wallet).toBuffer()), "wrong wallet order"));
  };
  return { n, nonce, checkAccount };
}

// Comparison only. A v7 receipt never authorizes settlement. identity is the
// frozen active session, and last must come from its completed durable journal.
export function readFinalCollection(base, options, identity, last) {
  return verifyFinal(base, options, identity, last, genesis);
}

export function readLocalFinalCollection(base, options, identity, last, pinnedGenesis) {
  localGenesis(base, pinnedGenesis);
  return verifyFinal(base, options, identity, last, pinnedGenesis);
}

async function verifyFinal(base, options, identity, last, expectedGenesis) {
  const { key, source, initial, collectedAt } = binding(options);
  const { now, roster, matchBytes, vault, additional } = await snapshot(base, options, [key], expectedGenesis);
  const bytes = owned(additional[0], engine);
  const { n, nonce, checkAccount } = collectionChecks(options, source, roster, matchBytes, vault);
  checkAccount(bytes, n === 2 ? 1 : 2);
  assert.equal(identity.address, key.toBuffer().toString("hex"));
  assert.equal(identity.context, nonce.toString("hex"));
  assert.equal(identity.initial, initial);
  assert.deepEqual(identity.toChain, roster.toChain);
  const { start, deadline } = identity;
  assert(Number.isSafeInteger(start) && Number.isSafeInteger(deadline) &&
    start >= (Number(collectedAt) + COUNTDOWN_SECONDS) * 1000 &&
    deadline === start + matchSecondsFor(null,n) * 1000 && BigInt(deadline) <= now * 1000n,
    "invalid final clock");
  assert.equal(bytes.readBigInt64LE(234), BigInt(start));
  assert.equal(bytes.readBigInt64LE(242), BigInt(deadline));
  assert(Number.isSafeInteger(last) && last >= (deadline-start)/1000-1);
  assert.equal(bytes.readBigUInt64LE(250), BigInt(last), "incomplete sequence");
  return decodeOutcome(bytes, roster, last);
}
