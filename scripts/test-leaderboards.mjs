import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import nacl from 'tweetnacl';
import { Keypair } from '@solana/web3.js';

const require = createRequire(import.meta.url);
// Load Anchor's server-only Wallet export before the client tests install window.
require('@anchor-lang/core');
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild');
mkdirSync('.probes/leaderboards', { recursive: true });
async function load(name, entry, options = {}) {
  const outfile = `.probes/leaderboards/${name}.${options.format === 'esm' ? 'mjs' : 'cjs'}`;
  await build({ entryPoints: [entry], outfile, bundle: true, platform: 'node', format: 'cjs',
    packages: 'external', logLevel: 'silent', ...options });
  return options.format === 'esm' ? import(pathToFileURL(join(process.cwd(), outfile)).href) : require(`../${outfile}`);
}

const rules = await load('rules', 'src/state/skulls.ts');
for (const [entry, factor] of [[1,1],[10,2],[20,3],[50,4]]) {
  for (let rank=1;rank<=40;rank++) {
    assert.equal(rules.skullsForRank(rank,entry), rank<=7 ? [100,90,80,60,50,40,30][rank-1]*factor : 10);
    assert.equal(rules.skullsForRank(rank,entry,1), ([50,30,20][rank-1]??10)*factor);
    assert.equal(rules.freePlaySkullsForRank(rank), [50,45,40,30,25,20,15][rank-1]??10);
  }
}
for (const rank of [NaN,Infinity,0,-1,1.5]) assert.equal(rules.skullsForRank(rank,50),0);
assert.equal(rules.skullsForRank(1),100);
assert.equal(rules.skullsForRank(1,0.1,1),50);

// Production Free Play module, with device storage and demo build configuration.
globalThis.window = new EventTarget();
const storage = new Map();
globalThis.localStorage = { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => storage.set(k, v), removeItem: (k) => storage.delete(k) };
const local = await load('local', 'src/state/freePlay.ts', {
  define: { 'import.meta.env': JSON.stringify({ VITE_CHAIN: 'off' }) },
});
const first = await local.beginFreePlay(null);
assert.equal(local.finishFreePlay(first, 2, 599999, true), 'practice');
assert.equal(local.finishFreePlay(first, 2, 600000, false), 'practice');
assert.equal(local.finishFreePlay(first, 2, 600000, true), 'credited');
assert.equal(local.loadFreeScores().total, 45); // bot first, player second
assert.equal(local.finishFreePlay(first, 1, 600000, true), 'credited');
assert.equal(local.loadFreeScores().total, 45); // duplicate callback cannot change award
assert.equal(Object.keys(local.loadFreeScores().credited).length, 1); // no bot rows
assert.equal(local.finishFreePlay(await local.beginFreePlay(null), 40, 600000, true), 'credited');
assert.equal(local.loadFreeScores().total, 55);
assert.equal(local.finishFreePlay(await local.beginFreePlay(null), 0, 600000, true), 'practice');
assert.equal(local.finishFreePlay({ ...first, owner: 'another-wallet' }, 1, 600000, true), 'practice');

process.env.SUPABASE_URL = 'https://database.invalid';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'local-test-placeholder';
process.env.SOLANA_CLUSTER = 'devnet';
const api = await load('api', 'api/_freeplay.ts');
const owner = Keypair.generate();
const wallet = owner.publicKey.toBase58();
const session = randomUUID();
function body(action, rank = 2, elapsedMs = 600000, signer = owner, network = 'devnet', version = 1, aim) {
  const detail = (action === 'start' ? session : `${session} ${rank} ${elapsedMs}`) + (version === 1 ? '' : ` v${version}`) + (aim ? ` aim ${aim.total} ${aim.peak}` : '');
  const message = ['RatPool request', 'site: ratpool.example', `network: ${network}`, `wallet: ${wallet}`,
    `action: freeplay-${action}`, `detail: ${detail}`, `issued: ${new Date().toISOString()}`,
    `nonce: ${randomBytes(16).toString('hex')}`].join('\n');
  return { freePlay: action, wallet, session, rank, elapsedMs, rewardVersion: version, aim,
    proof: { message, signature: Buffer.from(nacl.sign.detached(Buffer.from(message), signer.secretKey)).toString('base64') } };
}
const seen = new Set();
let rpcCount = 0;
const originalFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  const args = JSON.parse(options.body);
  if (String(url).endsWith('/bump_limit')) {
    if (!args.k.startsWith('proof:')) return Response.json(true);
    const duplicate = seen.has(args.k); seen.add(args.k); return Response.json(!duplicate);
  }
  if (String(url).endsWith('/clear_old_limits')) return Response.json(null);
  rpcCount++;
  assert.equal(args.p_wallet, wallet);
  assert.equal(args.p_network, 'devnet');
  assert.equal(args.p_session, session);
  assert.equal(args.p_skulls, undefined);
  return Response.json({ ok: true, session, awarded: 30, total: 30 });
};
const req = new Request('http://localhost/api/profile');
try {
  const start = body('start');
  assert.equal((await api.freePlayMessage(start, req)).ok, true);
  await assert.rejects(api.freePlayMessage(start, req), (e) => e.status === 409);
  assert.equal((await api.freePlayMessage(body('finish'), req)).awarded, 30);
  assert.equal((await api.freePlayMessage(body('start',2,600000,owner,'devnet',2),req)).ok,true);
  assert.equal((await api.freePlayMessage(body('finish',7,600000,owner,'devnet',2),req)).ok,true);
  const reviewed = body('finish', 2, 600000, owner, 'devnet', 2, {total: 9, peak: 5});
  assert.equal((await api.freePlayMessage(reviewed, req)).awarded, 30);
  const altered = body('finish', 2, 600000, owner, 'devnet', 2, {total: 9, peak: 5});
  altered.aim.peak = 6;
  await assert.rejects(api.freePlayMessage(altered, req), e => e.status === 401);
  const versionTamper = body('start'); versionTamper.rewardVersion=2;
  await assert.rejects(api.freePlayMessage(versionTamper,req),(e)=>e.status===401);
  const before = rpcCount;
  await assert.rejects(api.freePlayMessage(body('finish', 2, 600000, Keypair.generate()), req), (e) => e.status === 401);
  await assert.rejects(api.freePlayMessage(body('finish', 2, 600000, owner, 'mainnet-beta'), req), (e) => e.status === 400);
  const tampered = body('finish'); tampered.rank = 1;
  await assert.rejects(api.freePlayMessage(tampered, req), (e) => e.status === 401);
  for (const rank of [0, 41, 1.5]) await assert.rejects(api.freePlayMessage(body('finish', rank), req), (e) => e.status === 400);
  await assert.rejects(api.freePlayMessage(body('finish', 1, 599999), req), (e) => e.status === 400);
  assert.equal(rpcCount, before);
  globalThis.fetch = async () => new Response('unavailable', { status: 503 });
  await assert.rejects(api.freePlayMessage(body('finish'), req), (e) => e.status === 503);
} finally { globalThis.fetch = originalFetch; }

// The real live-client queue retains failed submissions and uses a new proof
// on retry. Expose private functions only in this disposable bundled harness.
const live = await load('live-client', undefined, { entryPoints: undefined,
  stdin: { contents: readFileSync('src/state/freePlay.ts', 'utf8') + '\nexport { flush as testFlush }; export { setProfileScope as testScope } from "./profileScope"; export { fetchFreePlayBoard as testBoard } from "@/chain/db";',
    resolveDir: join(process.cwd(), 'src/state'), loader: 'ts' },
  define: { 'import.meta.env': JSON.stringify({ VITE_CHAIN: 'on', VITE_SOLANA_CLUSTER: 'devnet',
    VITE_ESCROW_PROGRAM_ID: wallet, VITE_USDC_MINT: wallet,
    VITE_SUPABASE_URL: 'https://database.invalid', VITE_SUPABASE_ANON_KEY: 'test-anon' }) },
});
live.testScope(wallet);
const sign = async (message) => nacl.sign.detached(message, owner.secretKey);
let offline = false;
const proofTexts = [];
globalThis.fetch = async (_url, options) => {
  const posted = JSON.parse(options.body);
  proofTexts.push(posted.proof.message);
  if (offline) throw new Error('offline');
  return Response.json({ ok: true, session: posted.session, awarded: 40, total: 120 });
};
try {
  const queued = await live.beginFreePlay(wallet, sign);
  assert.equal(queued.ranked, true);
  assert.equal(live.finishFreePlay(queued, 3, 600000, true), 'pending');
  assert.equal(live.loadFreeScores().total, 0); // no unconfirmed global award
  assert.equal(live.loadFreeScores().pending.length, 1);
  offline = true;
  await live.testFlush(wallet, sign);
  assert.equal(live.loadFreeScores().pending.length, 1);
  offline = false;
  await live.testFlush(wallet, sign);
  assert.equal(live.loadFreeScores().pending.length, 0);
  assert.equal(live.loadFreeScores().total, 120);
  assert.equal(live.loadFreeScores().credited[queued.id], 40);
  assert.notEqual(proofTexts.at(-1), proofTexts.at(-2));
  live.testScope('another-account');
  assert.equal(live.loadFreeScores().total, 0);
  assert.equal(live.finishFreePlay(queued, 1, 600000, true), 'practice');
  live.testScope(wallet);
  assert.equal(live.loadFreeScores().total, 120);
  offline = true;
  const retrySession = live.createFreeSession(wallet);
  await assert.rejects(live.beginFreePlay(wallet, sign, retrySession), /offline/);
  assert.equal(retrySession.ranked, false, 'a failed start cannot enter an unranked match');
  offline = false;
  const retried = await live.beginFreePlay(wallet, sign, retrySession);
  assert.equal(retried.id, retrySession.id, 'response-loss retries keep the original server clock');
  assert.equal(retried.ranked, true);
  await assert.rejects(live.beginFreePlay(wallet), /Reconnecting/);
  live.finishFreePlay(retried, 1, 600000, true);
  globalThis.fetch = async () => Response.json({ ok: false, error: 'Session expired.' }, { status: 400 });
  await live.testFlush(wallet, sign);
  assert.equal(live.loadFreeScores().rejected[retried.id], 'Session expired.', 'a rejected credit keeps its reason for the results screen');
  globalThis.fetch = async (url, options = {}) => {
    const parsed = new URL(url);
    assert.equal(parsed.searchParams.get('network'), 'eq.devnet');
    if (options.method === 'HEAD') return new Response(null, { headers: { 'content-range': '0-0/1' } });
    return Response.json(parsed.searchParams.has('wallet') ? [] : [{ wallet: 'fixture-other-human', name: 'Alice', skulls: 50, rank: 1 }]);
  };
  const newcomer = await live.testBoard(wallet, 'New Player');
  assert.equal(newcomer.self.rank, 2);
  assert.equal(newcomer.total, 2); // never display position 2 of 1
  assert.equal(newcomer.self.skulls, 0);
  globalThis.fetch = async () => new Response('unavailable', { status: 503 });
  assert.equal(await live.testBoard(wallet, 'New Player'), null);
} finally { globalThis.fetch = originalFetch; }

// Exercise the production settlement recorder with chain reads already done.
// Bundle-only export avoids adding a new HTTP handler to the production API.
const recorder = await load('settlement', undefined, { entryPoints: undefined,
  // Node's CJS test harness sees bs58 v6's default twice; normalize that
  // package boundary without changing production settlement code.
  plugins: [{ name: 'node-bs58-interop', setup(b) {
    b.onResolve({ filter: /^bs58$/ }, () => ({ path: 'bs58', namespace: 'bs58-interop' }));
    b.onLoad({ filter: /.*/, namespace: 'bs58-interop' }, () => ({ contents: 'const raw = require("bs58-original"); module.exports = raw.default ?? raw;', loader: 'js' }));
    b.onResolve({ filter: /^bs58-original$/ }, () => ({ path: require.resolve('bs58'), external: true }));
  } }],
  stdin: { contents: readFileSync('api/match/settle.ts', 'utf8') + '\nexport { record as testRecord };',
    resolveDir: join(process.cwd(), 'api/match'), loader: 'ts' } });
const storedResults = new Map();
const referralEarnings = new Map();
let storedPrice = 50;
let readOutage = false;
let pointsOutage = false;
let pointCalls = 0;
let markerCalls = 0;
let markerMissing = false;
globalThis.fetch = async (url, options = {}) => {
  const path = new URL(url).pathname;
  if (!options.method || options.method === 'GET') {
    if (path.endsWith('/results')) return readOutage ? new Response('outage', { status: 503 }) : Response.json([...storedResults.values()].slice(0, 1));
    if (path.endsWith('/matches')) return Response.json([{ entry: storedPrice }]);
  }
  if (path.endsWith('/credit_paid_referral_points')) {
    pointCalls++;
    const args=JSON.parse(options.body);
    assert.equal(args.p_winners.length,7); assert.equal(args.p_network,'devnet');
    assert.match(args.p_source_key,/:1791400000$/);
    return pointsOutage ? new Response('outage',{status:503}) : Response.json({ok:true,credited:20});
  }
  if (path.endsWith('/matches') && options.method === 'PATCH') {
    const update = JSON.parse(options.body);
    if (update.payout_recorded_at) {
      markerCalls++;
      assert.match(new URL(url).searchParams.get('signature'), /^eq\./);
      return Response.json(markerMissing ? [] : [{ id: '2' }]);
    }
  }
  if (path.endsWith('/results')) {
    assert.match(options.headers.prefer, /resolution=ignore-duplicates/);
    for (const row of JSON.parse(options.body)) if (!storedResults.has(row.wallet)) storedResults.set(row.wallet, row);
  }
  if (path.endsWith('/referral_earnings')) {
    for (const row of JSON.parse(options.body)) referralEarnings.set(`${row.match_id}:${row.referred_wallet}`, row);
  }
  return new Response(null, { status: 204 });
};
const pay = { winners: ['alice', 'bob'], amounts: [60_000_000n, 30_000_000n],
  referred: [{ friend: 'alice', referrer: 'inviter', amount: 1_000_000n }],
  pool: 100_000_000n, fee: 10_000_000n, signature: 'fixture' };
try {
  assert.equal((await recorder.testRecord(1n, ['alice', 'bob'], ['alice', 'bob'], pay, 50_000_000n)).recorded, true);
  assert.equal(storedResults.get('alice').skulls, 200);
  assert.equal(storedResults.get('bob').skulls, 120);
  await recorder.testRecord(1n, ['alice', 'bob'], ['alice', 'bob'], pay);
  assert.equal(storedResults.get('alice').skulls, 200);
  assert.equal(referralEarnings.size, 1);
  assert.deepEqual(referralEarnings.get('1:alice'), {
    match_id: '1', referred_wallet: 'alice', referrer_wallet: 'inviter', amount: 1,
  }); // retry and skull multiplier never change or double referral earnings
  storedResults.clear();
  storedResults.set('alice', { wallet: 'alice', rank: 1, skulls: 50 }); // historical base rule
  await recorder.testRecord(1n, ['alice', 'bob'], ['alice', 'bob'], pay, 50_000_000n);
  assert.equal(storedResults.get('alice').skulls, 50);
  assert.equal(storedResults.get('bob').skulls, 30); // fills legacy missing row at same rule
  storedResults.clear();
  storedPrice = 20;
  await recorder.testRecord(1n, ['alice', 'bob'], ['alice', 'bob'], pay); // closed vault recovery
  assert.equal(storedResults.get('alice').skulls, 150);
  readOutage = true;
  assert.equal((await recorder.testRecord(1n, ['alice', 'bob'], ['alice', 'bob'], pay)).recorded, false);
  readOutage=false; storedResults.clear();
  const humanOrder=Array.from({length:40},(_,i)=>`human-${i}`);
  const v6={...pay,economyVersion:6,winnerWeights:[10,9,8,6,5,4,3],collectedAt:1791400000,
    winners:humanOrder.slice(0,7),amounts:[8n,7n,6n,4n,4n,3n,2n],referred:[]};
  assert.equal((await recorder.testRecord(2n,humanOrder,humanOrder,v6,50_000_000n)).recorded,true);
  assert.equal(storedResults.get('human-0').skulls,400);
  assert.equal(storedResults.get('human-6').skulls,120);
  assert.equal(storedResults.get('human-7').skulls,10);
  assert.equal(storedResults.get('human-39').skulls,10);
  const cashCount=referralEarnings.size;
  await recorder.testRecord(2n,humanOrder,humanOrder,v6,50_000_000n);
  assert.equal(referralEarnings.size,cashCount); assert.equal(pointCalls,2);
  pointsOutage=true;
  const beforeOutage = markerCalls;
  assert.equal((await recorder.testRecord(2n,humanOrder,humanOrder,v6,50_000_000n)).recorded,false);
  assert.equal(markerCalls,beforeOutage);
  pointsOutage=false; markerMissing=true;
  assert.equal((await recorder.testRecord(2n,humanOrder,humanOrder,v6,50_000_000n)).recorded,false);
  assert.equal(markerCalls,beforeOutage+1);
  markerMissing=false;
  const priorPoints = pointCalls;
  for (const count of [2,3,4,7,14,19,24,25,40]) {
    const order = humanOrder.slice(0,count);
    const prizes = [2,4,7,10,14,19,25].filter(n => n <= count).length;
    const receipt = { ...v6, economyVersion:7, winners:order.slice(0,prizes), amounts:v6.amounts.slice(0,prizes) };
    storedResults.clear();
    assert.equal((await recorder.testRecord(3n,order,order,receipt,1_000_000n)).recorded,true);
    assert.equal(storedResults.get(order[0]).skulls,Math.floor(100*Math.min(24,count-1)/24));
    assert.equal(storedResults.get(order[prizes]).skulls,Math.floor(10*Math.min(24,count-1)/24));
    if(count<25) assert.equal(pointCalls,priorPoints);
  }
  assert.equal(pointCalls,priorPoints+2);
} finally { globalThis.fetch = originalFetch; }

console.log('PASS: pool multipliers, human-only awards, duplicate/early/flagged protection, signed API ownership/network/replay/outage checks, immutable legacy awards and closed-vault recovery');

// Optional real PostgreSQL regression suite. Never accepts a remote hostname,
// production connection string or arbitrary database name. Fixture DB only.
if (process.argv.includes('--sql')) {
  const bin = process.env.FREE_PLAY_TEST_PG_BIN || 'C:/Program Files/PostgreSQL/17/bin';
  const port = process.env.FREE_PLAY_TEST_PORT || '55439';
  assert.match(port, /^\d{4,5}$/);
  const args = ['-X', '-h', '127.0.0.1', '-p', port, '-U', 'postgres', '-d', 'ratpool_leaderboard_test', '-v', 'ON_ERROR_STOP=1', '-At'];
  const sql = (input) => execFileSync(join(bin, process.platform === 'win32' ? 'psql.exe' : 'psql'), args, { input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim().replaceAll('\r\n', '\n');
  assert.equal(sql('select current_database();'), 'ratpool_leaderboard_test');
  sql(readFileSync('supabase/schema.sql', 'utf8'));
  sql('grant select on public.profiles to anon, authenticated;'); // Supabase default grants
  const migration = readFileSync('supabase/2026-11-25-free-play-leaderboard.sql', 'utf8');
  sql(migration);
  sql(migration); // rerun safe
  sql(`truncate public.free_play_sessions, public.free_play_totals;
    insert into public.profiles(wallet,name) values('fixture-free-a','Alice'),('fixture-free-b','Bob') on conflict(wallet) do nothing;`);
  function call(name, ...values) {
    const literals = values.map((v) => typeof v === 'number' ? String(v) : `'${String(v).replaceAll("'", "''")}'`).join(',');
    return JSON.parse(sql(`select public.${name}(${literals});`));
  }
  const begin = (id, w = 'fixture-free-a', net = 'devnet') => call('start_free_play_session', net, w, id);
  const finish = (id, rank = 2, ms = 600000, w = 'fixture-free-a', net = 'devnet') => call('finish_free_play_session', net, w, id, rank, ms);
  const age = (id, secs = 601) => sql(`update public.free_play_sessions set started_at=clock_timestamp()-interval '${secs} seconds' where id='${id}';`);
  const a = randomUUID();
  assert.equal(begin(a).ok, true);
  const at = sql(`select started_at from public.free_play_sessions where id='${a}';`);
  assert.equal(begin(a).ok, true);
  assert.equal(sql(`select started_at from public.free_play_sessions where id='${a}';`), at);
  assert.equal(finish(a).ok, false); // server clock blocks accelerated client
  age(a);
  assert.equal(finish(a, 2, 600000, 'fixture-free-b').ok, false);
  assert.equal(finish(a, 2, 600000, 'fixture-free-a', 'mainnet-beta').ok, false);
  assert.equal(finish(a, 41).ok, false);
  assert.equal(finish(a, 2, 599999).ok, false);
  assert.equal(finish(a).awarded, 30);
  assert.equal(finish(a,1).awarded,30);
  assert.equal(sql("select matches from public.free_play_totals where wallet='fixture-free-a' and network='devnet';"), '1');
  const concurrent = randomUUID(); begin(concurrent); age(concurrent);
  const run = promisify(execFile);
  const responses = await Promise.all(Array.from({ length: 5 }, () => run(join(bin, process.platform === 'win32' ? 'psql.exe' : 'psql'),
    [...args, '-c', `select public.finish_free_play_session('devnet','fixture-free-a','${concurrent}',1,600000);`])));
  assert.equal(new Set(responses.map((r) => JSON.parse(r.stdout).total)).size, 1);
  assert.equal(sql("select matches from public.free_play_totals where wallet='fixture-free-a' and network='devnet';"), '2');
  const abandoned = randomUUID(); begin(abandoned);
  const replacement = randomUUID(); begin(replacement);
  age(abandoned);
  assert.equal(finish(abandoned).ok, false); // new tab replaces unfinished match
  age(replacement);
  const next = randomUUID(); begin(next);
  assert.equal(finish(replacement, 3).awarded, 20); // queued completed claim survives next start
  age(next, 172801);
  assert.equal(finish(next).ok, false); // stale uncompleted claim
  assert.equal(begin(randomUUID(), 'bot-with-no-profile').ok, false);
  // All 40 places match the actual shared TS rules.
  for (let rank = 1; rank <= 40; rank++) {
    const id = randomUUID(); begin(id); age(id);
    assert.equal(finish(id, rank).awarded, rules.freePlaySkullsForRank(rank,1));
  }
  const main = randomUUID(); begin(main, 'fixture-free-a', 'mainnet-beta'); age(main);
  assert.equal(finish(main, 1, 600000, 'fixture-free-a', 'mainnet-beta').total, 50);
  assert.equal(sql("select count(*) from public.free_play_totals where wallet not in ('fixture-free-a','fixture-free-b');"), '0');
  // Every new board row has a profile; no session/private signature exposure.
  assert.equal(sql("select has_table_privilege('anon','public.free_play_sessions','select');"), 'f');
  assert.equal(sql("select has_table_privilege('authenticated','public.free_play_totals','insert');"), 'f');
  assert.equal(sql("select has_function_privilege('anon','public.finish_free_play_session(text,text,uuid,integer,integer)','execute');"), 'f');
  assert.equal(sql("set role anon; select count(*) from public.free_play_leaderboard;"), 'SET\n2');
  // Off-top-100 ranks are exact, including ties.
  sql(`insert into public.profiles(wallet,name) select 'fixture-rank-'||g, 'Rank'||lpad(g::text,3,'0') from generate_series(1,105) g on conflict(wallet) do nothing;
    insert into public.free_play_totals(network,wallet,skulls,matches) select 'localnet', 'fixture-rank-'||g, 10,1 from generate_series(1,105) g;`);
  assert.equal(sql("select rank from public.free_play_leaderboard where network='localnet' and wallet='fixture-rank-105';"), '105');
  assert.equal(sql("select count(*) from public.leaderboard where wallet like 'fixture-free-%';"), '0');
  console.log('PASS: real PostgreSQL migration rerun, all 40 awards, server timer, ownership, exactly-once totals, parallel-session replacement, offline claims, network separation, bot/profile exclusion, RLS and off-board tie ranks');
}
