// Local synthetic readiness checks. No network or real signing keys.
import { createRequire } from "node:module";
import { createHash, generateKeyPairSync } from "node:crypto";
import { mkdirSync } from "node:fs";
import assert from "node:assert/strict";
import { Keypair, PublicKey } from "@solana/web3.js";
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("vite/package.json"))("esbuild");
mkdirSync(".probes",{recursive:true});
await build({stdin:{resolveDir:process.cwd(),contents:`
  export * from "./api/_readiness.ts";
  export * from "./server/src/readiness.ts";
  export { escrowProgram, PROGRAM_ID } from "./src/chain/escrow.ts";
  export { ROOM_KEY } from "./api/_lib.ts";
`},platform:"node",bundle:true,format:"cjs",outfile:".probes/paid-ready.cjs",
  external:["@solana/*","@anchor-lang/*","tweetnacl","@noble/*"]});
const authority = Keypair.generate(), admission=Keypair.generate(), mint=Keypair.generate().publicKey;
const binary = Buffer.alloc(4096, 7);
Object.assign(process.env,{ROOM_PUBLIC_KEY_HEX:Keypair.generate().publicKey.toBuffer().toString("hex"),
  REVIEWED_PROGRAM_SHA256:createHash("sha256").update(binary).digest("hex"),REVIEWED_PROGRAM_BYTES:String(binary.length),SUPABASE_URL:"https://fixture.invalid",SUPABASE_SERVICE_ROLE_KEY:"test",
  ESCROW_AUTHORITY_KEYPAIR:JSON.stringify([...authority.secretKey]),SPONSOR_KEYPAIR:JSON.stringify([...admission.secretKey]),
  MATCH_SECONDS_OVERRIDE:"",USDC_MINT:mint.toBase58()});
const {paidStatus,checkPaid,matchesPolicy,escrowReady,PROGRAM_ID,ROOM_KEY,escrowProgram} = require("../.probes/paid-ready.cjs");
const {privateKey}=generateKeyPairSync("ed25519");
const env={ROOM_SIGNING_KEY:privateKey.export({type:"pkcs8",format:"der"}).toString("base64"),
  ESCROW_PROGRAM:PROGRAM_ID.toBase58(),API_URL:"https://fixture.invalid",MIN_POOL_PLAYERS:"2"};
const good={escrowReady:true,paidPoolsPaused:false,programId:env.ESCROW_PROGRAM,economyVersion:7};
assert.equal(paidStatus(env,good).ok,true);
for(const patch of [{paidPoolsPaused:true},{paidPoolsPaused:undefined},{escrowReady:false},{programId:"other"},{economyVersion:6}]){
  assert.equal(paidStatus(env,{...good,...patch}).paidReady,false);
}
for(const patch of [{MIN_POOL_PLAYERS:"25"},{ROOM_SIGNING_KEY:""},{MATCH_SECONDS_OVERRIDE:"1"}]){
  assert.equal(paidStatus({...env,...patch},good).ok,false);
}
const keys = {mint,authority:authority.publicKey,admission:admission.publicKey,room:ROOM_KEY};
const {room,...wallets}=keys;
const {BN}=require("@anchor-lang/core");
const policy={...wallets,minPlayers:2,feeBps:1000,winnerCount:7,winnerWeights:[10,9,8,6,5,4,3,0,0,0,0,0],
  refundDelay:new BN(1800),feeWallet:mint,bump:1,pendingAuthority:null};
assert.ok(matchesPolicy(policy,room,keys));
for(const change of [{minPlayers:25},{winnerWeights:[90]},{winnerCount:1},{feeBps:999},{mint:room},{authority:room},{admission:room},{refundDelay:100}]){
  assert.equal(matchesPolicy({...policy,...change},room,keys),false);
}
assert.equal(matchesPolicy(policy,mint,keys),false);

const loader=new PublicKey("BPFLoaderUpgradeab1e11111111111111111111111");
const data=PublicKey.findProgramAddressSync([PROGRAM_ID.toBuffer()],loader)[0];
let accounts=[];
const conn={getMultipleAccountsInfo:async (_keys,commitment)=>{
  assert.equal(commitment,"finalized");
  return accounts;
}};
const p=escrowProgram(conn,authority);
assert.equal(await escrowReady(p),false);
const encode=(name,obj)=>p.coder.accounts.encode(name,obj);
const header=Buffer.alloc(45);
header.writeUInt32LE(3);
header[12]=1;
accounts=[{executable:true,owner:loader,data:Buffer.concat([Buffer.from([2,0,0,0]),data.toBuffer()])},
  {owner:loader,data:Buffer.concat([header,binary])},
  {owner:PROGRAM_ID,data:await encode("config",policy)},
  {owner:PROGRAM_ID,data:await encode("guard",{roomKey:room,bump:1})}];
assert.equal(await escrowReady(p),true);
accounts[1].data[45]^=1;
assert.equal(await escrowReady(p),false);
const original=globalThis.fetch;
try {
  globalThis.fetch=async()=>{throw Error("offline")};
  await assert.rejects(checkPaid(env),/offline/);
  globalThis.fetch=async(url,opts)=>{
    assert.equal(url,"https://fixture.invalid/api/match/status");
    assert.ok(opts.headers["x-room-signature"]);
    return Response.json({...good,paidPoolsPaused:true});
  };
  const paused=await checkPaid(env);
  assert.equal(paused.compatible,true);
  assert.equal(paused.paidReady,false);
} finally {globalThis.fetch=original}
console.log("PASS: signed paid readiness, program identity, policy, misconfiguration, pause and offline checks");
