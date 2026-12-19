// Interpret only the variable tail of a verified Collection. This module
// cannot establish ownership, provenance, completeness or finality by itself.
import assert from "node:assert/strict";
import { grossShares } from "../src/state/payout.ts";
import { unpackStats } from "./contest-stats.mjs";

export function decodeOutcome(bytes, { wallets, entry }, last) {
  const count = wallets.length,
    phase = bytes[225],
    version = bytes.readUInt16LE(222);
  assert(phase === 3 || phase === 4, "no competitive outcome");
  const ranked = phase === 3;
  const compact = count > 2;
  assert.equal(version, compact ? 2 : 1);
  let offset = 262 + count * 32;
  function vector(width, length) {
    const size = bytes.readUInt32LE(offset);
    offset += 4;
    assert.equal(size, length, "receipt vector length");
    return Array.from({ length }, () => {
      const num = bytes.readUIntLE(offset, width);
      offset += width;
      return num;
    });
  }
  const amount = () => {
    const num = bytes.readBigUInt64LE(offset);
    offset += 8;
    assert(num <= BigInt(Number.MAX_SAFE_INTEGER));
    return Number(num);
  };
  const scores = vector(4, compact ? 0 : count);
  const health = vector(4, compact ? 0 : count);
  const order = vector(1, ranked ? count : 0);
  const skulls = vector(2, ranked && !compact ? count : 0);
  const amounts = Array.from({ length: 7 }, amount),
    fee = amount();
  const size = bytes.readUInt32LE(offset);
  offset += 4;
  assert(size <= (compact ? 11 * count : 0) && offset + size <= bytes.length, "receipt size");
  const snapshot = bytes.subarray(offset, offset + size);
  assert(
    bytes.subarray(offset + size).every((v) => v === 0),
    "trailing data",
  );
  const stats = compact
    ? unpackStats({ version, count, phase, roster: wallets, scores, health, skulls, snapshot })
    : { scores, health, skulls };
  assert(
    stats.health.every((h) => h <= 100000),
    "invalid health",
  );
  assert.equal(
    stats.scores.some((s) => s > 0),
    ranked,
    "scoreless classification",
  );
  assert(new Set(order).size === order.length && order.every((i) => i < count), "invalid rank permutation");
  // Ties follow engine history. Never choose a winner using local seat order.
  for (let i = 1; i < order.length; i++)
    assert(stats.scores[order[i - 1]] >= stats.scores[order[i]], "rank order");
  const pool = entry * BigInt(count);
  const shares = ranked ? grossShares(count) : [];
  assert.equal(BigInt(fee), ranked ? pool / 10n : 0n, "fee");
  amounts.forEach((value, i) =>
    assert.equal(BigInt(value), (pool * BigInt(shares[i] ?? 0)) / 100n, "prize"),
  );
  return { phase, last, ...stats, order, amounts, fee };
}
