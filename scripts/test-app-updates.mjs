import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { resolve, join, sep, extname } from 'node:path';
import { spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { chromium } from 'playwright';
import { playHandoffConfig, playReleaseMetadata, PLAY_STORE_URL } from './activate-play-release.mjs';

const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve('vite/package.json'))('esbuild');
const out = resolve('.probes/app-updates');
mkdirSync(out, { recursive: true });
const projectMetadataBefore = readFileSync('site/public/download/version.json', 'utf8');
const nativeMocks = { name: 'native-update-fixture', setup(b) {
  b.onResolve({ filter: /(?:^|\/)appShell$/ }, () => ({ path: 'appShell', namespace: 'update-fixture' }));
  b.onResolve({ filter: /^@capacitor\/app$/ }, () => ({ path: 'app', namespace: 'update-fixture' }));
  b.onLoad({ filter: /.*/, namespace: 'update-fixture' }, ({ path }) => ({ loader: 'js', contents: path === 'appShell'
    ? 'export const IN_APP = true;'
    : 'export const App = { getInfo: async () => ({build:String(globalThis.__installed ?? 51)}), addListener: async (event, fn) => { globalThis.__nativeResume=fn; return {remove:async()=>{}}; } };' }));
} };
await build({ entryPoints: ['src/native/updateCheck.ts'], outfile: join(out, 'check.cjs'), bundle: true,
  format: 'cjs', platform: 'node', packages: 'external', plugins: [nativeMocks], logLevel: 'silent' });
const check = require(join(out, 'check.cjs'));
assert.equal(check.PLAY_STORE_URL, PLAY_STORE_URL);
const release = { channel: 'play', versionCode: 53, versionName: '0.4.8.9', minVersionCode: 51 };
assert.deepEqual(check.availablePlayUpdate('51', release), { version: '0.4.8.9', code: 53, required: false });
assert.equal(check.availablePlayUpdate('53', release), null);
assert.equal(check.availablePlayUpdate('54', release), null);
assert.equal(check.availablePlayUpdate('51', { ...release, channel: undefined }), null);
assert.equal(check.availablePlayUpdate('51', { ...release, channel: 'website' }), null);
assert.equal(check.availablePlayUpdate('51', { ...release, minVersionCode: 54 }), null);
assert.equal(check.availablePlayUpdate('51', { ...release, versionCode: 53.5 }), null);
assert.equal(check.availablePlayUpdate('bad', release), null);
assert.equal(check.availablePlayUpdate('50', release).required, true);
const fetchBefore = globalThis.fetch;
globalThis.fetch = async () => Response.json(release);
assert.equal((await check.newerAppVersion()).code, 53);
globalThis.fetch = async () => { throw new Error('offline'); };
assert.equal(await check.newerAppVersion(), null);
globalThis.fetch = fetchBefore;
let opened;
globalThis.window = { location: { assign: (url) => { opened = url; } } };
check.openPlayStore(); assert.equal(opened, PLAY_STORE_URL);

// A disposable website fixture proves publishing an APK does not announce an
// unavailable Play release, and the later legacy redirect keeps website choice.
const fixture = join(out, 'release-fixture');
for (const dir of ['site/public/download', 'android/app/src/main/assets', 'android/app/build/outputs/apk/release']) mkdirSync(join(fixture, dir), { recursive: true });
const gradle = 'versionCode 53\nversionName "0.4.8.9"\n';
const current = { versionCode: 51, versionName: '0.4.8.7', minVersionCode: 51 };
writeFileSync(join(fixture, 'android/app/build.gradle'), gradle);
writeFileSync(join(fixture, 'android/app/src/main/assets/capacitor.config.json'), JSON.stringify({ android: { webContentsDebuggingEnabled: false } }));
writeFileSync(join(fixture, 'android/app/build/outputs/apk/release/app-release.apk'), 'local fixture, not an APK');
writeFileSync(join(fixture, 'site/index.html'), '<a id="dl-apk" href="/download/RatPool.apk?v=51">Website</a>');
writeFileSync(join(fixture, 'site/public/download/version.json'), JSON.stringify(current));
writeFileSync(join(fixture, 'site/public/download/min-version.txt'), '51');
for (const path of ['vercel.json', 'site/vercel.json']) writeFileSync(join(fixture, path), JSON.stringify({ rewrites: [{ source: '/keep', destination: '/kept' }] }));
let run = spawnSync(process.execPath, [resolve('scripts/publish-apk.mjs')], { cwd: fixture, encoding: 'utf8' });
assert.equal(run.status, 0, run.stderr);
assert.deepEqual(JSON.parse(readFileSync(join(fixture, 'site/public/download/version.json'))), current);
assert.equal(JSON.parse(readFileSync(join(fixture, 'site/public/download/website-version.json'))).versionCode, 53);
assert.match(readFileSync(join(fixture, 'site/index.html'), 'utf8'), /source=website/);
run = spawnSync(process.execPath, [resolve('scripts/activate-play-release.mjs')], { cwd: fixture, encoding: 'utf8' });
assert.notEqual(run.status, 0); // no accidental activation
assert.deepEqual(JSON.parse(readFileSync(join(fixture, 'site/public/download/version.json'))), current);
run = spawnSync(process.execPath, [resolve('scripts/activate-play-release.mjs'), '--play-live'], { cwd: fixture, encoding: 'utf8' });
assert.equal(run.status, 0, run.stderr);
assert.deepEqual(JSON.parse(readFileSync(join(fixture, 'site/public/download/version.json'))), release);
assert.throws(() => playReleaseMetadata(gradle, { versionCode: 54 }, '51'));
assert.throws(() => playReleaseMetadata(gradle, current, '54'));
const prepared = JSON.parse(readFileSync(join(fixture, 'vercel.json')));
assert.deepEqual(prepared.rewrites, [{ source: '/keep', destination: '/kept' }]);
assert.equal(playHandoffConfig(prepared).redirects.length, 1);
const redirect = prepared.redirects[0];
function legacyDestination(raw) {
  const u = new URL(raw, 'https://www.ratpool.example');
  if (u.pathname !== redirect.source) return null;
  if (!redirect.has.every((r) => new RegExp(`^(?:${r.value})$`).test(u.searchParams.get(r.key) ?? ''))) return null;
  if (!redirect.missing.every((r) => u.searchParams.get(r.key) !== r.value)) return null;
  return redirect.destination;
}
assert.equal(legacyDestination('/download/RatPool.apk?v=53'), PLAY_STORE_URL);
assert.equal(legacyDestination('/download/RatPool.apk?v=53&source=website'), null);
assert.equal(legacyDestination('/download/RatPool.apk'), null);
assert.equal(legacyDestination('/download/another.apk?v=53'), null);
assert.equal(readFileSync('site/public/download/version.json', 'utf8'), projectMetadataBefore); // fixtures leave actual project untouched
console.log('PASS: Play-only availability, version validation, offline checks, APK publishing isolation, safe activation and old-app redirect preserving website download');

// Actual update dialog, native foreground callback and click target in a fresh
// local browser. Play navigation is intercepted; no account/store action occurs.
await build({ stdin: { contents: `import React from 'react'; import {createRoot} from 'react-dom/client';
import {UpdateBanner} from '@/ui/UpdateBanner'; import {Stage} from '@/ui/Stage';
import '@/index.css'; createRoot(document.getElementById('root')).render(<Stage><UpdateBanner /></Stage>);`,
  resolveDir: process.cwd(), loader: 'tsx' }, outfile: join(out, 'bundle.js'), bundle: true,
  platform: 'browser', format: 'esm', plugins: [nativeMocks], external: ['/assets/*'],
  define: { 'import.meta.env': JSON.stringify({ BASE_URL: '/', VITE_CHAIN: 'off' }) }, logLevel: 'silent' });
const publicRoot = resolve('public');
const server = createServer((req, res) => {
  const path = new URL(req.url, 'http://localhost').pathname;
  if (path === '/') { res.setHeader('Content-Type', 'text/html'); res.end('<html><head><link rel="stylesheet" href="/bundle.css"></head><body><div id="root"></div><script type="module" src="/bundle.js"></script></body></html>'); return; }
  const root = path.startsWith('/assets/') ? publicRoot : out;
  const file = resolve(root, '.' + path);
  if (!file.startsWith(root + sep)) { res.writeHead(403).end(); return; }
  try {
    res.setHeader('Content-Type', ({ '.js': 'application/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.woff2': 'font/woff2' })[extname(file)] ?? 'application/octet-stream');
    res.end(readFileSync(file));
  } catch { res.writeHead(404).end(); }
});
await new Promise((resolve) => server.listen(4206, '127.0.0.1', resolve));
let browser;
try {
  browser = await chromium.launch({ headless: true, channel: 'chromium' });
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  let payload = { ...release, versionCode: 51 };
  await page.route('https://www.ratpool.example/download/version.json', (route) => route.fulfill({ json: payload }));
  await page.route('https://play.google.com/**', (route) => route.fulfill({ contentType: 'text/html', body: '<p>Intercepted Play listing</p>' }));
  await page.goto('http://127.0.0.1:4206/');
  await page.waitForFunction(() => typeof window.__nativeResume === 'function');
  assert.equal(await page.getByRole('dialog').count(), 0);
  payload = release;
  await page.evaluate(() => window.__nativeResume({ isActive: true }));
  await page.getByRole('button', { name: 'Update on Google Play', exact: true }).waitFor();
  await page.screenshot({ path: join(out, 'play-update-desktop.png') });
  await page.setViewportSize({ width: 844, height: 390 });
  await page.screenshot({ path: join(out, 'play-update-mobile.png') });
  const box = await page.getByRole('dialog').boundingBox();
  assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= 844 && box.y + box.height <= 390);
  await page.getByRole('button', { name: 'Later', exact: true }).click();
  assert.equal(await page.getByRole('dialog').count(), 0);
  payload = { ...release, versionCode: 54, minVersionCode: 52 };
  await page.evaluate(() => window.__nativeResume({ isActive: true }));
  await page.getByRole('dialog').waitFor();
  assert.equal(await page.getByRole('button', { name: 'Later', exact: true }).count(), 0);
  payload = release;
  await page.evaluate(() => window.__nativeResume({ isActive: true }));
  assert.equal(await page.getByRole('button', { name: 'Later', exact: true }).count(), 0);
  await Promise.all([page.waitForURL(PLAY_STORE_URL), page.getByRole('button', { name: 'Update on Google Play', exact: true }).click()]);
  assert.equal(page.url(), PLAY_STORE_URL);
  assert.deepEqual(errors, []);
  console.log('PASS: actual desktop/mobile update card, native foreground recheck, optional Later, required-update preservation and Google Play button destination');
} finally {
  await browser?.close();
  await new Promise((resolve) => server.close(resolve));
}
