import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { randomBytes } from 'node:crypto';
import { Keypair, Transaction } from '@solana/web3.js';
import { decodeMintToInstruction } from '@solana/spl-token';
import nacl from 'tweetnacl';

// Isolated API regression: SPL calls are observed locally. No player records,
// production RPC requests or token transfers are made by this test.
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild');
mkdirSync('.probes/faucet', { recursive: true });
process.env.SUPABASE_URL = 'https://database.invalid';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-placeholder';
process.env.SOLANA_CLUSTER = 'devnet';
process.env.VITE_SOLANA_CLUSTER = 'devnet';
const owner = Keypair.generate(), outsider = Keypair.generate();
const ata = Keypair.generate().publicKey, mint = Keypair.generate().publicKey;
const payer = Keypair.generate(), minter = Keypair.generate();
const signature = '3'.repeat(87);
const blockhash = Keypair.generate().publicKey.toBase58();
globalThis.__faucet = {
  owner: owner.publicKey, ata, mint, payer, minter, held: 0n, frozen: false, minted: [],
  conn: {
    getLatestBlockhash: async () => ({ blockhash, lastValidBlockHeight: 100 }),
    getFeeForMessage: async () => ({ value: 10_000 }),
    getMinimumBalanceForRentExemption: async () => 2_000_000,
    getBalanceAndContext: async () => ({ value: 100_000_000, context: { slot: 10 } }),
    sendRawTransaction: async (bytes) => {
      globalThis.__faucet.minted.push(Transaction.from(bytes));
      return signature;
    },
    confirmTransaction: async () => ({ value: { err: null } }),
  },
};
const original = resolve('api/_lib.ts').replaceAll('\\','/');
await build({ entryPoints: ['api/faucet.ts'], outfile: '.probes/faucet/api.cjs', bundle: true,
  platform: 'node', format: 'cjs', packages: 'external', logLevel: 'silent', plugins: [{ name: 'isolated-chain', setup(b) {
    b.onResolve({ filter: /^\.\/_lib\.js$/ }, args => args.importer.replaceAll('\\','/').endsWith('api/faucet.ts') ? { path: 'lib', namespace: 'faucet-test' } : undefined);
    b.onResolve({ filter: /^@solana\/spl-token$/ }, args => args.importer.replaceAll('\\','/').endsWith('api/faucet.ts') ? { path: 'spl', namespace: 'faucet-test' } : undefined);
    b.onLoad({ filter: /.*/, namespace: 'faucet-test' }, args => ({ contents: args.path === 'lib' ? `
      export {endpoint,preflight,HttpError,ipKey,parsePubkey,requireWalletProof,USDC_DECIMALS} from ${JSON.stringify(original)};
      export const connection=()=>globalThis.__faucet.conn; export const ata=()=>globalThis.__faucet.ata;
      export const authority=()=>globalThis.__faucet.payer;
      export const faucetAuthority=()=>globalThis.__faucet.minter;
      export const mint=()=>globalThis.__faucet.mint;
      export const requireFeeFunds=async()=>{};
    ` : `
      export {createAssociatedTokenAccountIdempotentInstruction,createMintToInstruction} from '@solana/spl-token';
      export const getAccount=async()=>{
        const f=globalThis.__faucet;
        const amount=f.raceHeld!==undefined && ++f.raceReads===2 ? f.raceHeld : f.held;
        return {owner:f.owner,amount,isFrozen:f.frozen};
      };
    `, loader: 'ts', resolveDir: process.cwd() }));
  } }] });
const api = require('../.probes/faucet/api.cjs');
const seen = new Set();
let denied = '';
const beforeFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (String(url).includes('/sponsor_transactions?')) return Response.json([]);
  const args = JSON.parse(options.body);
  if (String(url).endsWith('/clear_old_limits')) return Response.json(null);
  if (String(url).endsWith('/reserve_sponsor_lifecycle_spend')) {
    assert.equal(args.p_cost, 2_010_000);
    assert.equal(args.p_recovery, false);
    return Response.json({ok:denied!=='sponsorship'});
  }
  assert.ok(String(url).endsWith('/bump_limit'));
  if (args.k.startsWith('proof:')) {
    const duplicate = seen.has(args.k); seen.add(args.k); return Response.json(!duplicate);
  }
  return Response.json(args.k !== denied);
};
function request(signer = owner, extra = {}) {
  const message = ['RatPool request','site: ratpool.example','network: devnet',`wallet: ${owner.publicKey}`,
    'action: faucet','detail: -',`issued: ${new Date().toISOString()}`,`nonce: ${randomBytes(16).toString('hex')}`].join('\n');
  return new Request('http://localhost/api/faucet', { method:'POST', headers:{'content-type':'application/json'},
    body:JSON.stringify({wallet:owner.publicKey.toBase58(),...extra,proof:{message,
      signature:Buffer.from(nacl.sign.detached(Buffer.from(message),signer.secretKey)).toString('base64')}}) });
}
try {
  const replay = request(owner, { amount:1000000 });
  const copy = replay.clone();
  const result = await api.POST(replay); assert.equal(result.status,200);
  assert.deepEqual(await result.json(),{signature,balance:10});
  const call = globalThis.__faucet.minted[0];
  assert.ok(call.verifySignatures());
  assert.equal(call.instructions.length, 2);
  const ix = decodeMintToInstruction(call.instructions[1]);
  assert.equal(ix.data.amount,10000000n); assert.ok(ix.keys.destination.pubkey.equals(ata));
  assert.ok(ix.keys.mint.pubkey.equals(mint)); assert.ok(ix.keys.authority.pubkey.equals(minter.publicKey));
  assert.equal((await api.POST(copy)).status,409);
  assert.equal((await api.POST(request(outsider))).status,401);
  globalThis.__faucet.held = 40000000n;
  const topUp = await api.POST(request()); assert.equal(topUp.status,200);
  assert.equal((await topUp.json()).balance,50);
  const minted = globalThis.__faucet.minted.length;
  globalThis.__faucet.held = 50000000n;
  assert.equal((await api.POST(request())).status,429);
  globalThis.__faucet.held = 0n; globalThis.__faucet.frozen = true;
  assert.equal((await api.POST(request())).status,400);
  globalThis.__faucet.frozen = false; globalThis.__faucet.owner = outsider.publicKey;
  assert.equal((await api.POST(request())).status,400); globalThis.__faucet.owner = owner.publicKey;
  denied = 'faucet:all'; assert.equal((await api.POST(request())).status,429); denied = '';
  denied = 'sponsorship'; assert.equal((await api.POST(request())).status,503); denied = '';
  globalThis.__faucet.raceHeld = 50000000n; globalThis.__faucet.raceReads = 0;
  assert.equal((await api.POST(request())).status,429); delete globalThis.__faucet.raceHeld;
  for (const [cluster, browser] of [['mainnet-beta','devnet'],['devnet','mainnet-beta'],[undefined,undefined]]) {
    if(cluster)process.env.SOLANA_CLUSTER=cluster;else delete process.env.SOLANA_CLUSTER;
    if(browser)process.env.VITE_SOLANA_CLUSTER=browser;else delete process.env.VITE_SOLANA_CLUSTER;
    assert.equal((await api.POST(request())).status,403);
  }
  assert.equal(globalThis.__faucet.minted.length,minted);
  console.log('PASS: signed devnet faucet requests mint exactly 10 test USDC; amount tampering, replay, wrong signer, full/frozen/foreign accounts, race, budget denial and mainnet/unset environments cannot mint.');
} finally { globalThis.fetch = beforeFetch; }

await build({ entryPoints: ['src/chain/faucet.ts'], outfile: '.probes/faucet/client.cjs', bundle: true,
  platform: 'node', format: 'cjs', packages: 'external', logLevel: 'silent',
  define: { 'import.meta.env': JSON.stringify({ VITE_SOLANA_CLUSTER:'devnet' }) } });
const client = require('../.probes/faucet/client.cjs');
assert.equal(client.FAUCET_CLAIM,10);
try {
  globalThis.fetch=async()=>Response.json({signature,balance:10});
  const sign=async bytes=>nacl.sign.detached(bytes,owner.secretKey);
  assert.deepEqual(await client.claimTestUsdc(owner.publicKey.toBase58(),sign),{signature,balance:10});
  for (const invalid of [{},{signature:'',balance:10},{signature,balance:-1}]) {
    globalThis.fetch=async()=>Response.json(invalid);
    await assert.rejects(client.claimTestUsdc(owner.publicKey.toBase58(),sign),/receipt/);
  }
  console.log('PASS: client shows the shared 10-token amount and rejects incomplete claim receipts without creating local credits.');
} finally { globalThis.fetch=beforeFetch; }
