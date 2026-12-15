import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import { chromium } from 'playwright';

// Isolated local demo browser; no user profile, accounts or hosted writes.
const port = 4202;
const url = `http://127.0.0.1:${port}`;
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
  env: { ...process.env, VITE_CHAIN: 'off', VITE_BASE: '/' }, stdio: ['ignore', 'pipe', 'pipe'],
});
server.stderr.on('data', (data) => process.stderr.write(data));
let browser;
try {
  for (let attempt = 0; ; attempt++) {
    if (server.exitCode !== null) throw new Error('Owned test server exited');
    try { if ((await fetch(url)).ok) break; } catch { /* starting */ }
    if (attempt > 120) throw new Error('Test server did not start');
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  await mkdir('.probes/leaderboards', { recursive: true });
  browser = await chromium.launch({ headless: true, channel: 'chromium' });
  const context = await browser.newContext({ viewport: { width: 1366, height: 768 }, reducedMotion: 'reduce', hasTouch:true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem('ratpool.settings', JSON.stringify({ quality: 'low', musicOn: false, soundOn: false }));
  });
  await page.goto(`${url}/?screen=leaderboard`, { waitUntil: 'domcontentloaded', timeout: 120000 });
  const tabs = page.getByRole('tab');
  await tabs.first().waitFor({ timeout: 90000 });
  assert.deepEqual(await tabs.allTextContents(), ['Matches', 'Free Play', 'Referrals']);
  await page.getByRole('tab', { name: 'Free Play', exact: true }).click();
  await page.getByText('No completed Free Play matches yet.', { exact: true }).waitFor();
  assert.equal(await page.getByRole('tabpanel').getByText('YOU', { exact: true }).count(), 0);
  assert.equal(await page.getByRole('tab', { name: 'Free Play', exact: true }).getAttribute('aria-selected'), 'true');
  await page.screenshot({ path: '.probes/leaderboards/free-empty-desktop.png' });
  await page.evaluate(async () => {
    const { beginFreePlay, finishFreePlay } = await import('/src/state/freePlay.ts');
    const { profileScope } = await import('/src/state/profileScope.ts');
    const session = await beginFreePlay(profileScope());
    finishFreePlay(session, 2, 600000, true);
    finishFreePlay(session, 2, 600000, true); // repeated finish stays one award
  });
  await page.getByRole('tabpanel').getByText('YOU', { exact: true }).waitFor();
  assert.equal(await page.getByRole('tabpanel').getByText('YOU', { exact: true }).count(), 1);
  assert.equal(await page.getByRole('tabpanel').getByText('45', { exact: true }).count(), 1);
  await page.screenshot({ path: '.probes/leaderboards/free-player-desktop.png' });
  await page.setViewportSize({ width: 844, height: 390 });
  await page.screenshot({ path: '.probes/leaderboards/free-player-mobile.png' });
  for (const tab of ['Matches', 'Free Play', 'Referrals']) {
    const box = await page.getByRole('tab', { name: tab, exact: true }).boundingBox();
    assert.ok(box && box.x >= 0 && box.y >= 0 && box.x + box.width <= 844 && box.y + box.height <= 390);
  }
  await page.getByRole('tab', { name: 'Matches', exact: true }).click();
  await page.getByText('50 USDC: 4× skulls', { exact: true }).waitFor();
  await page.getByRole('tab', { name: 'Referrals', exact: true }).click();
  await page.getByText('The board could not be reached.', { exact: true }).waitFor();
  const invite = page.getByRole('button', { name: 'Invite friends', exact: true });
  await invite.click();
  const dialog = page.getByRole('dialog', { name: 'Invite Friends', exact: true });
  await dialog.getByText('Sign in to get your invite link.').waitFor();
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.equal(await invite.evaluate((button) => document.activeElement === button), true);
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.goto(`${url}/?screen=lobby`, { waitUntil: 'domcontentloaded' });
  for (const [factor, award] of [[1, 100], [2, 200], [3, 300], [4, 400]]) {
    await page.getByText(`${factor}× skulls · 1st up to +${award}`, { exact: true }).waitFor();
  }
  await page.screenshot({ path: '.probes/leaderboards/pool-rewards-desktop.png' });
  await page.setViewportSize({width:844,height:390});
  await page.locator('.stake-pool-card').first().click();
  await page.locator('.pool-preview').waitFor();
  await page.evaluate(async () => {
    const {getLobbies}=await import('/src/state/matchmaker.ts');
    const room=getLobbies().find(r=>r.tierId==='t1'&&r.state==='filling');
    room.players=2;
    room.secondsLeft=55;
    Math.random = () => 0;
  });
  await page.getByText('Estimated · 2 USDC · 3 min · 1 prize',{exact:true}).waitFor();
  assert.equal(await page.locator('.pool-preview__prizes').innerText(),'#1 1.80');
  await page.screenshot({path:'.probes/leaderboards/duel-mobile.png'});
  await page.evaluate(async () => {
    const {getLobbies}=await import('/src/state/matchmaker.ts');
    getLobbies().find(r=>r.tierId==='t1'&&r.state==='filling').players=39;
  });
  await page.getByText('Estimated · 39 USDC · 10 min · 7 prizes',{exact:true}).waitFor();
  const leave=page.getByRole('button',{name:'Leave Lobby'}).first();
  const rect=await leave.boundingBox();
  assert.ok(rect && rect.y>=0 && rect.y+rect.height<=391);
  await page.screenshot({path:'.probes/leaderboards/multi-mobile.png'});
  await page.setViewportSize({width:1366,height:768});
  await page.goto(`${url}/?screen=terms`, { waitUntil: 'domcontentloaded' });
  const accept = page.getByRole('button', { name: 'Agree & Enter RatPool' });
  const checks = page.getByRole('checkbox');
  await page.getByText('Test USDC stakes. 2–40 players. Up to 7 share 90% of the pot. If everyone ends with zero points and zero kills, all entries are refunded.', { exact: true }).waitFor();
  assert.equal(await checks.count(), 3);
  assert.equal(await accept.isEnabled(), false);
  await checks.nth(0).click();
  await checks.nth(1).click();
  assert.equal(await accept.isEnabled(), false, 'transaction consent is required');
  await checks.nth(2).click();
  assert.equal(await accept.isEnabled(), true);
  assert.deepEqual(errors, []);
  console.log('PASS: three tabs in order, empty/free human-only board, duplicate finish, separate totals, mobile tabs, referral unavailable state and all pool reward labels');
} finally {
  await browser?.close();
  server.kill();
}
