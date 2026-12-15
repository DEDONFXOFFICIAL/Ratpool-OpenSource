// Shared release checks that run in this repository.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("vite/package.json"))("esbuild");
const dir = ".probes/dynamic-pools";
mkdirSync(dir, { recursive: true });
await build({ stdin: { contents: [
  'export * from "@/state/payout.ts"', 'export * from "@/state/skulls.ts"',
  'export * from "@/state/poolClock.ts"',
  'export * from "@/economy/EconomyService.ts"', 'export * from "@/state/types.ts"',
].join("\n"), resolveDir:process.cwd() }, platform:"node", bundle:true,
  alias:{"@":process.cwd()+"/src"} , format:"cjs", packages:"external", outfile:dir+"/public-rules.cjs" });
const { grossShares, paidPlaces, poolSkulls, matchSecondsFor, legacyMatchSecondsFor,
  computePayouts, MIN_PLAYERS, MAX_PLAYERS, PRICE_TIERS } = require("../"+dir+"/public-rules.cjs");
assert.equal(MIN_PLAYERS, 2);
assert.equal(MAX_PLAYERS, 40);
for (const { id, entry } of PRICE_TIERS) {
  assert.equal(legacyMatchSecondsFor(id), entry <= 10 ? 300 : 600);
  assert.equal(matchSecondsFor(id), 600);
  assert.equal(matchSecondsFor(id, 24), 480);
  assert.equal(matchSecondsFor(id, 25), 600);
  assert.equal(matchSecondsFor(id, 40), 600);
}
for (const n of [0,1,1.5,41,NaN]) assert.equal(paidPlaces(n),0);
for (let n=2; n<=40; n++) {
  const prizes = n<4 ? [90] : n<7 ? [52,38] : n<10 ? [40,28,22] : n<14 ? [32,24,19,15] :
    n<19 ? [27,21,17,14,11] : n<25 ? [23,19,16,13,11,8] : [20,18,16,12,10,8,6];
  assert.deepEqual(grossShares(n),prizes);
  for (const {entry,id} of PRICE_TIERS) {
    const board = Array.from({length:n},(_,i)=>({rank:i+1}));
    const result = computePayouts(entry,n,board);
    assert.equal(result.fee,entry*n/10);
    assert.equal(Math.round(result.ranked.reduce((a,b)=>a+b.payout,result.fee)*100),entry*n*100);
    for (const {rank,payout} of result.ranked) {
      assert.equal(payout,entry*n*(prizes[rank-1]??0)/100);
      if (payout) assert.ok(payout>=entry*1.5);
      else assert.equal(poolSkulls(rank,entry,n), Math.floor(10*Math.min(24,n-1)/24));
    }
    const minutes=n<4?3:n<7?4:n<10?5:n<15?6:n<20?7:n<25?8:10;
    assert.equal(matchSecondsFor(id,n),minutes*60);
  }
}
console.log("PASS: all 156 v7 payout and timer combinations.");
