// Offline comparison, synthetic inputs and a loopback transport. No chain.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectionSession } from "./collection-session.mjs";
import { openContestStorage } from "./local-contest-storage.mjs";

const digest = (...parts) => parts.reduce((h,p) => h.update(p), createHash("sha256")).digest("hex");
const folder = mkdtempSync(join(tmpdir(),"ratpool-m3-"));
const db = join(folder,"room.sqlite");
const start = 1800000000000;
const setup = (label,count=2) => ({
  address:digest(label), context:digest("fixture",label), start, initial:16,
  deadline:start+(count===40 ? 600000 : 180000),
  toChain:Array.from({length:count},(_,i) => count-1-i),
});
let storage = openContestStorage(db);
const sent = new Map();
const network = createServer((req,res) => {
  const bytes = [];
  req.on("data",b=>bytes.push(b));
  req.on("end",()=>{
    const sig = req.url.slice(1);
    if (req.method==="POST") {
      assert(!sent.has(sig),"resubmission");
      sent.set(sig,Buffer.concat(bytes));
    }
    res.end(sent.has(sig) ? sig : "missing");
  });
});
network.listen(0,"127.0.0.1");
await once(network,"listening");
const endpoint = "http://127.0.0.1:"+network.address().port+"/";
let lose = true;
function transport(address, first, data) {
  assert.equal(Buffer.from(data.subarray(0,8)).toString("hex"),digest("global:record_collection").slice(0,16));
  const signature = digest(address,data);
  const url = endpoint+signature;
  return {
    prepare:async()=>({signature,send:async()=>{
      const res = await fetch(url,{method:"POST",body:data});
      const text = await res.text();
      if (lose) {lose=false;throw Error("lost response");}
      return text;
    }}),
    confirm:async sig=>sig===signature && (await (await fetch(url)).text())===sig,
  };
}
function restart(){
  storage.close();
  storage=openContestStorage(db);
}
const open = (config,limit) => collectionSession(storage,config,transport,limit);
const tick = n=>({type:"tick",at:start+n*1000,zone:Math.floor(n/42)%2===0 ? 16:0});
const pos = (n,slot=0)=>({type:"position",at:start+n*1000-100,slot,x:5200,y:1420});
try {
  const config=setup("partial");
  let room=open(config);
  room.ingest(1,[pos(1)]);
  restart();
  room=open(config);
  assert.equal(room.ingest(1,[pos(1)]),false);
  room.ingest(2,[tick(1)]);
  await assert.rejects(room.drain(),/lost response/);
  assert.equal(sent.size,1);
  assert.equal([...sent.values()][0][25],1,"must translate room seat zero to escrow slot one");
  assert.equal([...sent.values()][0].readUInt32LE(20),900,"must preserve original sample time");
  restart();
  assert.throws(()=>open({...config,context:digest("other")}),/changed/);
  assert.throws(()=>open({...config,toChain:[0,1]}),/changed/);
  assert.throws(()=>open({...config,observedSequence:1}),/unreconciled/);
  room=open({...config,observedSequence:2});
  await room.drain();
  assert.throws(()=>open({...config,observedSequence:0}),/unreconciled/);
  assert.equal(sent.size,1);
  assert.deepEqual(room.progress(),{batch:2,appended:2,acknowledged:2,final:null});
  assert.throws(()=>room.finishSequence(),/incomplete/);
  assert.throws(()=>room.ingest(3,[tick(3)]),/missing/);
  restart();
  assert.throws(()=>open(config),/stopped/);
  const invalid=open(setup("invalid"));
  assert.throws(()=>invalid.ingest(1,[tick(1),{type:"score",at:start+1001,slot:0}]),/unsupported/);
  assert.equal(invalid.progress().appended,0);
  const conflict=open(setup("conflict"));
  conflict.ingest(1,[pos(1)]);
  assert.throws(()=>conflict.ingest(1,[pos(1,1)]),/conflicting/);
  const stopped = open(setup("stopped"));
  stopped.ingest(1,[tick(1)]);
  assert.throws(()=>stopped.ingest(2,[tick(3)]),/missing/);
  await assert.rejects(stopped.drain(),/stopped/);
  assert.throws(()=>open(setup("gap")).ingest(2,[tick(1)]),/source gap/);
  const full=open(setup("overflow"),1);
  assert.throws(()=>full.ingest(1,[tick(1),tick(2)]),/backlog full/);
  assert.equal(full.progress().appended,0);
  // Overlap two full journals. Appends keep running while RPC is awaiting a reply.
  const configs=[setup("pool-A",40),setup("pool-B",40)];
  const elapsed=performance.now();
  await Promise.all(configs.map(async config=>{
    const live=open(config,640);
    let work;
    for(let i=1;i<600;i++){
      live.ingest(i,[...Array.from({length:40},(_,slot)=>pos(i,slot)),tick(i)]);
      if(i===1)work=live.drain();
      if(i%20===0)await new Promise(resolve=>setImmediate(resolve));
    }
    live.ingest(600,[{type:"finish",at:config.deadline}]);
    assert.throws(()=>live.finishSequence(),/incomplete/);
    await work;
    await live.drain();
    assert.equal(live.finishSequence(),24559);
  }));
  assert.equal(sent.size,1199);
  restart();
  for(const c of configs)assert.equal(open(c).finishSequence(),24559);
  console.log("PASS two 40-seat streams, 49118 facts, 1198 loopback batches in",
    Math.round(performance.now()-elapsed),"ms, durable restart, ambiguous send, missing tick and rollback");
}finally{
  network.close();
  storage.close();
  rmSync(folder,{recursive:true,force:true});
}
