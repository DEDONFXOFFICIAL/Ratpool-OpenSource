import assert from "node:assert/strict";
import { openContestStorage } from "./local-contest-storage.mjs";
import { mkdtempSync, unlinkSync, rmdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ContestOutbox, contestDelivery, deliverRecord } from "./contest-outbox.mjs";

const dir = mkdtempSync(join(tmpdir(), "ratpool-contest-"));
const file = join(dir, "test.sqlite");
let db;
function reopen() {
  db?.close();
  db = openContestStorage(file);
  return db;
}
function frame(second, count) {
  const first = (second-1)*(count+1)+1;
  const payload = Buffer.alloc(20+18*count+5);
  payload.set([222,57,201,216,199,90,247,136]);
  payload.writeBigUInt64LE(BigInt(first),8);
  payload.writeUInt32LE(count+1,16);
  let offset=20;
  for (let i=0;i<count;i++) {
    payload.writeUInt32LE(second*1000,offset);
    payload.set([4,i],offset+4);
    payload.writeInt32LE(i===0?100:500,offset+10);
    payload.writeInt32LE(100,offset+14);
    offset+=18;
  }
  payload.writeUInt32LE(second*1000,offset);
  payload[offset+4]=5;
  return {contest:"room-A",first,last:first+count,payload,signature:"tx-"+second};
}
try {
  let store=reopen();
  let a=new ContestOutbox(store,"room-A",2);
  const b=new ContestOutbox(store,"room-B",2);
  const one=frame(1,40), two=frame(2,40), three=frame(3,40);
  assert.throws(()=>a.append(two.payload), /sequence gap/);
  assert.throws(()=>a.append(new Uint8Array(0)), /record instruction/);
  assert.equal(a.append(one.payload),true);
  assert.equal(a.append(one.payload),false);
  const altered=Buffer.from(one.payload);
  altered[30]++;
  assert.throws(()=>a.append(altered), /conflicting replay/);
  assert.throws(()=>a.signed(1,altered,one.signature), /unrecognized batch/);
  a.signed(1,one.payload,one.signature);
  a.append(two.payload);
  a.signed(two.first,two.payload,two.signature);
  assert.throws(()=>a.append(three.payload), /backlog full/);
  assert.throws(()=>a.acknowledge(two), /confirmation gap/);
  assert.throws(()=>b.acknowledge(one), /different contest/);
  b.append(frame(1,2).payload);
  // Simulate a restart after sending and before receiving the first receipt.
  store=reopen();
  a=new ContestOutbox(store,"room-A",2);
  assert.deepEqual(a.pending().map(x=>x.signature),["tx-1","tx-2"]);
  assert.throws(()=>a.signed(1,one.payload,"other"), /ambiguous submission/);
  assert.throws(()=>a.acknowledge({...one,payload:altered}), /receipt mismatch/);
  assert.throws(()=>a.acknowledge({...one,last:40}), /receipt mismatch/);
  assert.equal(a.acknowledge(one),true);
  assert.equal(a.acknowledge(one),false);
  assert.equal(a.acknowledge(two),true);
  for (let i=3;i<600;i++) {
    const event=frame(i,40);
    a.append(event.payload);
    a.signed(event.first,event.payload,event.signature);
    a.acknowledge(event);
  }
  store=reopen();
  assert.deepEqual(new ContestOutbox(store,"room-A").progress(),
    { acknowledged:24559, appended:24559 });
  assert.deepEqual(new ContestOutbox(store,"room-B").progress(),
    { acknowledged:0, appended:3 });
  const mock = { prepare: async () => ({
    signature:"tx-sent", send:async () => { throw Error("dropped response"); }
  }) };
  const batch = frame(1, 2).payload;
  await assert.rejects(deliverRecord(new ContestOutbox(store,"room-C"), batch, mock), /dropped response/);
  const resumed = new ContestOutbox(reopen(),"room-C");
  let polls = 0;
  await assert.rejects(deliverRecord(resumed,batch,{confirm: async () => undefined}),/confirmation pending/);
  assert.equal(resumed.progress().acknowledged,0);
  const noResend = {
    prepare:async () => assert.fail("must not sign twice"),
    confirm:async sig => { assert.equal(sig,"tx-sent"); polls++; return true; }
  };
  await assert.rejects(deliverRecord(resumed,frame(2,2).payload,noResend),/earlier batch pending/);
  assert.equal(await deliverRecord(resumed,batch,noResend),"tx-sent");
  assert.equal(await deliverRecord(resumed,batch,noResend),"tx-sent");
  assert.equal(polls,1);
  // Movement and zone sampling continue during a stalled acknowledgement.
  const backlog = new ContestOutbox(db, "slow-room");
  const sent = [];
  let release, started;
  const gate = new Promise(resolve => { release = resolve; });
  const ready = new Promise(resolve => { started = resolve; });
  const drain = contestDelivery(backlog, (room, first, data) => ({
    prepare: async () => {
      assert.equal(room, "slow-room");
      assert.equal(Number(new DataView(data.buffer).getBigUint64(8,true)), first);
      return { signature: String(first), send: async () => { sent.push(first); return String(first); } };
    },
    confirm: async sig => {
      if (sig === "1") { started(); return gate; }
      return true;
    },
  }));
  backlog.append(frame(1,40).payload);
  const waiting = drain();
  await ready;
  for (let i=2; i<=30; i++) backlog.append(frame(i,40).payload);
  assert.equal(drain(),waiting);
  assert.deepEqual(backlog.progress(), { acknowledged:0, appended:1230 });
  release(false);
  await assert.rejects(waiting,/confirmation pending/);
  assert.deepEqual(sent,[1]);
  release = null;
  const restart = new ContestOutbox(reopen(), "slow-room");
  const retry = contestDelivery(restart, (_, first) => ({
    prepare: async () => {
      assert.notEqual(first,1);
      return {signature:String(first),send:async () => { sent.push(first); return String(first); }};
    },
    confirm:async sig => { assert.equal(sig,String(first)); return true; }
  }));
  assert.deepEqual(await retry(), { acknowledged:1230, appended:1230 });
  assert.deepEqual(sent, Array.from({length:30},(_,i)=>1+41*i));
  assert.deepEqual(await retry(), restart.progress());
  console.log("PASS 599 full-room frames, restart, ambiguous send, gaps, duplicates, conflicts, backpressure and room isolation");
} finally {
  db?.close();
  unlinkSync(file);
  rmdirSync(dir);
}
