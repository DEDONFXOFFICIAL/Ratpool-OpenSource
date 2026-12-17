// Offline, in-memory rooms with synthetic wallets. No funds or network.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { generateKeyPairSync, verify } from "node:crypto";
import bs58 from "bs58";
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("vite/package.json"))("esbuild");
const dir = ".probes/dynamic-pools";
mkdirSync(dir, { recursive: true });
await build({ stdin: { contents: [
  'export * from "./src/state/payout.ts"', 'export * from "./src/state/skulls.ts"',
  'export * from "./src/arena/shared.ts"', 'export * from "./server/src/room.ts"',
  'export * from "./src/economy/EconomyService.ts"', 'export * from "./src/state/types.ts"',
].join("\n"), resolveDir:process.cwd() }, platform:"node", bundle:true,
  format:"cjs", packages:"external", outfile:dir+"/rules.cjs" });
const { Room, paidPlaces, scoreless, comparePool, matchSecondsFor, PRICE_TIERS } = require("../"+dir+"/rules.cjs");
await import("./test-pool-policy.mjs");
const { privateKey, publicKey } = generateKeyPairSync("ed25519");
const env={ ROOM_SIGNING_KEY:privateKey.export({type:"pkcs8",format:"der"}).toString("base64"),
  ESCROW_PROGRAM:bs58.encode(Buffer.alloc(32,91)), API_URL:"https://fixture.invalid" };
const noop=()=>{};
const originalFetch=globalThis.fetch;
const originalTimer=globalThis.setTimeout;
const calls=[];
function roomOf(n) {
  const events=[], store=new Map();
  const storage={get:async k=>store.get(k),put:async (k,v)=>store.set(k,structuredClone(v)),
    delete:async k=>store.delete(k), setAlarm:async()=>{}};
  const room=new Room({storage},env);
  return Object.assign(room,{ mode:"pool",tier:"t1",phase:"filling",matchId:"123",fillEndsAt:Date.now()-10,
    seats:Array.from({length:n},(_,slot)=>({slot,connected:true,staked:true, ...room.freshBody(),
      wallet:bs58.encode(Buffer.alloc(32,slot+1))})),events,store,
    publish:noop,reportCombat:noop,startTimer:noop,scheduleAlarm:noop,scheduleEnd:noop,
    send:noop,send_error:noop,log:noop,broadcast:e=>events.push(e),persist:noop,
    welcomeFor:()=>({}),electHost:noop,close:noop });
}
let collected,failOnce=false;
globalThis.fetch=async (url,opts)=>{
  const req=JSON.parse(opts.body);
  if(url.endsWith("/collect")) {
    assert.equal(req.min,2);
    return Response.json({started:true,collected,collectedAt:123456,economyVersion:7,winnerCount:paidPlaces(collected),
      players:req.wallets.map((wallet,i)=>({wallet,status:i<collected?"collected":"dropped"}))});
  }
  assert.ok(url.endsWith("/settle"));
  calls.push(req);
  const msg=Buffer.from(req.signed.message,"base64");
  assert.ok(verify(null,msg,publicKey,Buffer.from(req.signed.signature,"base64")));
  assert.equal(msg.subarray(0,17).toString(),req.draw?"ratpool-refund-v7":"ratpool-settle-v6");
  assert.equal(msg.readBigUInt64LE(49),123n);
  assert.equal(msg.readBigInt64LE(57),123456n);
  assert.equal(msg[65],req.draw?0:paidPlaces(collected));
  if(failOnce){failOnce=false;return new Response("outage",{status:503})}
  return Response.json(req.draw?{refunded:true}:{signature:"test",pool:collected*1e6,fee:collected*1e5,amounts:{}});
};
try {
  globalThis.setTimeout=(f,ms,...args)=>ms===30000?0:originalTimer(f,ms,...args);
  const solo=roomOf(1);
  await solo.judgeFill();
  assert.equal(solo.phase,"filling");
  assert.equal(calls.length,0);
  for (const n of [2,3,4,6,7,10,14,15,19,20,24,25,40]) {
    collected=n;
    const room=roomOf(Math.min(40,n+1));
    await room.judgeFill();
    assert.equal(room.phase,"countdown");
    assert.equal(room.seats.length,n);
    assert.equal(room.endsAt-room.startsAt,matchSecondsFor("t1",n)*1000);
    room.phase="live";
    const [firstSeat,secondSeat]=room.seats;
    room.kill(firstSeat,secondSeat,1000);
    room.kill(secondSeat,firstSeat,1000);
    assert.equal(room.ranking()[0].slot,1);
    assert.ok(comparePool(room.scores()[1],room.scores()[0])<0);
    await room.end();
    assert.equal(calls.at(-1).ranking[0],secondSeat.wallet);
    assert.equal(room.store.size,0);
  }
  collected=2;
  const draw=roomOf(2);
  await draw.judgeFill();
  draw.phase="live";
  draw.kill(draw.seats[0],draw.seats[0],200);
  assert.ok(scoreless(draw.ranking()));
  failOnce=true;
  await draw.end();
  assert.equal(draw.events.at(-1).draw,"pending");
  assert.equal(draw.store.size,1);
  const job=[...draw.store.values()][0];
  assert.equal(job.draw,true);
  await draw.pay(job);
  assert.equal(draw.store.size,0);
  assert.equal(calls.at(-1).draw,true);
  assert.deepEqual(calls.at(-1).ranking,[]);
  const zone=roomOf(2);
  await zone.judgeFill();
  zone.phase="live";
  zone.seats[1].score=1;
  assert.ok(!scoreless(zone.ranking()));
  await zone.end();
  assert.ok(!calls.at(-1).draw);
  assert.equal(calls.at(-1).ranking[0],zone.seats[1].wallet);
  assert.equal(zone.events.at(-1).signature,"test");
  const slow=roomOf(2);
  await slow.judgeFill();
  slow.phase="live";
  slow.seats[0].score=5;
  let release, started=0;
  const blocked=new Promise(resolve=>{release=resolve;});
  const pay=slow.pay.bind(slow);
  slow.pay=async job=>{ started++; await blocked; return pay(job); };
  let endReply;
  const board=new Promise(resolve=>{endReply=resolve;});
  slow.broadcast=e=>{if(e.type==="end")endReply(e);};
  const done=slow.end();
  let timeout;
  try {
    const early=await Promise.race([board,new Promise((_,reject)=>{
      timeout=originalTimer(()=>reject(Error("Result board blocked by settlement")),4500);
    })]);
    assert.equal(early.ranking[0].score,5);
    assert.equal(early.signature,null);
    assert.equal(slow.store.size,1);
  } finally { clearTimeout(timeout); release(); }
  await done;
  assert.equal(started,1);
  assert.equal(slow.store.size,0);
} finally { globalThis.fetch=originalFetch; globalThis.setTimeout=originalTimer; }
// If opening the DB row failed, repair it before closing escrow. The
// scheduled sweep can see only refunded statuses after an interrupted call.
await build({ entryPoints:["api/_refund.ts"], platform:"node", bundle:true,
  format:"cjs", external:["@solana/*","@anchor-lang/*","tweetnacl","@noble/*"], outfile:dir+"/refund.cjs",
  define:{"process.env.SUPABASE_URL":JSON.stringify("https://offline.invalid"),
          "process.env.SUPABASE_SERVICE_ROLE_KEY":JSON.stringify("test")} });
const { recordRefund, refundAll } = require("../"+dir+"/refund.cjs");
const refunded = { state:{cancelled:{}}, economyVersion:7, collectedAt:1000, entry:1000000n,
  winnerCount:1, winnerWeights:[90,0,0,0,0,0,0],
  players:["collected","refunded","dropped"].map(status=>({status:{[status]:{}}})) };
const writes=[];
try {
  globalThis.fetch=async (url,req)=>{
    writes.push({url,method:req.method,prefer:req.headers.prefer,row:JSON.parse(req.body)});
    return new Response(null,{status:writes.length===1 ? 503 : 201});
  };
  assert.equal(await recordRefund(77n,refunded),false);
  assert.equal(writes.length,0,"a remaining stake prevents confirmation");
  refunded.players[0].status={refunded:{}};
  assert.equal(await recordRefund(77n,refunded),false,"keep account when database unavailable");
  assert.equal(await recordRefund(77n,refunded),true);
  assert.deepEqual(writes[0],writes[1]);
  assert.deepEqual(writes[1],{url:"https://offline.invalid/rest/v1/matches",method:"POST",
    prefer:"resolution=merge-duplicates,return=minimal",
    row:{id:"77",tier:PRICE_TIERS.find(t=>t.entry===1).id,entry:1,stakers:2,fee:0,
         economy_version:7,winner_weights:[90],state:"refunded"}});
  assert.equal(await recordRefund(78n,{...refunded,collectedAt:0}),true);
  assert.equal(writes.at(-1).row.state,"refunded","short collection");
  assert.equal(await recordRefund(79n,{...refunded,collectedAt:0,players:[]}),true);
  assert.equal(writes.at(-1).row.state,"closed","no entry taken");
} finally { globalThis.fetch=originalFetch; }
const { Keypair }=require("@solana/web3.js");
const wallets=Array.from({length:40},()=>Keypair.generate().publicKey);
const savedMint=process.env.USDC_MINT;
process.env.USDC_MINT=Keypair.generate().publicKey.toBase58();
try {
  for (const funded of [false,true]) {
    globalThis.fetch=async url=>{
      assert.ok(url.includes("sponsor_match_holds"));
      return Response.json(funded?[{match_address:"test"}]:[]);
    };
    let active=0,peak=0;
    const seen=new Set();
    const provider={provider:{connection:{getAccountInfo:async()=>({owner:wallets[0],data:Buffer.alloc(165)})}},
      methods:{claimRefund:(_id,key)=>({accountsPartial:()=>({preInstructions:()=>({rpc:async()=>{
        active++;
        peak=Math.max(peak,active);
        await new Promise(resolve=>setImmediate(resolve));
        active--;
        assert.ok(!seen.has(key));
        seen.add(key);
      }})})})}};
    const match={players:wallets.map(key=>({key,status:{collected:{}}}))};
    await refundAll(provider,42n,match,wallets[0]);
    assert.equal(seen.size,40);
    assert.equal(peak,funded?4:1);
    await assert.rejects(refundAll(provider,42n,match,wallets[0],0),/40 refund/);
    assert.equal(active,0);
  }
} finally {
  globalThis.fetch=originalFetch;
  if (savedMint===undefined) delete process.env.USDC_MINT;
  else process.env.USDC_MINT=savedMint;
}
console.log("PASS 156 payout and timer combinations, paid rosters, room decisions, kill order, zone points and draw retries");
