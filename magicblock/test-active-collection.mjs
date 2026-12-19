// Consume ephemeral fixtures written by the compiled-program test. No RPC.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { PublicKey } from "@solana/web3.js";
import { TOKEN_PROGRAM_ID } from "@solana/spl-token";
import { comparison } from "./collection-reference.mjs";
import {
  readActiveCollection,
  readFinalCollection,
  readLocalCollection,
  readLocalFinalCollection,
} from "./collected-roster.mjs";
import { collectionSession } from "./collection-session.mjs";
import { openContestStorage } from "./local-contest-storage.mjs";

const escrow = new PublicKey(
  JSON.parse(readFileSync(new URL("../src/chain/idl/ratpool_escrow.json", import.meta.url))).address,
);
const delegation = new PublicKey("DELeGGvXpWV2fqJUhqcF5ZSYMS4JTLjteaAMARRSaeSh");
for (const n of [2, 40]) {
  const file = (name) => readFileSync(join(process.env.RATPOOL_COLLECTION_FIXTURES, String(n), name));
  const active = file("active"),
    record = file("record"),
    delegated = file("delegated");
  const game = new PublicKey(record.subarray(40, 72));
  const validator = new PublicKey(record.subarray(8, 40));
  const clock = Buffer.alloc(40);
  clock.writeBigInt64LE(1800000005n, 32);
  const options = {
    id: file("id").readBigUInt64LE(),
    collectedAt: 1800000000n,
    minContextSlot: 42,
    mint: new PublicKey(file("vault").subarray(0, 32)),
    delivery: new PublicKey(active.subarray(126, 158)),
    initial: 16,
    validator,
    room: Array.from({ length: n }, (_, i) =>
      new PublicKey(active.subarray(262 + 32 * i, 294 + 32 * i)).toBase58(),
    ).reverse(),
  };
  const [key] = PublicKey.findProgramAddressSync(
    [Buffer.from("ratpool-collection-v1"), active.subarray(12, 44), active.subarray(44, 52)],
    game,
  );
  const base = {
    getGenesisHash: async () => "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG",
    async getMultipleAccountsInfoAndContext(keys, settings) {
      assert.equal(settings.commitment, "finalized");
      assert(keys[4].equals(key));
      assert(
        keys[5].equals(
          PublicKey.findProgramAddressSync([Buffer.from("delegation"), key.toBuffer()], delegation)[0],
        ),
      );
      return {
        context: { slot: 43 },
        value: [
          { owner: escrow, data: file("config") },
          { owner: escrow, data: file("match") },
          { owner: TOKEN_PROGRAM_ID, data: file("vault") },
          { owner: new PublicKey("Sysvar1111111111111111111111111111111111111"), data: clock },
          { owner: delegation, data: delegated },
          { owner: delegation, data: record },
        ],
      };
    },
  };
  const er = {
    getIdentity: async () => validator.toBase58(),
    async getAccountInfo(address, commitment) {
      assert(address.equals(key) && commitment === "confirmed");
      return { owner: game, data: active };
    },
  };
  const identity = await readActiveCollection(base, er, options);
  assert.equal(identity.toChain[0], n - 1);
  assert.equal(identity.start, 1800000005000);
  assert.equal(identity.deadline, identity.start + (n === 2 ? 180000 : 600000));
  const storage = openContestStorage(":memory:");
  try {
    const session = collectionSession(storage, identity, () => assert.fail("offline"));
    session.ingest(1, [{ type: "tick", zone: 16, at: identity.start + 1000 }]);
    assert.equal(session.progress().appended, 1);
  } finally {
    storage.close();
  }
  await assert.rejects(
    readActiveCollection(base, { ...er, getIdentity: async () => "wrong" }, options),
    /validator/,
  );
  await assert.rejects(readActiveCollection(base, er, { ...options, initial: 1 }), /identity/);
  for (const [data, index] of [
    [record, 8],
    [record, 40],
    [delegated, 12],
    [delegated, 125],
    [active, 0],
    [active, 92],
    [active, 126],
    [active, 158],
    [active, 225],
    [active, 234],
    [active, 242],
    [active, 262],
  ]) {
    data[index] ^= 1;
    await assert.rejects(readActiveCollection(base, er, options), assert.AssertionError);
    data[index] ^= 1;
  }
  const pin = key.toBase58();
  const local = { ...base, rpcEndpoint: "http://127.0.0.1:8899", getGenesisHash: async () => pin };
  const rollup = { ...er, rpcEndpoint: "http://127.0.0.1:7799" };
  assert.deepEqual(await readLocalCollection(local, rollup, options, pin), identity);
  await assert.rejects(readActiveCollection(local, rollup, options), /wrong cluster/);
  await assert.rejects(readLocalCollection(local, rollup, options, game.toBase58()), /wrong cluster/);
  assert.throws(() => readLocalCollection(base, rollup, options, pin));
  assert.throws(() => readLocalCollection(local, er, options, pin));
  const devnet = await base.getGenesisHash();
  assert.throws(() => readLocalCollection(local, rollup, options, devnet));

  // Use compiled active account headers with synthetic terminal tails. Cover
  // both encoding versions without depending on a generated Anchor IDL.
  for (const name of n === 2 ? ["ranked", "refund"] : ["capacity"]) {
    const { frames, expected } = comparison(name);
    const last = frames.reduce((num, f) => num + f.events.length, 0);
    const bytes = Buffer.from(active);
    bytes[222] = n === 2 ? 1 : 2;
    bytes[225] = expected.phase;
    bytes.writeBigUInt64LE(BigInt(last), 250);
    let offset = 262 + 32 * n;
    bytes.fill(0, offset);
    function vector(width, items) {
      offset = bytes.writeUInt32LE(items.length, offset);
      for (const item of items) offset = bytes.writeUIntLE(item, offset, width);
    }
    vector(4, n === 2 ? expected.scores : []);
    vector(4, n === 2 ? expected.health : []);
    const orderAt = offset + 4;
    vector(1, expected.order);
    vector(2, n === 2 ? expected.skulls : []);
    const prizesAt = offset;
    for (const amount of [...expected.amounts, expected.fee])
      offset = bytes.writeBigUInt64LE(BigInt(amount), offset);
    const packed = [];
    if (n > 2)
      for (let x of [...expected.scores, ...expected.health, ...expected.skulls]) {
        while (x >= 127) {
          packed.push(128 + (x % 127));
          x = Math.floor(x / 127);
        }
        packed.push(x + 1);
      }
    vector(1, packed);
    const returned = { owner: game, data: bytes };
    const finalBase = {
      ...base,
      async getMultipleAccountsInfoAndContext(keys, settings) {
        assert.equal(keys.length, 5);
        const res = await base.getMultipleAccountsInfoAndContext(
          [
            ...keys,
            PublicKey.findProgramAddressSync([Buffer.from("delegation"), key.toBuffer()], delegation)[0],
          ],
          settings,
        );
        res.value.splice(4, 2, returned);
        return res;
      },
    };
    const read = () => readFinalCollection(finalBase, options, identity, last);
    clock.writeBigInt64LE(1800000005n, 32);
    await assert.rejects(read(), /clock/);
    clock.writeBigInt64LE(BigInt(identity.deadline / 1000), 32);
    assert.deepEqual(await read(), { ...expected, last });
    const loopback = {
      ...local,
      getMultipleAccountsInfoAndContext: finalBase.getMultipleAccountsInfoAndContext,
    };
    assert.deepEqual(await readLocalFinalCollection(loopback, options, identity, last, pin), {
      ...expected,
      last,
    });
    await assert.rejects(readFinalCollection(loopback, options, identity, last), /wrong cluster/);
    await assert.rejects(readFinalCollection(finalBase, options, identity, last + 1), /sequence/);
    await assert.rejects(readFinalCollection(finalBase, options, { ...identity, context: "wrong" }, last));
    returned.owner = delegation;
    await assert.rejects(read(), /owner/);
    returned.owner = game;
    for (const pos of [
      0,
      12,
      44,
      52,
      84,
      92,
      124,
      125,
      126,
      158,
      190,
      222,
      225,
      226,
      234,
      242,
      250,
      258,
      262,
      orderAt - 4,
      prizesAt,
      prizesAt + 56,
      prizesAt + 64,
      bytes.length - 1,
    ]) {
      bytes[pos] ^= 1;
      await assert.rejects(read(), undefined, "accepted byte change at " + pos);
      bytes[pos] ^= 1;
    }
    if (expected.order.length) {
      bytes[orderAt] = bytes[orderAt + 1];
      await assert.rejects(read(), /permutation/);
      bytes[orderAt] = expected.order[0];
      [bytes[orderAt], bytes[orderAt + 1]] = [bytes[orderAt + 1], bytes[orderAt]];
      await assert.rejects(read(), /rank order/);
    }
    clock.writeBigInt64LE(1800001800n, 32);
    await assert.rejects(read(), /window/);
    console.log(
      "PASS",
      n,
      name,
      "active and final readers, cluster isolation, clock, ownership and receipt mutations",
    );
  }
}
