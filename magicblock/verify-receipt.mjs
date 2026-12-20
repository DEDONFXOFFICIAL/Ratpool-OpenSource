// Read-only finalized Devnet verification for a two-player pool with a single settlement transaction.
// Run from repository root with a public numeric ID. Requires public Devnet RPC history.
import {Connection,PublicKey, ComputeBudgetProgram} from '@solana/web3.js'
import {getAssociatedTokenAddressSync} from '@solana/spl-token'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {setTimeout as wait} from 'node:timers/promises'
const conn=new Connection('https://api.devnet.solana.com',{commitment:'finalized',disableRetryOnRateLimit:true})
const id=process.argv[2] || '1797800959253938'
const record=JSON.parse(readFileSync(new URL('../docs/receipts.json',import.meta.url))).find(row=>row.id===id)
assert(record,'Unknown published match ID')
const engine=new PublicKey('9vJ3W3oEwtnWrgkDQPKbrrQDb7c7aMTdDyqyfatsfH5h')
const escrow=new PublicKey('Ctu4Q9hJKUksKZ9mXrydtua2LcuvmM8Wt34Xc6VK1wmj')
const mint=new PublicKey('8mK5uCzvnYmeP3zJuhHBT3BQNYheFpiqnvEm8Ybemf9G')
const pda=(k,s,v)=>PublicKey.findProgramAddressSync([Buffer.from(s),v],k)[0]
const tag=n=>createHash('sha256').update('global:'+n).digest().subarray(0,8)
const encoded=Buffer.alloc(8)
encoded.writeBigUInt64LE(BigInt(id))
const pool=pda(escrow,'match_v6',encoded),vault=pda(escrow,'vault',pool.toBuffer())
assert.equal(await conn.getGenesisHash(),'EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG')
const sigs=await conn.getSignaturesForAddress(pool,{limit:25})
let opened,settled
for(const x of sigs.filter(x=>x.err===null)){
 await wait(1000)
 const r=await conn.getTransaction(x.signature,{maxSupportedTransactionVersion:0})
 assert(r?.meta?.err===null&&r.transaction.signatures[0]===x.signature)
 const m=r.transaction.message,k=m.staticAccountKeys
 const ix=m.compiledInstructions.filter(c=>!k[c.programIdIndex].equals(ComputeBudgetProgram.programId)).map(c=>({program:k[c.programIdIndex],keys:Array.from(c.accountKeyIndexes,j=>k[j]),data:Buffer.from(c.data)}))
 if(!ix.length)continue
 const a=ix[0],tx={r,sig:x.signature,ix,k}
 if(a.program.equals(escrow)&&a.data.equals(Buffer.concat([tag('settle_signed'),encoded]))){assert(!settled);settled=tx}
 if(a.program.equals(engine)&&a.data.subarray(0,8).equals(tag('open_pool'))&&a.data.subarray(41).equals(encoded)){assert(!opened);opened=tx}
 if(opened&&settled)break
}
assert(opened&&settled,'Still waiting for a finalized delegation and payment')
const [init,delegate]=opened.ix,nonce=init.data.subarray(8,40),result=pda(engine,'ratpool-sewer-v8',nonce)
assert(opened.r.slot<settled.r.slot&&init.keys[3].equals(pool)&&init.keys[4].equals(result)&&init.data[40]===2)
assert(delegate.program.equals(engine)&&delegate.keys[4].equals(result)&&delegate.data.equals(Buffer.concat([tag('delegate_pool'),nonce])))
const a=settled.ix[0]
assert(settled.ix.every(c=>c.program.equals(escrow))&&a.keys[2].equals(pool)&&a.keys[3].equals(vault)&&a.keys[9].equals(result))
const [final,matchLeft,vaultLeft]=await conn.getMultipleAccountsInfo([result,pool,vault])
assert(final?.owner.equals(engine)&&!final.executable)
const bytes=final.data
assert(bytes.length===1392&&bytes.subarray(0,8).equals(Buffer.from([216,26,88,18,251,80,201,96]))&&bytes.subarray(40,72).equals(nonce))
assert(new PublicKey(bytes.subarray(72,104)).toString()==='MEUGGrYPxKk17hCr7wpT6s8dtNokZj5U2L57vjYMS8e')
assert(bytes.readUInt16LE(104)===1&&bytes[106]===2&&[3,4].includes(bytes[107]))
const refund=bytes[107]===4, entry=bytes.readBigUInt64LE(108)
assert(entry>0n&&bytes.readBigInt64LE(124)-bytes.readBigInt64LE(116)===180000n&&bytes.readBigUInt64LE(132)>=179n)
let pos=140
function list(n,w){
 assert.equal(bytes.readUInt32LE(pos),n);pos+=4
 return Array.from({length:n},()=>{let i=pos;pos+=w;return w===32?new PublicKey(bytes.subarray(i,pos)):bytes.readUIntLE(i,w)})
}
const roster=list(2,32),scores=list(2,4),hp=list(2,4),order=list(refund?0:2,1),skulls=list(refund?0:2,2)
assert(!roster[0].equals(roster[1])&&hp.every(x=>x<=100000)&&refund===scores.every(x=>x===0))
if(!refund)assert(order.slice().sort().join(',')==='0,1'&&scores[order[0]]>=scores[order[1]])
const paid=settled.r.meta,deltas=new Map()
for(const t of paid.postTokenBalances){
 const pre=paid.preTokenBalances.find(p=>p.accountIndex===t.accountIndex)
 assert(pre&&t.mint===mint.toString()&&pre.mint===t.mint&&pre.owner===t.owner)
 const d=BigInt(t.uiTokenAmount.amount)-BigInt(pre.uiTokenAmount.amount)
 if(d)deltas.set(settled.k[t.accountIndex].toString(),d)
}
const users=roster.map(w=>getAssociatedTokenAddressSync(mint,w).toString())
assert(deltas.size===3&&deltas.get(vault.toString())===-2n*entry)
if(refund)assert(users.every(ata=>deltas.get(ata)===entry))
else assert(deltas.get(users[order[0]])===entry*18n/10n&&deltas.get(a.keys[5].toString())===entry/5n)
assert.equal(record.delegation, opened.sig)
assert.equal(record.result, result.toString())
assert.equal(record.settlement, settled.sig)
assert.equal(record.refund, refund)
assert.deepEqual(record.scores, refund ? scores : order.map(i=>scores[i]))
assert.deepEqual(record.skulls, skulls)
assert.equal(entry,BigInt(record.entry.replace('.',''))*10000n)
assert.equal(BigInt(record.fee.replace('.',''))*10000n,refund ? 0n : entry/5n)
assert.equal(BigInt(record.paid.replace('.',''))*10000n,refund ? entry*2n : entry*18n/10n)
assert(!matchLeft && !vaultLeft)
console.log('Verified finalized Devnet duel and closed vault',id,record.scores,record.settlement)
