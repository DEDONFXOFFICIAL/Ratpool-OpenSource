import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdirSync, readFileSync } from 'node:fs';
import { resolve, join, sep, extname } from 'node:path';
import { createServer } from 'node:http';
import { Keypair, Transaction, TransactionInstruction, SystemProgram } from '@solana/web3.js';
import { chromium } from 'playwright';

const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild');
const out = resolve('.probes/referrals'); mkdirSync(out, { recursive: true });
const env = { VITE_CHAIN: 'off', VITE_ROOM_SERVER_URL: 'https://rooms.invalid' };
const mocks = { name: 'referral-native-fixture', setup(b) {
  b.onResolve({ filter: /(?:^|\/)appShell$/ }, () => ({ path: 'shell', namespace: 'referral-mock' }));
  b.onResolve({ filter: /^@capacitor\/(core|clipboard)$/ }, ({ path }) => ({ path, namespace: 'referral-mock' }));
  b.onLoad({ filter: /.*/, namespace: 'referral-mock' }, ({ path }) => ({ contents:
    path === 'shell' ? 'export const IN_APP=true;' : path.endsWith('/core')
      ? 'export const registerPlugin=()=>({getReferrer:async()=>{if(globalThis.__install instanceof Error)throw globalThis.__install;return globalThis.__install??{};}});'
      : 'export const Clipboard={read:async()=>{if(globalThis.__clipboard instanceof Error)throw globalThis.__clipboard;return {value:globalThis.__clipboard??""};}};', loader: 'js' }));
} };
await build({ entryPoints: ['src/native/arrivalInvite.ts'], outfile: join(out, 'arrival.cjs'), bundle: true,
  platform: 'node', format: 'cjs', packages: 'external', plugins: [mocks],
  define: { 'import.meta.env': JSON.stringify(env) }, logLevel: 'silent' });
const arrival = require(join(out, 'arrival.cjs'));
globalThis.screen = { width: 1080, height: 2400 }; globalThis.devicePixelRatio = 3;
assert.equal(arrival.screenSignature(), '1080x2400@3');
globalThis.screen = { width: 2400, height: 1080 };
assert.equal(arrival.screenSignature(), '1080x2400@3');
const now = Date.now();
const installedAtSeconds = Math.floor(now / 1000);
const details = { referrer: 'ref=AB23CD', installedAtSeconds };
assert.equal(arrival.playInstallInvite(details, now), 'AB23CD');
assert.equal(arrival.playInstallInvite({ ...details, referrer: 'ref=ab23cd' }, now), 'AB23CD');
assert.equal(arrival.playInstallInvite({ ...details, referrer: 'ref=IO10OO' }, now), null);
assert.equal(arrival.playInstallInvite({ ...details, installedAtSeconds: installedAtSeconds + 3600 }, now), null);
assert.equal(arrival.playInstallInvite({ ...details, installedAtSeconds: installedAtSeconds - 31 * 86400 }, now), null);
globalThis.__install = details; globalThis.__clipboard = 'RatPool invite code: EF45GH';
assert.equal(await arrival.arrivalInvite(), 'AB23CD'); // install attribution first
globalThis.__install = new Error('old shell');
assert.equal(await arrival.arrivalInvite(), 'EF45GH'); // old website install preserved
globalThis.__clipboard = new Error('no clipboard');
const beforeFetch = globalThis.fetch;
globalThis.fetch = async () => Response.json({ code: 'AB23CD' });
assert.equal(await arrival.arrivalInvite(), 'AB23CD');
globalThis.fetch = async () => Response.json({ code: 'AB23CD' }, { status: 503 });
assert.equal(await arrival.arrivalInvite(), null);
globalThis.fetch = beforeFetch;

// Existing backend attribution rules, in memory only. No database, RPC or
// funded wallet is contacted; export the production claim function in a bundle.
process.env.SUPABASE_URL = 'https://database.invalid';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'test-placeholder';
process.env.SOLANA_CLUSTER = 'devnet';
await build({ stdin: { contents: readFileSync('api/_referral.ts', 'utf8') + '\nexport {claim as testClaim};',
  resolveDir: resolve('api'), loader: 'ts' }, outfile: join(out, 'api.cjs'), bundle: true,
  platform: 'node', format: 'cjs', packages: 'external', logLevel: 'silent' });
const api = require(join(out, 'api.cjs'));
const inviter = Keypair.generate().publicKey.toBase58();
const another = Keypair.generate().publicKey.toBase58();
const player = Keypair.generate().publicKey.toBase58();
const claims = new Map();
let hasRat = true, hasPlayed = false, stale = false, dbDown = false;
globalThis.fetch = async (raw, options = {}) => {
  const u = new URL(raw); assert.equal(u.hostname, 'database.invalid');
  if (dbDown) return new Response('offline', { status: 503 });
  if (u.pathname.endsWith('/bump_limit')) return Response.json(true);
  if (u.pathname.endsWith('/clear_old_limits')) return Response.json(null);
  if (u.pathname.endsWith('/referral_codes')) {
    const code = u.searchParams.get('code')?.slice(3);
    return Response.json(code === 'AB23CD' ? [{ wallet: inviter }] : code === 'EF45GH' ? [{ wallet: another }] : []);
  }
  if (u.pathname.endsWith('/results')) return Response.json(hasPlayed ? [{ match_id: 'fixture' }] : []);
  if (u.pathname.endsWith('/profiles')) return Response.json(hasRat ? [{ created_at: new Date(Date.now() - (stale ? 8 * 86400000 : 1000)).toISOString() }] : []);
  if (u.pathname.endsWith('/referrals')) {
    if (options.method === 'POST') {
      const row = JSON.parse(options.body);
      if (claims.has(row.referred_wallet)) return new Response(null, { status: 409 });
      claims.set(row.referred_wallet, row); return new Response(null, { status: 201 });
    }
    const who = u.searchParams.get('referred_wallet')?.slice(3);
    if (options.method === 'PATCH') {
      const patch = JSON.parse(options.body);
      assert.deepEqual(Object.keys(patch), ['verified_at']);
      const row = claims.get(who); if (row && !row.verified_at) row.verified_at = patch.verified_at;
      return new Response(null, { status: 204 });
    }
    return Response.json(claims.has(who) ? [claims.get(who)] : []);
  }
  throw new Error('Unexpected fixture query');
};
try {
  assert.equal((await api.testClaim(player, 'ab23cd')).referrer, inviter);
  assert.equal((await api.testClaim(player, 'AB23CD')).verified, true);
  assert.equal(claims.size, 1);
  await assert.rejects(api.testClaim(player, 'EF45GH'), (e) => e.status === 409);
  await assert.rejects(api.testClaim(inviter, 'AB23CD'), (e) => e.status === 400);
  await assert.rejects(api.testClaim(another, 'IO10OO'), (e) => e.status === 400);
  claims.clear(); hasPlayed = true;
  await assert.rejects(api.testClaim(player, 'AB23CD'), (e) => e.status === 409);
  hasPlayed = false; stale = true;
  await assert.rejects(api.testClaim(player, 'AB23CD'), (e) => e.status === 409);
  stale = false; hasRat = false;
  assert.equal((await api.testClaim(player, 'AB23CD')).verified, false);
  await api.verifyReferral(player);
  assert.ok(claims.get(player).verified_at);
  assert.equal(claims.get(player).referrer_wallet, inviter);
  dbDown = true;
  await assert.rejects(api.testClaim(player, 'AB23CD'), (e) => e.status === 502);
} finally { globalThis.fetch = beforeFetch; }

async function module(name, entry) {
  await build({ entryPoints: [entry], outfile: join(out, name + '.cjs'), bundle: true, platform: 'node', format: 'cjs',
    packages: 'external', define: { 'import.meta.env': '{}' }, logLevel: 'silent' });
  return require(join(out, name + '.cjs'));
}
const { checkReferralTx } = await module('transaction', 'src/economy/txCheck.ts');
const { IDL, PROGRAM_ID, referralPda } = await module('escrow', 'src/chain/escrow.ts');
const owner = Keypair.generate().publicKey, referrer = Keypair.generate().publicKey, payer = Keypair.generate().publicKey;
const tag = IDL.instructions.find((i) => ['set_referrer', 'setReferrer'].includes(i.name)).discriminator;
function inviteTx(who = referrer, feePayer = payer) {
  return new Transaction({ feePayer, recentBlockhash: Keypair.generate().publicKey.toBase58() }).add(new TransactionInstruction({
    programId: PROGRAM_ID, data: Buffer.concat([Buffer.from(tag), who.toBuffer()]), keys: [
      { pubkey: referralPda(owner), isSigner: false, isWritable: true }, { pubkey: owner, isSigner: true, isWritable: false },
      { pubkey: payer, isSigner: true, isWritable: true }, { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ],
  }));
}
checkReferralTx(inviteTx(), { owner, referrer });
assert.throws(() => checkReferralTx(inviteTx(payer), { owner, referrer }));
assert.throws(() => checkReferralTx(inviteTx(referrer, owner), { owner, referrer }));
const injected = inviteTx(); injected.add(injected.instructions[0]);
assert.throws(() => checkReferralTx(injected, { owner, referrer }));
console.log('PASS: Play attribution and existing arrival fallbacks, expiration, first-referrer permanence, self/old/paid-player restrictions, profile verification, DB outage and chosen-referrer transaction binding');

for (const path of ['vercel.json', 'site/vercel.json']) {
  assert.ok(JSON.parse(readFileSync(path)).rewrites.some((r) => r.source === '/r/:code' && r.destination === '/'));
}
const siteRoot = resolve('site/dist');
const server = createServer((req, res) => {
  let path = new URL(req.url, 'http://localhost').pathname;
  if (/^\/r\/[^/]+\/?$/.test(path) || path === '/') path = '/index.html';
  const file = resolve(siteRoot, '.' + path);
  if (!file.startsWith(siteRoot + sep)) { res.writeHead(403).end(); return; }
  try {
    res.setHeader('Content-Type', ({ '.html': 'text/html', '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' })[extname(file)] ?? 'application/octet-stream');
    res.end(readFileSync(file));
  } catch { res.writeHead(404).end(); }
});
await new Promise((resolve) => server.listen(4207, '127.0.0.1', resolve));
let browser;
try {
  browser = await chromium.launch({ headless: true, channel: 'chromium' });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/130.0 Mobile Safari/537.36' });
  await context.addInitScript(() => {
    window.__copies = []; window.__beacons = [];
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => { window.__copies.push(text); } } });
    navigator.sendBeacon = (url, body) => { window.__beacons.push({ url, body }); return true; };
  });
  await context.route('https://play.google.com/**', (route) => route.fulfill({ contentType: 'text/html', body: 'Intercepted Google Play' }));
  const page = await context.newPage();
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await page.goto('http://127.0.0.1:4207/r/AB23CD');
  await page.locator('#invite-strip').waitFor();
  const href = await page.locator('#dl-play').getAttribute('href');
  assert.equal(new URL(href).searchParams.get('id'), 'xyz.ratpool.app');
  assert.equal(new URL(href).searchParams.get('referrer'), 'ref=AB23CD');
  assert.equal(arrival.playInstallInvite({ referrer: new URL(href).searchParams.get('referrer'), installedAtSeconds }), 'AB23CD');
  assert.equal(JSON.parse(await page.evaluate(() => localStorage.getItem('ratpool.ref'))).code, 'AB23CD');
  await page.locator('.get-app').first().click();
  const popup = page.waitForEvent('popup'); await page.locator('#dl-play').click(); const play = await popup;
  await play.waitForLoadState(); await play.close();
  assert.ok((await page.evaluate(() => window.__copies)).includes('RatPool invite code: AB23CD'));
  const beacon = await page.evaluate(async () => JSON.parse(await window.__beacons[0].body.text()));
  assert.equal(beacon.code, 'AB23CD');
  assert.match(await page.locator('#dl-apk').getAttribute('href'), /source=website/);
  await page.screenshot({ path: join(out, 'invite-play-download.png') });
  await page.goto('http://127.0.0.1:4207/r/EF45GH');
  await page.locator('#invite-strip').waitFor();
  assert.equal(new URL(await page.locator('#dl-play').getAttribute('href')).searchParams.get('referrer'), 'ref=AB23CD');
  assert.deepEqual(errors, []);
  console.log('PASS: actual website invite route, first-invite retention, Play referrer URL, native parsing, clipboard and beacon handoff, and separate website APK choice');
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
