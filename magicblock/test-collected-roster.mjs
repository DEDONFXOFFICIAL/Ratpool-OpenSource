import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import anchor from "@anchor-lang/core";
import { PublicKey, SYSVAR_CLOCK_PUBKEY } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID, ACCOUNT_SIZE } from "@solana/spl-token";
import { readCollectedRoster } from "./collected-roster.mjs";
import { grossShares } from "../src/state/payout.ts";

const idl = JSON.parse(readFileSync(new URL("../src/chain/idl/ratpool_escrow.json", import.meta.url)));
const coder = new anchor.BorshCoder(idl);
const owner = new PublicKey(idl.address);
const bn = (n) => new anchor.BN(n);
const id = 12345n, collectedAt = 1800000000n;
const makeKey = () => PublicKey.unique();
const mint = makeKey(), fee = makeKey();
const [config, configBump] = PublicKey.findProgramAddressSync([Buffer.from("config_v6")], owner);
const [match, bump] = PublicKey.findProgramAddressSync([
  Buffer.from("match_v6"), bn(Number(id)).toArrayLike(Buffer,"le",8),
],owner);
const [vault] = PublicKey.findProgramAddressSync([Buffer.from("vault"),match.toBuffer()],owner);
const configBytes = await coder.accounts.encode("Config", {
  winner_count:7, winner_weights:[10,9,8,6,5,4,3,0,0,0,0,0],
  authority:makeKey(), pending_authority:null, admission:makeKey(), fee_wallet:fee,
  mint, fee_bps:1000, min_players:2, refund_delay:bn(1800), bump:configBump,
});
const players = Array.from({length:40},()=>({
  key:makeKey(), token_account:makeKey(), status:{Collected:{}},
}));
const dropped = {key:makeKey(), token_account:makeKey(), status:{Dropped:{}}};
const genesis = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
async function check(n=2, options={}) {
  const seats = players.slice(0,n);
  const weights = grossShares(n);
  // The Anchor convenience encoder uses a fixed 1,000-byte buffer. Reuse
  // its IDL layout with space for all 50 possible registration records.
  const bytes = Buffer.alloc(4096);
  const size = coder.accounts.accountLayouts.get("Match").layout.encode({
    economy_version:7, winner_count:weights.length, winner_weights:[...weights,...Array(12-weights.length).fill(0)],
    id:bn(Number(id)), entry:bn(1000000), fee_bps:1000, fee_wallet:fee, min_players:2,
    refund_delay:bn(1800), refund_after:bn(Number(collectedAt)+1800), state:{Collected:{}},
    collected_at:bn(Number(collectedAt)), pool:bn(n*1000000), bump,
    players:[dropped,...seats], ...options.match,
  }, bytes);
  const data = Buffer.concat([coder.accounts.accountDiscriminator("Match"), bytes.subarray(0,size)]);
  const tokens=Buffer.alloc(ACCOUNT_SIZE);
  mint.toBuffer().copy(tokens,0);
  (options.vaultOwner ?? match).toBuffer().copy(tokens,32);
  tokens.writeBigUInt64LE(options.balance ?? BigInt(n*1000000),64);
  tokens[108]=1;
  const clock=Buffer.alloc(40);
  clock.writeBigInt64LE(options.now ?? collectedAt+1n,32);
  const connection={
    getGenesisHash:async()=>options.cluster ?? genesis,
    getMultipleAccountsInfoAndContext:async(keys,settings)=>{
      assert.deepEqual(keys,[config,match,vault,SYSVAR_CLOCK_PUBKEY]);
      assert.deepEqual(settings,{commitment:"finalized",minContextSlot:42});
      return {context:{slot:options.slot ?? 43}, value:[
        {owner,data:configBytes},{owner:options.owner ?? owner,data},
        {owner:TOKEN_PROGRAM_ID,data:tokens},
        {owner:new PublicKey("Sysvar1111111111111111111111111111111111111"),data:clock},
      ]};
    },
  };
  return readCollectedRoster(connection,{id,collectedAt,mint,minContextSlot:42,
    room:options.room ?? seats.map(p=>p.key.toBase58()).reverse()});
}
for(let count=2;count<=40;count++) {
  const result=await check(count);
  assert.equal(result.pool,BigInt(count*1000000));
  assert.equal(result.toChain[0],count-1);
  assert.equal(result.toRoom[count-1],0);
  assert(!result.wallets.includes(dropped.key.toBase58()));
}
const first=await check();
assert.equal(first.collectionHash,(await check(2,{room:first.wallets})).collectionHash);
for(const change of [
  {owner:makeKey()},{cluster:"other"},{slot:41},{now:collectedAt+1800n},
  {vaultOwner:makeKey()},{balance:1n},{match:{economy_version:6}},
  {match:{state:{Settled:{}}}},{match:{collected_at:bn(1)}},
  {match:{fee_bps:999}},{match:{pool:bn(1)}},{match:{winner_count:2}},
  {match:{players:[players[0],players[0]]}},{room:[first.wallets[0],first.wallets[0]]},
  {room:[first.wallets[0],dropped.key.toBase58()]},
]) await assert.rejects(check(2,change),assert.AssertionError);
console.log("PASS escrow snapshots for 2-40 seats, room order mapping and 15 invalid snapshots");
