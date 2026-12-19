// Deterministic accepted-input fixtures. No network or signer. Use the actual
// Room class for the reference, and never pass its computed standings to the ER.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { ARENA_SEWER } from "../src/arena/arenas.ts";
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("vite/package.json"))("esbuild");
const bundle = await build({
  stdin: {
    contents: [
      'export { Room } from "./server/src/room.ts"',
      'export { comparePool } from "./src/arena/shared.ts"',
      'export { grossShares, scoreless } from "./src/state/payout.ts"',
      'export { poolSkulls } from "./src/state/skulls.ts"',
      'export { matchSecondsFor } from "./src/state/poolClock.ts"',
    ].join("\n"),
    resolveDir: process.cwd(),
  },
  platform: "node",
  bundle: true,
  packages: "external",
  format: "cjs",
  write: false,
});
const mod = {};
new Function("module", "require", bundle.outputFiles[0].text)(mod, require);
const { Room, comparePool, grossShares, scoreless, poolSkulls, matchSecondsFor } = mod.exports;
const noop = () => {};

// Generate the fixtures synchronously before starting network activity.
// Reverse the room order so the last tie-break cannot use arrival order.
export function comparison(name) {
  assert(["ranked", "capacity", "refund"].includes(name));
  const count = name === "capacity" ? 40 : 2;
  const seconds = matchSecondsFor(null, count);
  const epoch = 1800000000000;
  const startTime = Date.now;
  let at = epoch;
  try {
    Date.now = () => at;
    const room = new Room({ storage: {} }, { REPEAT_KILL_SECONDS: "8", COMBAT_CHECKS: "off" });
    const seats = Array.from({ length: count }, (_, slot) => ({
      ...room.freshBody(),
      slot,
      wallet: "fixture-" + slot,
      connected: true,
      staked: true,
      x: 0,
      y: 0,
      last: { x: 0, y: 0 },
      trail: [],
    }));
    Object.assign(room, {
      mode: "pool",
      phase: "countdown",
      dynamic: true,
      tier: "t1",
      seats,
      zones: ARENA_SEWER.zones,
      startsAt: epoch,
      endsAt: epoch + seconds * 1000,
      send: noop,
      broadcast: noop,
      scheduleAlarm: noop,
      scheduleEnd: noop,
      log: noop,
      persist: noop,
      publish: noop,
      electHost: noop,
    });
    room.goLive();
    room.zoneIdx = 16;
    const rotate = room.rotateZone.bind(room);
    room.rotateZone = (now) => {
      const next = room.zoneIdx === 16 ? 0 : 16;
      rotate(now);
      room.zoneIdx = next;
    };
    const frames = [];
    const chain = [...seats].reverse();
    const hit = (a, v, d) => room.onHit(seats[a], { a, v, d, k: "b" }, at);
    for (let second = 1; second < seconds; second++) {
      const events = [];
      room.healthObserver = (event) => events.push(event);
      at = epoch + second * 1000 - 250;
      if (name === "ranked") {
        if (second === 4) hit(0, 1, 100);
        if (second === 7) room.onEvent(seats[1], { k: "respawn", s: 1, ...room.arena().spawnPoints[0] });
        if (second === 10) hit(0, 1, 8.75);
        if (second === 11) {
          const id = room.arena().pickups.findIndex((p) => p.kind === "health");
          Object.assign(seats[1], room.pickupAt(id));
          room.onEvent(seats[1], { k: "pickup", s: 1, id });
        }
        if (second === 14 || second === 16) {
          seats[0].connected = second === 16;
          seats[0].zonePositionAt = undefined;
          events.push({ type: "connection", slot: 0, online: seats[0].connected, at });
        }
      }
      if (name === "capacity" && second === 12) {
        for (let i = 0; i < 20; i++) hit(i, i + 20, 5);
        assert.equal(events.filter((e) => e.type === "damage").length, 20);
      }
      if (name !== "ranked" || (second !== 23 && second !== 24)) {
        for (const seat of seats) {
          if (!seat.connected || seat.dead) continue;
          const zone = room.zones[name === "ranked" && seat.slot === 1 && second > 11 ? 0 : 16];
          const x = zone.x + (name === "refund" || (count === 40 && seat.slot !== 39) ? zone.w / 2 : 0);
          const y = zone.y;
          Object.assign(seat, { x, y, zonePositionAt: at });
          events.push({ type: "position", slot: seat.slot, x, y, at });
        }
      }
      at += 250;
      room.tick();
      events.push({ type: "tick", at, zone: room.zoneIdx });
      frames.push({
        second,
        events: events.map((e) => ({ ...e, at: e.at - epoch })),
        scores: chain.map((s) => s.score),
        health: chain.map((s) => Math.round(s.hp * 1000)),
      });
    }
    const draw = scoreless(seats);
    assert.equal(draw, name === "refund");
    const order = draw
      ? []
      : chain
          .map((s, slot) => ({ ...s, slot }))
          .sort(comparePool)
          .map((s) => s.slot);
    const amounts = Array(7).fill(0);
    if (!draw) grossShares(count).forEach((percent, i) => (amounts[i] = count * 10000 * percent));
    const expected = {
      phase: draw ? 4 : 3,
      scores: frames.at(-1).scores,
      health: frames.at(-1).health,
      order,
      skulls: order.map((_, i) => poolSkulls(i + 1, 1, count)),
      amounts,
      fee: draw ? 0 : count * 100000,
    };
    return { frames, expected };
  } finally {
    Date.now = startTime;
  }
}
