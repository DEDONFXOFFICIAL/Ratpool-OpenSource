import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { readFileSync, mkdirSync } from 'node:fs';
import { Keypair, Transaction, TransactionInstruction, SystemProgram, VersionedTransaction, TransactionMessage } from '@solana/web3.js';
import { createAssociatedTokenAccountIdempotentInstruction, createTransferCheckedInstruction } from '@solana/spl-token';
import bs58 from 'bs58';

const url = process.env.TEST_BUDGET_DATABASE_URL;
if (!url || !['127.0.0.1', 'localhost'].includes(new URL(url).hostname) || new URL(url).pathname !== '/ratpool_budget_test') {
  throw new Error('Use a disposable local PostgreSQL database named ratpool_budget_test via TEST_BUDGET_DATABASE_URL.');
}
const psql = process.env.PG_PSQL || (process.platform === 'win32' ? 'C:/Program Files/PostgreSQL/17/bin/psql.exe' : 'psql');
const args = ['-X', '-A', '-t', '-q', '-v', 'ON_ERROR_STOP=1', '-d', url];
function sql(statement) { return execFileSync(psql, args, { input: statement, encoding: 'utf8', windowsHide: true }).trim(); }
async function concurrent(statement) {
  return new Promise((resolve, reject) => {
    const child = spawn(psql, args, { windowsHide: true });
    let out = '', err = '';
    child.stdout.on('data', (b) => { out += b; });
    child.stderr.on('data', (b) => { err += b; });
    child.on('error', reject);
    child.on('close', (code) => code === 0 ? resolve(JSON.parse(out.trim())) : reject(new Error(err)));
    child.stdin.end(statement);
  });
}
const q = (value) => `'${String(value).replaceAll("'", "''")}'`;
sql(`do $$ begin if not exists (select from pg_roles where rolname='anon') then create role anon; end if; if not exists (select from pg_roles where rolname='authenticated') then create role authenticated; end if; if not exists (select from pg_roles where rolname='service_role') then create role service_role; end if; end $$;`);
if (sql("select to_regclass('public.sponsor_match_holds') is null;") === 't') {
  sql(readFileSync('supabase/2026-11-24-sponsor-budget.sql', 'utf8'));
  sql(readFileSync('supabase/migrations/20261130174247_sponsor_match_reserves.sql', 'utf8'));
}
sql('truncate public.sponsor_transactions, public.sponsor_days, public.sponsor_match_holds;');
const payer = Keypair.generate();
const other = Keypair.generate();
const blockhash = Keypair.generate().publicKey.toBase58();
const sig = () => bs58.encode(Keypair.generate().secretKey);
function statement(scope, signature, cost, options = {}) {
  const { balance = 1000, slot = 1000, key = payer.publicKey, recovery = false, cap = 1000, allowance = 100, floor = 0, match, bucket } = options;
  return `set role service_role; select public.reserve_sponsor_lifecycle_spend(${q(scope)},${q(signature)},${q(key)},${cost},${balance},${slot},${q(blockhash)},100,${recovery},${cap},${allowance},${floor},${match ? q(match) : 'null'},${bucket ? q(bucket) : 'null'});`;
}
const reserve = (scope, signature, cost, options) => JSON.parse(sql(statement(scope, signature, cost, options)));
const finish = (scope, signature, actual) => sql(`set role service_role; select public.finish_sponsor_lifecycle_spend(${q(scope)},${q(signature)},${actual ?? 'null'},500);`);
const same = sig();
assert.equal(reserve('idempotent', same, 50).ok, true);
assert.equal(reserve('idempotent', same, 50).ok, true);
assert.equal(reserve('idempotent', same, 51).ok, false);
assert.equal(sql("select charged from public.sponsor_days where scope='idempotent'"), '50');
const raced = await Promise.all(Array.from({ length: 12 }, () => concurrent(statement('race', sig(), 100, { balance: 550 }))));
assert.equal(raced.filter((r) => r.ok).length, 5, 'pending reservations must serialize across instances');
assert.equal(reserve('race', sig(), 100, { key: other.publicKey }).ok, true, 'another payer has its own balance');
const total = await Promise.all(Array.from({ length: 12 }, (_, i) => concurrent(statement('daily', sig(), 100, { key: i % 2 ? payer.publicKey : other.publicKey, balance: 10000 }))));
assert.equal(total.filter((r) => r.ok).length, 9, 'normal daily cap is shared across keys');
assert.equal(reserve('daily', sig(), 100, { recovery: true, balance: 10000 }).ok, true, 'cleanup can use reserved allowance');
assert.equal(reserve('daily', sig(), 1, { recovery: true, balance: 10000 }).ok, false, 'cleanup still obeys total cap');
const repeated = await Promise.all(Array.from({ length: 12 }, () => concurrent(statement('repeat-play', sig(), 1))));
assert.equal(repeated.filter((r) => r.ok).length, 12, 'sponsorship counts SOL costs, not a ten-transaction daily quota');
const expired = sig();
assert.equal(reserve('expiry', expired, 200).ok, true);
assert.equal(finish('expiry', expired, null), 't');
assert.equal(sql("select charged from public.sponsor_days where scope='expiry'"), '200', 'unknown history retains daily charge');
assert.equal(reserve('expiry', sig(), 100, { balance: 100 }).ok, true, 'expired hold no longer ties up balance');
assert.equal(reserve('expiry', expired, 200).ok, false, 'expired transaction cannot renew');
const settled = sig();
reserve('actual', settled, 200);
finish('actual', settled, 5);
finish('actual', settled, 5);
assert.equal(sql("select charged from public.sponsor_days where scope='actual'"), '5', 'actual cost replaces quote once');
assert.equal(reserve('actual', sig(), 1, { slot: 499 }).reason, 'stale_balance', 'another worker cannot reuse a balance older than reconciled spend');
const yesterday = sig();
reserve('midnight', yesterday, 200);
sql("update public.sponsor_transactions set day=current_date-1 where scope='midnight';");
assert.equal(reserve('midnight', sig(), 10, { balance: 200 }).reason, 'balance');
assert.equal(reserve('floor', sig(), 100, { balance: 150, floor: 100 }).ok, false);
assert.throws(() => sql(statement('invalid', sig(), -1)));
assert.throws(() => sql("set role anon; select * from public.sponsor_transactions;"));
assert.throws(() => sql(statement('private', sig(), 10).replace('service_role', 'authenticated')));

function fund(scope, match, payout, refunds, balance = 10_000_000, openedAt = 950) {
  return `set role service_role; select public.fund_sponsor_match(${q(scope)},${q(payer.publicKey)},${q(match)},${openedAt},${payout},${refunds},${balance},1000);`;
}
const observe = (scope, match, slot) => sql(`set role service_role; select public.observe_sponsor_matches(${q(scope)},${q(payer.publicKey)},${slot},array[${q(match)}],array[${q(match)}]);`);
const match = Keypair.generate().publicKey.toBase58();
const competing = Keypair.generate().publicKey.toBase58();
const race = await Promise.all([match, competing].map((address) => concurrent(fund('match-race', address, 25, 75, 3_000_150))));
assert.equal(race.filter((result) => result.ok).length, 1, 'simultaneous matches cannot promise the same SOL');
assert.equal(JSON.parse(sql(fund('match-balance', match, 25, 75, 3_000_099))).reason, 'balance');
assert.equal(JSON.parse(sql(fund('match-balance', match, 25, 75, 3_000_100))).ok, true);
assert.equal(JSON.parse(sql(fund('match-balance', match, 25, 75, 3_000_100))).reason, 'existing');
assert.equal(reserve('match-balance', sig(), 1, { balance: 100 }).reason, 'balance', 'ordinary spend cannot touch recovery SOL');
assert.equal(reserve('match-balance', sig(), 1, { balance: 100, recovery: true }).reason, 'balance', 'legacy recovery cannot touch another match hold');
assert.equal(observe('match-balance', match, 949), 't');
assert.equal(reserve('match-balance', sig(), 1, { balance: 100 }).reason, 'balance', 'stale finalized view cannot release a hold');
assert.equal(observe('match-balance', match, 960), 't');
assert.equal(reserve('match-balance', sig(), 1, { balance: 100 }).ok, true, 'finalized closure releases the unused amount');
assert.equal(JSON.parse(sql(fund('match-balance', match, 25, 75))).ok, false, 'closed match cannot reopen its hold');
assert.throws(() => sql(fund('match-private', match, 1, 1).replace('service_role', 'anon')));
assert.throws(() => sql('set role authenticated; select * from public.sponsor_match_holds;'));
assert.throws(() => sql(statement('no-bypass', sig(), 10).replace('reserve_sponsor_lifecycle_spend', 'reserve_sponsor_spend').replace(',null,null)', ')')));

for (const seats of [2, 3, 4, 7, 25, 40]) {
  const scope = `refund-${seats}`;
  const options = { recovery: true, cap: 1000, balance: 10_000_000, match };
  sql(fund(scope, match, 100, seats * 20 + 20));
  assert.equal(reserve(scope, sig(), 1000, { recovery: true, balance: 10_000_000 }).ok, true);
  const payout = sig();
  assert.equal(reserve(scope, payout, 100, { ...options, bucket: 'payout' }).ok, true, 'funded payout can proceed over daily cap');
  assert.equal(reserve(scope, payout, 100, { ...options, bucket: 'payout' }).ok, true, 'identical requests use the same hold once');
  assert.equal(reserve(scope, payout, 100, { ...options, bucket: 'refund' }).reason, 'signature_binding');
  finish(scope, payout, 100);
  assert.equal(reserve(scope, sig(), 1, { ...options, bucket: 'payout' }).reason, 'match_allowance', 'failed payout cannot spend the refund allowance');
  sql(`update public.sponsor_match_holds set checked_at=clock_timestamp()-interval '1 day' where scope=${q(scope)};`);
  const refunds = await Promise.all(Array.from({ length: seats }, () => concurrent(statement(scope, sig(), 20, { ...options, bucket: 'refund' }))));
  assert.equal(refunds.filter((result) => result.ok).length, seats, 'every funded seat can reserve a refund after payout spend and across midnight');
  const close = sig();
  assert.equal(reserve(scope, close, 20, { ...options, bucket: 'refund' }).ok, true);
  assert.equal(finish(scope, close, 5), 't');
  assert.equal(finish(scope, close, 5), 't');
  assert.equal(sql(`select refund_remaining from public.sponsor_match_holds where scope=${q(scope)}`), '15', 'finalized cost returns unused quote just once');
}

// Use production quoting/signing code and real transaction serialization.
process.env.SUPABASE_URL = 'https://database.invalid';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'local-test-placeholder';
process.env.SOLANA_CLUSTER = 'devnet';
const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild');
mkdirSync('.probes/payment-safety', { recursive: true });
async function load(entry, name) {
  const out = `.probes/payment-safety/${name}.cjs`;
  await build({ entryPoints: [entry], outfile: out, bundle: true, platform: 'node', format: 'cjs', packages: 'external', logLevel: 'silent',
    plugins: [{ name: 'node-bs58-interop', setup(b) {
      b.onResolve({ filter: /^bs58$/ }, () => ({ path: 'bs58', namespace: 'bs58-interop' }));
      b.onLoad({ filter: /.*/, namespace: 'bs58-interop' }, () => ({ contents: 'const raw = require("bs58-original"); module.exports = raw.default ?? raw;', loader: 'js' }));
      b.onResolve({ filter: /^bs58-original$/ }, () => ({ path: require.resolve('bs58'), external: true }));
    } }],
  });
  return require(`../${out}`);
}
const { quoteSponsoredTransaction, signSponsoredTransaction, fundMatchRecovery, BudgetWallet } = await load('api/_sponsorBudget.ts', 'budget');
const { IDL, matchPda, PROGRAM_ID } = await load('src/chain/escrow.ts', 'budget-escrow');
const { refundAll } = await load('api/_refund.ts', 'budget-refund');
const conn = {
  getFeeForMessage: async () => ({ value: 5000 }),
  getMinimumBalanceForRentExemption: async (size) => size * 100,
  getMultipleAccountsInfo: async (keys) => keys.map(() => null),
  getBalanceAndContext: async () => ({ value: 1_000_000_000, context: { slot: 1000 } }),
  getLatestBlockhash: async () => ({ blockhash, lastValidBlockHeight: 100 }),
};
const transaction = () => new Transaction({ feePayer: payer.publicKey, blockhash, lastValidBlockHeight: 100 });
const instruction = (name) => new TransactionInstruction({ programId: PROGRAM_ID, keys: [{ pubkey: payer.publicKey, isSigner: true, isWritable: true }], data: Buffer.from(IDL.instructions.find((i) => i.name === name).discriminator) });
assert.deepEqual(await quoteSponsoredTransaction(conn, transaction().add(instruction('create_match'))), { cost: 5000 + 409600 + 16500, recovery: false });
assert.deepEqual(await quoteSponsoredTransaction(conn, transaction().add(instruction('claim_refund'))), { cost: 5000, recovery: true });
assert.equal((await quoteSponsoredTransaction(conn, transaction().add(instruction('set_referrer')))).cost, 9100);
const mint = Keypair.generate().publicKey;
const account = Keypair.generate().publicKey;
const ata = createAssociatedTokenAccountIdempotentInstruction(payer.publicKey, account, other.publicKey, mint);
assert.deepEqual(await quoteSponsoredTransaction(conn, transaction().add(ata), 'payout-accounts'), { cost: 21500, recovery: true }, 'verified payout preparation can use protected capacity');
assert.equal((await quoteSponsoredTransaction(conn, transaction().add(ata, ata, instruction('claim_refund')))).cost, 21500, 'ATA rent counted once');
assert.equal((await quoteSponsoredTransaction({ ...conn, getMultipleAccountsInfo: async () => [{ owner: SystemProgram.programId, data: Buffer.alloc(0) }] }, transaction().add(ata))).cost, 21500, 'prefunded empty ATA still needs rent');
assert.equal((await quoteSponsoredTransaction({ ...conn, getMultipleAccountsInfo: async () => [{ owner: mint, data: Buffer.alloc(165) }] }, transaction().add(ata))).cost, 21500, 'existing ATA can close before submission; reserve its maximum rent');
const transfer = createTransferCheckedInstruction(account, mint, other.publicKey, payer.publicKey, 1n, 6);
await assert.rejects(quoteSponsoredTransaction(conn, transaction().add(ata, transfer), 'payout-accounts'));
await assert.rejects(quoteSponsoredTransaction(conn, transaction().add(instruction('join')), 'payout-accounts'));
assert.equal((await quoteSponsoredTransaction(conn, transaction().add(instruction('claim_refund'), transfer))).recovery, false, 'cannot smuggle a transfer into recovery allowance');
await assert.rejects(quoteSponsoredTransaction(conn, transaction().add(SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: other.publicKey, lamports: 1 }))));
await assert.rejects(quoteSponsoredTransaction({ ...conn, getFeeForMessage: async () => ({ value: null }) }, transaction().add(transfer)));
const originalFetch = globalThis.fetch;
try {
  let allow = false;
  globalThis.fetch = async (url, options) => url.includes('/rpc/reserve_sponsor_lifecycle_spend') ? Response.json({ ok: allow }) : Response.json([]);
  const denied = transaction().add(instruction('join'));
  await assert.rejects(signSponsoredTransaction(conn, denied, payer));
  assert.equal(denied.signatures[0].signature, null, 'denied signature erased');
  allow = true;
  const approved = transaction().add(instruction('join'));
  await signSponsoredTransaction(conn, approved, payer);
  assert.equal(approved.verifySignatures(), true);
  let payoutReservation;
  globalThis.fetch = async (url, options) => {
    if (url.includes('/rpc/reserve_sponsor_lifecycle_spend')) {
      payoutReservation = JSON.parse(options.body);
      return Response.json({ ok: payoutReservation.p_recovery === true });
    }
    return Response.json([]);
  };
  await signSponsoredTransaction(conn, transaction().add(ata), payer, 'payout-accounts', 42n);
  assert.equal(payoutReservation.p_recovery, true);
  assert.equal(payoutReservation.p_floor, 0);
  assert.equal(payoutReservation.p_cost, 21500);
  assert.equal(payoutReservation.p_bucket, 'payout');
  assert.equal(payoutReservation.p_match, matchPda(42n).toBase58());
  await assert.rejects(signSponsoredTransaction(conn, transaction().add(ata), payer, 'payout-accounts'));
  const refundDef = IDL.instructions.find((i) => i.name === 'claim_refund');
  const refundData = Buffer.alloc(16);
  Buffer.from(refundDef.discriminator).copy(refundData);
  refundData.writeBigUInt64LE(42n, 8);
  const claimRefund = (address) => new TransactionInstruction({ programId: PROGRAM_ID, data: refundData,
    keys: refundDef.accounts.map(({ name }) => ({ pubkey: name === 'match_account' ? address : payer.publicKey, isSigner: false, isWritable: true })) });
  await signSponsoredTransaction(conn, transaction().add(ata, claimRefund(matchPda(42n))), payer);
  assert.equal(payoutReservation.p_match, matchPda(42n).toBase58());
  assert.equal(payoutReservation.p_bucket, 'refund');
  await assert.rejects(signSponsoredTransaction(conn, transaction().add(claimRefund(matchPda(43n))), payer), 'refund cannot draw from another match');
  let fundedQuote;
  globalThis.fetch = async (url, options) => {
    if (url.includes('fund_sponsor_match')) {
      fundedQuote = JSON.parse(options.body);
      return Response.json({ ok: true });
    }
    return Response.json([]);
  };
  for (const seats of [2, 3, 4, 7, 25, 40]) {
    await fundMatchRecovery(conn, payer.publicKey, matchPda(42n), 950, seats, 7);
    assert.equal(fundedQuote.p_match, matchPda(42n).toBase58());
    assert.equal(fundedQuote.p_observed_slot, 950);
    assert.equal(fundedQuote.p_payout, 3 * (8 * 16500 + 5 * 5000));
    assert.equal(fundedQuote.p_refund, (seats + 1) * 16500 + (3 * seats + 6) * 5000);
  }
  await assert.rejects(fundMatchRecovery(conn, payer.publicKey, matchPda(42n), 950, 51, 7));
  for (const malformed of [null, {}, { ok: 'true' }, { ok: 1 }]) {
    globalThis.fetch = async (url) => url.includes('/rpc/') ? Response.json(malformed) : Response.json([]);
    const refused = transaction().add(instruction('join'));
    await assert.rejects(signSponsoredTransaction(conn, refused, payer), (e) => e.name === 'Error' && e.message.includes('sponsorship'));
    assert.equal(refused.signatures[0]?.signature ?? null, null);
  }
  const history = [];
  globalThis.fetch = async (url, options) => {
    if (url.includes('finish_sponsor_lifecycle_spend')) { history.push(JSON.parse(options.body)); return Response.json(true); }
    if (url.includes('reserve_sponsor_lifecycle_spend')) {
      const args = JSON.parse(options.body);
      assert.equal(bs58.decode(args.p_signature).length, 64);
      return Response.json({ ok: true });
    }
    return Response.json([{ signature: sig(), blockhash, last_valid_height: 100 }]);
  };
  const finalized = {
    ...conn,
    getSignatureStatuses: async () => ({ value: [{ confirmationStatus: 'finalized' }] }),
    getBlockHeight: async () => 150,
    getTransaction: async () => ({ slot: 500, meta: { fee: 5000, preBalances: [1_000_000], postBalances: [990_000] } }),
  };
  await signSponsoredTransaction(finalized, transaction().add(instruction('join')), payer);
  assert.equal(history.at(-1).p_actual, 10000, 'finalized actual spend includes rent');
  await signSponsoredTransaction({ ...finalized, getSignatureStatuses: async () => ({ value: [null] }), isBlockhashValid: async () => ({ value: false, context: { slot: 700 } }) }, transaction().add(instruction('join')), payer);
  assert.equal(history.at(-1).p_actual, null, 'only finalized blockhash expiry retires an unknown hold');
  const finishedCount = history.length;
  await signSponsoredTransaction({ ...finalized, getSignatureStatuses: async () => ({ value: [null] }), isBlockhashValid: async () => ({ value: true }) }, transaction().add(instruction('join')), payer);
  assert.equal(history.length, finishedCount, 'a valid blockhash cannot release a missing transaction');
  const seats = Array.from({ length: 40 }, () => ({ key: Keypair.generate().publicKey, status: { collected: {} } }));
  const refunded = new Set();
  let legacyLimitCalls = 0;
  process.env.USDC_MINT = mint.toBase58();
  const refundConnection = { ...conn, getAccountInfo: async () => null };
  const refundProvider = {
    provider: { connection: refundConnection },
    methods: {
      claimRefund(id, recipient) {
        assert.equal(id.toString(), '42');
        return {
          accountsPartial: ({ playerAta }) => ({
            preInstructions: (ixes) => ({
              rpc: async () => {
                assert.equal(ixes.length, 1);
                assert.equal(ixes[0].keys[1].pubkey.equals(playerAta), true);
                assert.equal(ixes[0].keys[2].pubkey.equals(recipient), true);
                assert.equal(refunded.has(recipient.toBase58()), false);
                await signSponsoredTransaction(refundConnection, transaction().add(...ixes, claimRefund(matchPda(42n))), payer);
                refunded.add(recipient.toBase58());
              },
            }),
          }),
        };
      },
    },
  };
  globalThis.fetch = async (url, options) => {
    if (url.includes('sponsor_match_holds')) return Response.json([{ match_address: matchPda(42n).toBase58() }]);
    if (url.includes('reserve_sponsor_lifecycle_spend')) {
      const args = JSON.parse(options.body);
      assert.equal(args.p_match, matchPda(42n).toBase58());
      assert.equal(args.p_bucket, 'refund');
      return Response.json({ ok: true });
    }
    if (url.includes('/rpc/bump_limit')) legacyLimitCalls++;
    return Response.json([]);
  };
  await refundAll(refundProvider, 42n, { players: seats }, payer.publicKey);
  assert.equal(refunded.size, 40, 'funded refund route prepares a missing ATA for every seat');
  assert.equal(legacyLimitCalls, 0, 'funded refunds do not use the legacy global ATA quota');
  globalThis.fetch = async () => { throw new Error('database offline'); };
  await assert.rejects(signSponsoredTransaction(conn, transaction().add(instruction('join')), payer));
  const versioned = new VersionedTransaction(new TransactionMessage({ payerKey: payer.publicKey, recentBlockhash: blockhash, instructions: [transfer] }).compileToV0Message());
  await assert.rejects(new BudgetWallet(payer, conn).signTransaction(versioned));
} finally { globalThis.fetch = originalFetch; }
console.log('PASS: shared budget concurrency, match holds, 2/3/4/7/25/40-seat recovery, token-account recreation, finality, permissions and fail-closed signing.');
