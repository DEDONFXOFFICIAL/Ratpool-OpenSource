import assert from "node:assert/strict";
import { unpackStats } from "./contest-stats.mjs";

const fixture = {
  version: 2, phase: 3, count: 3, roster: [1,2,3],
  scores: [], health: [], skulls: [],
  snapshot: [1,127,128,2, 179,153,7,1,2, 5,1,1],
};
assert.deepEqual(unpackStats(fixture), {
  scores: [0,126,127], health: [100000,0,1], skulls: [4,0,0],
});
const draw = { ...fixture, phase: 4, snapshot: [1,1,1,...fixture.snapshot.slice(4,9)] };
assert.deepEqual(unpackStats(draw).skulls, []);
for (const change of [
  { phase: 5 }, { version: 1 }, { count: 40 }, { health: [0] },
  { snapshot: fixture.snapshot.slice(1) }, { snapshot: [...fixture.snapshot, 1] },
  ...[0, 255, 128].map(byte => ({ snapshot: [byte, ...fixture.snapshot.slice(1)] })),
  { snapshot: [128, 1, ...fixture.snapshot.slice(1)] },
  { snapshot: [1,1,1,180,153,7,1,2,5,1,1] },
]) assert.throws(() => unpackStats({ ...fixture, ...change }));
console.log("PASS packed scoreboard, refund, bounds, malformed bytes and phase checks");
