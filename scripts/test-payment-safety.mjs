import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import nacl from 'tweetnacl';
import { Keypair, Transaction, TransactionInstruction } from '@solana/web3.js';

// Exercise production modules with isolated workers and a shared mock database.
// No funded wallets, deployed endpoints or player data are used.
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild');
mkdirSync('.probes/payment-safety', { recursive: true });
async function worker(name, entry = 'api/_lib.ts') {
  const outfile = `.probes/payment-safety/${name}.cjs`;
  await build({ entryPoints: [entry], outfile, bundle: true, platform: 'node', format: 'cjs', packages: 'external', logLevel: 'silent' });
  return require(`../${outfile}`);
}
const originalFetch = globalThis.fetch;
try {
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_SERVICE_ROLE_KEY;
  const unavailable = await worker('nonce-unconfigured', 'api/_db.ts');
  assert.equal(await unavailable.consumeNonce('proof:test', 172800), 'unavailable');
  process.env.SUPABASE_URL = 'https://database.invalid';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'local-test-placeholder';
  process.env.SOLANA_CLUSTER = 'devnet';
  const a = await worker('worker-a');
  const b = await worker('worker-b');
  const db = await worker('nonce-db', 'api/_db.ts');
  const seen = new Set();
  globalThis.fetch = async (_url, options) => {
    const { k, max_count } = JSON.parse(options.body);
    assert.equal(max_count, 1);
    const exists = seen.has(k);
    seen.add(k);
    return Response.json(!exists);
  };
  const wallet = Keypair.generate();
  const message = ['RatPool request', 'site: ratpool.example', 'network: devnet', `wallet: ${wallet.publicKey}`, 'action: faucet', 'detail: -', `issued: ${new Date().toISOString()}`, `nonce: ${randomBytes(16).toString('hex')}`].join('\n');
  const proof = { message, signature: Buffer.from(nacl.sign.detached(Buffer.from(message), wallet.secretKey)).toString('base64') };
  await a.requireWalletProof({ proof }, wallet.publicKey, 'faucet', '-');
  await assert.rejects(b.requireWalletProof({ proof }, wallet.publicKey, 'faucet', '-'), (e) => e.status === 409);
  for (const response of [false, null, {}, 'true', 1]) {
    globalThis.fetch = async () => Response.json(response);
    assert.equal(await db.consumeNonce('bad-answer', 60), response === false ? 'used' : 'unavailable');
  }
  globalThis.fetch = async () => new Response('database unavailable', { status: 503 });
  await assert.rejects(a.requireWalletProof({ proof }, wallet.publicKey, 'faucet', '-'), (e) => e.status === 503);
  globalThis.fetch = async () => { throw new Error('offline'); };
  assert.equal(await db.consumeNonce('offline', 60), 'unavailable');
  globalThis.fetch = async () => new Response('not json');
  assert.equal(await db.consumeNonce('malformed', 60), 'unavailable');

  const { checkEscrowTx } = await worker('transaction-check', 'src/economy/txCheck.ts');
  const { IDL, PROGRAM_ID, matchPda } = await worker('escrow', 'src/chain/escrow.ts');
  const owner = wallet.publicKey;
  const ownerAta = Keypair.generate().publicKey;
  const payer = Keypair.generate().publicKey;
  const id = 42n;
  function tx(action, entry) {
    const data = Buffer.alloc(action === 'join' && entry !== undefined ? 24 : 16);
    Buffer.from(IDL.instructions.find((ix) => ix.name === action).discriminator).copy(data);
    data.writeBigUInt64LE(id, 8);
    if (data.length === 24) data.writeBigUInt64LE(entry, 16);
    return new Transaction({ feePayer: payer }).add(new TransactionInstruction({ programId: PROGRAM_ID, data, keys: [
      { pubkey: matchPda(id), isSigner: false, isWritable: true },
      { pubkey: owner, isSigner: true, isWritable: false },
      { pubkey: ownerAta, isSigner: false, isWritable: true },
    ] }));
  }
  for (const dollars of [1n, 10n, 20n, 50n]) {
    const entry = dollars * 1_000_000n;
    const want = { action: 'join', id, owner, ownerAta, entry };
    checkEscrowTx(tx('join', entry), want);
    for (const wrong of [undefined, 0n, entry - 1n, entry + 1n]) assert.throws(() => checkEscrowTx(tx('join', wrong), want));
    const injected = tx('join', entry);
    injected.add(tx('leave').instructions[0]);
    assert.throws(() => checkEscrowTx(injected, want));
  }
  checkEscrowTx(tx('leave'), { action: 'leave', id, owner, ownerAta });
  console.log('PASS: shared nonce reuse, outage/malformed fail-closed behavior, exact 1/10/20/50 entries, legacy joins and instruction injection.');

  // An already closed match can be left again without requesting a signature
  // or fee. Use the real sponsor handler against an isolated empty RPC reply.
  const rpcMethods = [];
  const rpc = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const call = JSON.parse(Buffer.concat(chunks));
    rpcMethods.push(call.method);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ jsonrpc: '2.0', id: call.id, result: { context: { slot: 1 }, value: null } }));
  });
  await new Promise((resolve) => rpc.listen(0, '127.0.0.1', resolve));
  try {
    process.env.SOLANA_RPC = `http://127.0.0.1:${rpc.address().port}`;
    process.env.ESCROW_AUTHORITY_KEYPAIR = JSON.stringify([...Keypair.generate().secretKey]);
    globalThis.fetch = (url, options) => String(url).startsWith(process.env.SOLANA_RPC)
      ? originalFetch(url, options) : Promise.resolve(Response.json(true));
    const { POST } = await worker('pool-sponsor', 'api/match/sponsor.ts');
    const leaveMessage = message.replace('action: faucet', 'action: leave').replace('detail: -', `detail: match ${id}`);
    const leaveProof = { message: leaveMessage, signature: Buffer.from(nacl.sign.detached(Buffer.from(leaveMessage), wallet.secretKey)).toString('base64') };
    const leave = (proof) => POST(new Request('http://localhost/api/match/sponsor', { method: 'POST',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: id.toString(), player: owner, action: 'leave', proof }) }));
    assert.equal((await leave(undefined)).status, 426);
    assert.equal(rpcMethods.length, 0, 'only a signed request can check the old seat');
    const cleared = await leave(leaveProof);
    assert.equal(cleared.status, 200);
    assert.deepEqual(await cleared.json(), { noApprovalToRevoke: true });
    assert.deepEqual(rpcMethods, ['getAccountInfo'], 'no transaction is prepared for a closed match');
    console.log('PASS: an authenticated stale leave completes without generating a transaction or charging fees.');
  } finally {
    await new Promise((resolve) => rpc.close(resolve));
  }
} finally {
  globalThis.fetch = originalFetch;
}
