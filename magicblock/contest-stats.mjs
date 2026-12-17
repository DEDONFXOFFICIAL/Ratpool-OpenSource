// Decode terminal stats only after verifying the account owner and identity.
// Version 2 keeps the original roster, ranked slots, amounts and fee in place.
export function unpackStats(account) {
  const { count, phase, snapshot } = account;
  if (account.version !== 2 || !Number.isInteger(count) || count < 3 || count > 40 ||
      ![3,4].includes(phase) || account.roster.length !== count ||
      account.scores.length || account.health.length || account.skulls.length) {
    throw Error("Invalid compact receipt");
  }
  let i = 0;
  function read(max) {
    let value = 0;
    for (let scale = 1; scale <= max; scale *= 127) {
      const byte = snapshot[i++];
      if (!Number.isInteger(byte) || byte < 1 || byte > 254) break;
      value += ((byte - 1) % 127) * scale;
      if (value > max || (scale > 1 && byte === 1)) break;
      if (byte <= 127) return value;
    }
    throw Error("Invalid packed statistic");
  }
  const vector = max => Array.from({ length: count }, () => read(max));
  const scores = vector(0xffffffff);
  const health = vector(100000);
  const skulls = phase === 3 ? vector(65535) : [];
  if (i !== snapshot.length) throw Error("Unexpected trailing statistics");
  return { scores, health, skulls };
}
