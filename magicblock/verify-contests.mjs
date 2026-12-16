// Read-only. Requires only the public receipt file, Node.js and @solana/web3.js.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { Connection, PublicKey } from "@solana/web3.js";

const rpc = new Connection("https://api.devnet.solana.com", "finalized");
assert.equal(await rpc.getGenesisHash(), "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG");
const program = new PublicKey("8SbhbCEviiR2BSTVP8fPKxLmtb93gVKapTRYPWTR2zqB");
const validator = new PublicKey("MEUGGrYPxKk17hCr7wpT6s8dtNokZj5U2L57vjYMS8e");
const receipts = JSON.parse(readFileSync(new URL("./fixtures/contests.json", import.meta.url)));
const digest = (...parts) => {
  const hash = createHash("sha256");
  for (const part of parts) hash.update(part);
  return hash.digest();
};
const outcomes = {
  zone: { phase: 3, events: 185, scores: [15, 10], order: [0, 1] },
  tie: { phase: 3, events: 184, scores: [10, 10], order: [1, 0] },
  refund: { phase: 4, events: 179, scores: [0, 0], order: [] },
};
assert(receipts.length > 0);
const seen = new Set();
for (const { scenario, address, delegate, returned } of receipts) {
  assert(Object.hasOwn(outcomes, scenario) && !seen.has(scenario));
  seen.add(scenario);
  const expected = outcomes[scenario];
  const account = new PublicKey(address);
  const info = await rpc.getAccountInfo(account);
  assert(info && !info.executable && info.owner.equals(program));
  const data = info.data;
  assert.equal(data.length, 1024 + 2 * 184);
  let offset = 0;
  function take(n) {
    assert(offset + n <= data.length);
    offset += n;
    return data.subarray(offset - n, offset);
  }
  function vector(n, size) {
    assert.equal(take(4).readUInt32LE(), n);
    return Array.from({ length: n }, () => take(size).readUIntLE(0, size));
  }
  assert(take(8).equals(digest("account:Contest").subarray(0, 8)));
  const authority = take(32),
    nonce = take(32);
  const [derived] = PublicKey.findProgramAddressSync(
    [Buffer.from("ratpool-blitz-contest-v1"), authority, nonce],
    program,
  );
  assert(derived.equals(account));
  assert(take(32).equals(validator.toBuffer()));
  assert.equal(take(2).readUInt16LE(), 1);
  assert.equal(take(1)[0], 2);
  assert.equal(take(1)[0], expected.phase);
  assert.equal(take(8).readBigUInt64LE(), 1_000_000n);
  const start = take(8).readBigInt64LE();
  assert(start > 0n && take(8).readBigInt64LE() - start === 180000n);
  assert.equal(take(8).readBigUInt64LE(), BigInt(expected.events));
  assert.equal(take(4).readUInt32LE(), 2);
  for (const slot of ["0", "1"]) assert(take(32).equals(digest(nonce, slot)));
  const refund = expected.phase === 4;
  assert.deepEqual(vector(2, 4), expected.scores);
  assert.deepEqual(vector(2, 4), refund ? [100000, 100000] : [100000, 0]);
  assert.deepEqual(vector(expected.order.length, 1), expected.order);
  assert.deepEqual(vector(expected.order.length, 2), refund ? [] : [4, 0]);
  const awards = Array.from({ length: 7 }, () => take(8).readBigUInt64LE());
  assert.deepEqual(awards, [refund ? 0n : 1800000n, 0n, 0n, 0n, 0n, 0n, 0n]);
  assert.equal(take(8).readBigUInt64LE(), refund ? 0n : 200000n);
  assert.equal(take(4).readUInt32LE(), 0);
  const history = await rpc.getSignaturesForAddress(account, { limit: 20 }, "finalized");
  const slots = [delegate, returned].map((sig) => {
    const tx = history.find((h) => h.signature === sig);
    assert(
      tx && tx.confirmationStatus === "finalized" && tx.err === null,
      "Missing finalized Devnet history",
    );
    return tx.slot;
  });
  assert(slots[0] < slots[1]);
  console.log("Verified", scenario, address, expected, slots);
}
