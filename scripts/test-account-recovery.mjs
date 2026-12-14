import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { createServer } from 'vite';
import { chromium } from 'playwright';

// Disposable browser, synthetic wallet and intercepted APIs. No hosted writes.
Object.assign(process.env, {
  VITE_CHAIN: 'on', VITE_BASE: '/', VITE_PRIVY_APP_ID: '', VITE_ROOMS_URL: '',
  VITE_ESCROW_PROGRAM_ID: '11111111111111111111111111111111',
  VITE_USDC_MINT: '11111111111111111111111111111111',
  VITE_SUPABASE_URL: 'http://127.0.0.1:4209/database', VITE_SUPABASE_ANON_KEY: 'fixture',
  VITE_SERVER_URL: 'http://127.0.0.1:4209', VITE_SOLANA_RPC: 'http://127.0.0.1:4209/rpc',
});
const server = await createServer({
  cacheDir: '.probes/account-recovery/vite-cache',
  server: { port: 4209, strictPort: true, host: '127.0.0.1', hmr: false, watch: null },
  optimizeDeps: { exclude: ['@solana/wallet-adapter-react'] },
  plugins: [{
    name: 'isolated-recovery-fixtures', enforce: 'pre',
    resolveId(source) {
      if (source === '@solana/wallet-adapter-react') return '\0test-wallet';
      if (source.endsWith('/wallet/SolanaProviders')) return '\0test-providers';
    },
    load(id) {
      if (id === '\0test-providers') return 'export function SolanaProviders({children}) { return children; }';
      if (id === '\0test-wallet') return `
        import { useSyncExternalStore } from 'react';
        import { PublicKey } from '@solana/web3.js';
        const key = new PublicKey('11111111111111111111111111111111');
        window.__wallet = { connected: true, publicKey: key, signMessage: undefined,
          disconnect: async () => {}, select: () => {}, connect: async () => {} };
        const subscribe = (cb) => { window.addEventListener('test:wallet', cb); return () => window.removeEventListener('test:wallet', cb); };
        export const useWallet = () => useSyncExternalStore(subscribe, () => window.__wallet);
        export const useConnection = () => ({ connection: null });
        export const useAnchorWallet = () => null;
      `;
    },
    transform(code, id) {
      if (id.replaceAll('\\', '/').endsWith('/src/state/store.tsx')) {
        return code.replace('return <Ctx.Provider value={value}>', 'window.__game = value; return <Ctx.Provider value={value}>');
      }
    },
  }],
});
let browser;
let page;
try {
  await server.listen();
  browser = await chromium.launch({ headless: true, channel: 'chromium' });
  page = await browser.newPage({ viewport: { width: 844, height: 390 }, reducedMotion: 'reduce' });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error') console.error('[browser]', message.text()); });
  let accountReads = 0;
  let saves = [];
  let starts = [];
  let failReads = false;
  let failSaves = false;
  let startFailures = 1;
  let creditOffline = true;
  let confirmedSkulls = 12;
  let matchState = "refunded";
  let paidRows = [];
  const fixture = {
    v: 1, prefsAt: 123456, settings: { musicOn: false, soundOn: false, quality: 'low',
      defaultZoom: 2.2, hud: { move: { dx: 67, dy: -35, scale: 1.2, opacity: 0.8, visible: true },
        timer: { dx: 12, dy: 6, scale: 1, opacity: 1, visible: true } } },
    termsAt: Date.now(), termsVersion: 3, guideSeen: true, tutorialOffer: 100,
    loadout: { owned: ['pistol'], equipped: {}, weapons: ['pistol'] },
    skulls: 999, tierPlays: {}, stats: { kills: 3, matchesPlayed: 1, winRate: 0, totalEarnings: 0 },
    history: [{ id: 'm_fixture', entry: 1, won: false, delta: -1 }],
  };
  await page.route('**/database/rest/v1/**', async (route) => {
    const url = route.request().url();
    await route.fulfill({ json: url.includes('/matches?') ? [{ state: matchState }]
      : url.includes('/results?') ? paidRows
      : url.includes('/leaderboard?') ? [{ skulls: confirmedSkulls }] : [] });
  });
  await page.route('**/api/profile', async (route) => {
    const body = route.request().postDataJSON();
    if (body.freePlay === 'start') {
      starts.push(body.session);
      await route.fulfill(startFailures-- > 0 ? { status: 503, json: { error: 'Temporary ranking outage.' } }
        : { json: { ok: true, session: body.session } });
    } else if (body.freePlay === 'finish') {
      await route.fulfill(creditOffline ? { status: 503, json: { error: 'credit outage' } }
        : { json: { ok: true, session: body.session, awarded: 50, total: 95 } });
    } else if (body.message.startsWith('RatPool account read\n')) {
      accountReads++;
      await new Promise((resolve) => setTimeout(resolve, 400));
      await route.fulfill(failReads ? { status: 503, json: { error: 'read outage' } } : { json: { state: fixture } });
    } else if (body.message.startsWith('RatPool account\n')) {
      if (!failSaves) saves.push(JSON.parse(body.message.split('\nstate: ')[1]));
      await route.fulfill(failSaves ? { status: 503, json: { error: 'save outage' } } : { json: { ok: true } });
    } else await route.fulfill({ json: { ok: true } });
  });
  await page.route('**/rpc', (route) => route.fulfill({ json: { jsonrpc: '2.0', id: 1, result: [] } }));
  // If a fixture forgets to mock a request, fail instead of contacting a service.
  await page.route(/^https:\/\//, (route) => route.abort());
  await page.goto('http://127.0.0.1:4209/?screen=settings', { waitUntil: 'domcontentloaded', timeout: 120000 });
  console.log('Checking delayed signer and account restoration…');
  await page.getByText('Could not restore your account yet.', { exact: false }).waitFor({ timeout: 90000 });
  assert.equal(await page.getByText('HUD layout', { exact: true }).count(), 0);
  assert.equal(saves.length, 0, 'defaults cannot save before restoration');
  await page.evaluate(() => {
    window.__wallet = { ...window.__wallet, signMessage: async () => new Uint8Array(64) };
    window.dispatchEvent(new Event('test:wallet'));
  });
  await page.getByRole('button', { name: 'Retry now', exact: true }).click();
  await page.waitForFunction(() => window.__game.accountSynced);
  const restored = await page.evaluate(async () => {
    const { getSettings } = await import('/src/state/settings.ts');
    return { settings: getSettings(), history: window.__game.history };
  });
  assert.equal(restored.settings.hud.move.dx, 67, 'first login restores the custom analog position');
  assert.equal(restored.settings.hud.swap.dx, 12, 'cloud HUD uses the same legacy migration as local settings');
  assert.equal(restored.settings.defaultZoom, 2.2);
  assert.equal(restored.history.length, 1);
  assert.ok(accountReads >= 1);
  await page.waitForFunction(() => window.__game.skulls === 12);

  // A failed read during save may never overwrite another device's settings.
  failReads = true;
  saves = [];
  await page.evaluate(async () => {
    const { updateSettings } = await import('/src/state/settings.ts');
    updateSettings({ sensitivity: 1.6 });
  });
  await page.waitForTimeout(2200);
  assert.equal(saves.length, 0);
  failReads = false;
  failSaves = true;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(2200);
  assert.equal(saves.length, 0);
  failSaves = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForFunction(() => window.__game.accountSynced);
  for (let n = 0; saves.length === 0 && n < 60; n++) await page.waitForTimeout(100);
  assert.equal(saves.at(-1)?.settings.sensitivity, 1.6, 'failed saves retry without a new preference change');

  assert.equal(saves.at(-1).skulls,12,"older device cannot overwrite the leaderboard");
  // Ranking outage: same UUID, no practice alternative, then a live arena.
  await page.evaluate(() => { window.__game.setMatchMode('free'); window.__game.go('arena'); });
  await page.getByText('Temporary ranking outage.', { exact: false }).waitFor({ timeout: 90000 });
  assert.equal(await page.getByRole('button', { name: /practice/i }).count(), 0);
  assert.equal(await page.locator('[data-arena-game]').count(), 0);
  await page.getByRole('button', { name: 'Retry now', exact: true }).click();
  await page.locator('[data-arena-game]').waitFor({ timeout: 90000 });
  assert.equal(starts.length, 2);
  assert.equal(starts[0], starts[1]);

  // Real results component, both modes, with a confirmed Free Play receipt.
  await page.evaluate(async () => {
    const { writeSealed } = await import('/src/state/integrity.ts');
    writeSealed('ratpool.freeSkulls.devnet', { total: 45, credited: { fixture: 45 }, pending: [] });
    window.dispatchEvent(new Event('ratpool:free-skulls'));
    const self = { rank: 2, name: 'Fixture', isSelf: true, score: 100, kills: 3, payout: 0 };
    const players = Array.from({ length: 40 }, (_, i) => ({ ...self, rank: i + 1, isSelf: i === 1, name: i === 1 ? 'Fixture' : 'Bot ' + i }));
    window.__game.setLastResult({ self, players, pool: 0, fee: 0,
      tier: { id: 't0', entry: 0, label: 'FREE', room: 'The Yards' },
      freePlay: { sessionId: 'fixture', rewardVersion: 2, eligible: true } });
    window.__game.go('results');
  });
  await page.getByText('+45 Free Play skulls · 45 total', { exact: true }).waitFor();
  await mkdir('.probes/account-recovery', { recursive: true });
  for (const mode of ['free', 'pool']) {
    if (mode === 'pool') {
      await page.evaluate(() => {
        const r = window.__game.lastResult;
        window.__game.setMatchMode('pool');
        window.__game.setLastResult({ ...r, freePlay: undefined, skullsAwarded: 90, pool: 40, fee: 4,
          tier: { ...r.tier, entry: 1 }, players: r.players.map(p => ({ ...p, payout: p.rank <= 7 ? 1 : 0 })) });
      });
      await page.getByText('REWARDS SENT', { exact: true }).waitFor();
    }
    await page.evaluate(() => new Promise(requestAnimationFrame));
    assert.equal(await page.locator('.results-board').evaluate(el => !!el.closest('.field-surface')), false,
      'the results table keeps its original styling; only the bottom actions change');
    const buttons = page.getByRole('button').filter({ hasText: /^(PLAY AGAIN|LOBBY|MAIN MENU)$/ });
    assert.equal(await buttons.count(), 3);
    for (const button of await buttons.all()) {
      const rect = await button.boundingBox();
      assert.ok(rect && rect.y >= 0 && rect.y + rect.height <= 391, 'result actions stay inside the mobile viewport');
      assert.equal(await button.evaluate(el => getComputedStyle(el).borderImageSource), 'none', 'no legacy metallic button art');
    }
    await page.screenshot({ path: `.probes/account-recovery/${mode}-results-mobile.png` });
  }
  await page.evaluate(() => {
    const r = window.__game.lastResult;
    const players = r.players.slice(0,2).map(p => ({ ...p, score:0, kills:0, payout:0 }));
    window.__game.setLastResult({ ...r, players, self:players[1], pool:2, fee:0, skullsAwarded:0, matchId:'123', draw:'pending' });
  });
  await page.getByText('REFUND IN PROGRESS').waitFor();
  await page.getByText('ENTRY REFUNDED').waitFor();
  assert.equal(await page.getByText('REWARDS SENT').count(),0);
  assert.equal(await page.getByText(/Rank 1st|Rank 2nd|skulls, .* lifetime/).count(),0);
  await page.screenshot({ path: '.probes/account-recovery/draw-mobile.png' });
  const pendingResult = id => page.evaluate(id => {
    const prev = window.__game.lastResult;
    window.__game.setLastResult({ ...prev, matchId:id, draw:undefined, refunded:false,
      unsettled:true, skullsAwarded:0, self:{...prev.self,score:1} });
  },id);
  matchState = "cancelled";
  await pendingResult("124");
  await page.getByText("Skulls pending confirmation").waitFor();
  await page.waitForTimeout(6100);
  assert.equal(await page.getByText("ENTRY REFUNDED").count(),0);
  matchState = "refunded";
  await page.getByText("ENTRY REFUNDED").waitFor({timeout:35000});
  assert.equal(await page.evaluate(()=>window.__game.skulls),12);
  matchState = "settled";
  await pendingResult("125");
  confirmedSkulls = 16;
  paidRows = [{wallet:"11111111111111111111111111111111",rank:1,payout:1.8,skulls:4}];
  await page.getByText("REWARDS SENT").waitFor();
  for (const total of [16,16,12]) {
    confirmedSkulls = total;
    await page.evaluate(()=>window.dispatchEvent(new Event("online")));
    await page.waitForFunction(n=>window.__game.skulls===n,total);
  }
  console.log("PASS: pending cancellation, later refund, late payout and authoritative skull corrections");
  await page.evaluate(async () => {
    const { writeSealed } = await import('/src/state/integrity.ts');
    writeSealed('ratpool.freeSkulls.devnet', { total: 45, credited: { fixture: 45 },
      pending: [{ id: 'offline-credit', rank: 1, elapsedMs: 600000, at: Date.now(), rewardVersion: 2 }] });
    window.__game.go('hub');
    window.dispatchEvent(new Event('ratpool:free-skulls'));
  });
  await page.waitForTimeout(500);
  creditOffline = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForFunction(async () => {
    const { loadFreeScores } = await import('/src/state/freePlay.ts');
    return loadFreeScores().credited['offline-credit'] === 50;
  });
  assert.deepEqual(errors, []);
  console.log('PASS: fresh-login HUD/history restoration, signer readiness, safe read-before-save, save retries, ranked Free Play retries with one clock, separate credits, and matte mobile results in both modes.');
} catch (error) {
  console.error(await page?.evaluate(() => ({ text: document.body.innerText, game: window.__game && { screen: window.__game.screen, synced: window.__game.accountSynced, error: window.__game.accountSyncError } })).catch(() => 'No browser state'));
  throw error;
} finally {
  await browser?.close();
  await server.close();
}
