// A real Room class under a synthetic clock. No RPC, private keys or network.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { ARENA_SEWER } from "../src/arena/arenas.ts";
import { roomContest } from "../magicblock/room-contest.mjs";
import { collectionSession } from "../magicblock/collection-session.mjs";
import { ContestOutbox, RECORD_COLLECTION } from "../magicblock/contest-outbox.mjs";
import { openContestStorage } from "../magicblock/local-contest-storage.mjs";

const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("vite/package.json"))("esbuild");
const bundle = await build({ entryPoints: ["server/src/room.ts"], platform: "node",
  bundle: true, packages: "external", format: "cjs", write: false });
const exports = {};
new Function("module", "require", bundle.outputFiles[0].text)(exports, require);
const { Room } = exports.exports;
const storage = openContestStorage(":memory:");
const start = 1800000000000, deadline = start + 180000;
// Reverse room order deliberately. Compare in the order used by the program.
const config = { start, deadline, initial: 16, toChain: [1, 0] };
const queue = new ContestOutbox(storage, "comparison", 256);
const identity = { ...config, address: "12".repeat(32), context: "34".repeat(32) };
const open = () => collectionSession(storage, identity, () => assert.fail("offline"), 256);
let session = open();
const bound = new ContestOutbox(storage, identity.address, 256, RECORD_COLLECTION);
const noop = () => {};
const original = Date.now;
let at = start;
const rows = [];
const trace = [];
try {
  Date.now = () => at;
  const room = new Room({ storage: {} }, { REPEAT_KILL_SECONDS: "8", COMBAT_CHECKS: "off" });
  const seats = [0, 1].map(slot => ({ ...room.freshBody(), slot, connected: true,
    staked: true, wallet: "fixture-" + slot, x: 0, y: 0, last: { x: 0, y: 0 }, trail: [] }));
  Object.assign(room, { mode: "pool", phase: "countdown", dynamic: true, tier: "t1",
    seats, zones: ARENA_SEWER.zones, startsAt: start, endsAt: deadline, send: noop,
    broadcast: noop, scheduleAlarm: noop, scheduleEnd: noop, log: noop, persist: noop,
    publish: noop, electHost: noop });
  room.goLive();
  room.zoneIdx = config.initial;
  const rotation = room.rotateZone.bind(room);
  room.rotateZone = now => {
    const next = room.zoneIdx === 16 ? 0 : 16;
    rotation(now);
    room.zoneIdx = next;
  };
  const accept = roomContest(queue, config);
  const observe = e => {
    trace.push(e);
    session.ingest(trace.length, [e]);
    return accept(e);
  };
  room.healthObserver = observe;
  const hit = d => room.onHit(seats[0], { a: 0, v: 1, d, k: "b" }, at);
  let next = 1;
  for (let second = 1; second < 180; second++) {
    at = start + second * 1000 - 250;
    if (second === 1 || second === 4) hit(100); // first is spawn protected
    if (second === 7) room.onEvent(seats[1], { k: "respawn", s: 1, ...room.arena().spawnPoints[0] });
    if (second === 10) hit(8.75);
    if (second === 11) {
      const id = room.arena().pickups.findIndex(p => p.kind === "health");
      Object.assign(seats[1], room.pickupAt(id));
      room.onEvent(seats[1], { k: "pickup", s: 1, id });
    }
    if (second === 14 || second === 16) {
      seats[0].connected = second === 16;
      seats[0].zonePositionAt = undefined;
      observe({ type: "connection", slot: 0, online: seats[0].connected, at });
    }
    // Sample at the accepted-input boundary. Skip two seconds to exercise TTL.
    if (second !== 23 && second !== 24) {
      for (const seat of seats) {
        if (!seat.connected || seat.dead) continue;
        const { x, y } = room.zones[seat.slot && second > 11 ? 0 : 16];
        Object.assign(seat, { x, y, zonePositionAt: at });
        observe({ type: "position", slot: seat.slot, x, y, at });
      }
    }
    if (second === 90) session = open(); // recover unflushed positions
    at += 250;
    room.tick();
    observe({ type: "tick", zone: room.zoneIdx, at });
    const end = queue.progress().appended;
    while (next <= end) {
      const item = queue.lookup(next);
      const other = Buffer.from(bound.lookup(next).payload);
      assert.deepEqual([...other.subarray(0, 8)], [...RECORD_COLLECTION]);
      assert.deepEqual(other.subarray(8), Buffer.from(item.payload).subarray(8));
      const fields = [second, Buffer.from(item.payload).toString("hex")];
      if (item.last_seq === end) fields.push(seats[1].score, seats[0].score,
        Math.round(seats[1].hp * 1000), Math.round(seats[0].hp * 1000));
      rows.push(fields.join(" "));
      next = item.last_seq + 1;
    }
  }
  assert.equal(observe({ type: "finish", at: deadline }), next - 1);
  assert.deepEqual(trace.filter(e => ["damage","heal","respawn"].includes(e.type))
    .map(e => e.type), ["damage","respawn","damage","heal"]);
  assert.equal(open().progress().final, next - 1);
  assert.throws(() => session.finishSequence(), /incomplete/);
  const recovered = roomContest(queue, config);
  for (const e of trace) recovered(e);
  assert.throws(() => recovered(trace.at(-1)), /closed/);
  assert.throws(() => roomContest(queue, { ...config, toChain: [0,0] }), /seat mapping/);
  const missing = roomContest(queue, config);
  assert.throws(() => missing({ type: "tick", at: start + 2000, zone: 16 }), /missing/);
  assert.throws(() => missing({ type: "finish", at: deadline }), /closed/);
  assert.throws(() => roomContest(queue, config)({ type: "score", slot: 0, at: start }), /unsupported/);
  if (process.argv[2]) writeFileSync(process.argv[2], rows.join("\n") + "\n", { flag: "wx" });
  console.log("PASS Room to SQLite,", rows.length, "batches,", next - 1, "facts and identical replay");
} finally {
  Date.now = original;
  storage.close();
}
