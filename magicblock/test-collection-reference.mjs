import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { comparison } from "./collection-reference.mjs";
const realNow = Date.now;
for (const [name, ticks, events, hash] of [
  ["ranked", 179, 534, "922b836765b19962f54550197bca259ea5cf08a5281bab380ff0b53aadfa5f6d"],
  ["refund", 179, 537, "5f59986206a28ef1d55bd7f293176871a773dcfca52d14a6d9ebff2cc3e6d350"],
  ["capacity", 599, 24579, "2d3451f781ce060f618f9185666ce535b204baa59f84adcba43e2a6ae7133478"],
]) {
  const run = comparison(name);
  assert.equal(Date.now, realNow);
  assert.equal(run.frames.length, ticks);
  assert.equal(
    run.frames.reduce((sum, f) => sum + f.events.length, 0),
    events,
  );
  assert.equal(createHash("sha256").update(JSON.stringify(run)).digest("hex"), hash, name);
  console.log("PASS", name, ticks, "ticks", events, "facts and frozen outcomes");
}
