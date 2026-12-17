// No signing or network. Advance each timer explicitly so slow CI is harmless.
import assert from "node:assert/strict";
import { watchEntry } from "../src/chain/entryConfirmation.ts";

const set = globalThis.setTimeout, clear = globalThis.clearTimeout;
const timers = new Map();
let next = 0;
try {
  globalThis.setTimeout = (fn, ms) => {
    timers.set(++next, { fn, ms });
    return next;
  };
  globalThis.clearTimeout = id => timers.delete(id);
  async function step(ms) {
    assert.equal(timers.size, 1);
    const [[id,timer]] = timers;
    timers.delete(id);
    assert.equal(timer.ms, ms);
    await timer.fn();
  }
  const signal = new AbortController().signal;
  const status = (confirmationStatus, err = null) => ({ confirmationStatus, err });
  const answers = [null, status("processed"), status("confirmed", "failed"), status("confirmed")];
  const conn = { getSignatureStatuses: async ids => {
    assert.deepEqual(ids, ["original"]);
    return { value: [answers.shift()] };
  }};
  const normal = Promise.withResolvers();
  const result = watchEntry(conn, "original", normal.promise, signal);
  for (const ms of [450,650,1000,1500]) await step(ms);
  assert.equal((await result).value.err, null);
  normal.reject(Error("subscription stopped"));
  const stale = Promise.withResolvers();
  const delayed = watchEntry({ getSignatureStatuses: async () => { throw Error("offline"); } },
    "original", stale.promise, signal);
  for (const ms of [450,650,1000,1500]) await step(ms);
  assert.equal(timers.size, 0);
  stale.reject(Error("expired"));
  await assert.rejects(delayed, /expired/);
  assert.equal(await watchEntry(conn, "original", Promise.resolve("normal"), signal), "normal");
  assert.equal(timers.size, 0);
  console.log("PASS entry confirmation, processed and failed states, expiry, RPC outage and early cleanup");
} finally {
  globalThis.setTimeout = set;
  globalThis.clearTimeout = clear;
}
