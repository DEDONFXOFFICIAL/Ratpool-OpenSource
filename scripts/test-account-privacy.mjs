import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { mkdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve, extname, sep } from 'node:path';
import { chromium } from 'playwright';

// Local, isolated browser only. Never sends email or alters real accounts.
// Vite preview does not implement vercel.json rewrites. Serve the built site
// with the actual explicit rewrite rules and no SPA fallback hiding a 404.
const routes = JSON.parse(await readFile('site/vercel.json', 'utf8')).rewrites;
const siteRoot = resolve('site/dist');
const website = createServer(async (req, res) => {
  let path = new URL(req.url, 'http://localhost').pathname;
  path = routes.find((r) => r.source === path)?.destination ?? path;
  if (path.endsWith('/')) path += 'index.html';
  const file = resolve(siteRoot, `.${decodeURIComponent(path)}`);
  if (!file.startsWith(siteRoot + sep)) { res.writeHead(403).end(); return; }
  try {
    const body = await readFile(file);
    res.setHeader('Content-Type', ({ '.html': 'text/html', '.png': 'image/png', '.woff2': 'font/woff2', '.css': 'text/css', '.js': 'application/javascript' })[extname(file)] ?? 'application/octet-stream');
    res.end(body);
  } catch { res.writeHead(404).end(); }
});
await new Promise((resolve) => website.listen(4203, '127.0.0.1', resolve));
const servers = [
  spawn(process.execPath, ['node_modules/vite/bin/vite.js', '--host', '127.0.0.1', '--port', '4204', '--strictPort'], {
    env: { ...process.env, VITE_CHAIN: 'off', VITE_BASE: '/' }, stdio: 'pipe',
  }),
];
let browser;
try {
  for (const [i, server] of servers.entries()) {
    server.stderr.on('data', (data) => process.stderr.write(data));
    for (let attempt = 0; ; attempt++) {
      if (server.exitCode !== null) throw new Error('Owned preview server exited');
      try { if ((await fetch(`http://127.0.0.1:${4204 + i}`)).ok) break; } catch { /* starting */ }
      if (attempt > 120) throw new Error('Preview did not start');
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
  for (const path of ['vercel.json', 'site/vercel.json']) {
    const config = JSON.parse(await readFile(path, 'utf8'));
    assert.ok(config.headers.some((rule) => rule.source === '/delete-account(.*)' && rule.headers.some((h) => h.key === 'Cache-Control' && h.value.includes('no-transform'))), 'Keep privacy request emails readable through Cloudflare without JavaScript');
    for (const source of ['/delete-account', '/delete-account/']) {
      assert.ok(config.rewrites.some((r) => r.source === source && r.destination === '/delete-account/index.html'));
    }
  }
  await mkdir('.probes/privacy', { recursive: true });
  browser = await chromium.launch({ headless: true, channel: 'chromium' });
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  for (const [width, height] of [[1440, 1000], [390, 844], [320, 740], [844, 390]]) {
    await page.setViewportSize({ width, height });
    for (const suffix of ['', '/']) {
      const response = await page.goto(`http://127.0.0.1:4203/delete-account${suffix}`);
      assert.equal(response.status(), 200);
      assert.equal((await page.locator('h1').innerText()).toLowerCase(), 'account deletion\n& data requests');
      assert.doesNotMatch(await page.locator('body').textContent(), /B A Technologies|xyz\.ratpool\.app|published on Google Play/);
      assert.equal(await page.locator('link[rel="canonical"]').getAttribute('href'), 'https://www.ratpool.example/delete-account');
      assert.equal(await page.locator('form').count(), 0);
      for (const [name, subject] of [['Email deletion request', 'Delete my RatPool account'], ['Email data-copy request', 'Request my RatPool data']]) {
        const href = new URL(await page.getByRole('link', { name, exact: true }).getAttribute('href'));
        assert.equal(href.protocol, 'mailto:');
        assert.equal(href.pathname, 'support@ratpool.example');
        assert.equal(href.searchParams.get('subject'), subject);
        assert.match(href.searchParams.get('body'), /Wallet public address/);
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
    }
    await page.evaluate(() => document.fonts.ready);
    assert.ok(await page.locator('.brand img').evaluate((img) => img.complete && img.naturalWidth > 0));
    await page.screenshot({ path: `.probes/privacy/page-${width}.png`, fullPage: true });
    await page.getByRole('link', { name: 'Request my data', exact: true }).click();
    assert.equal(new URL(page.url()).hash, '#request-data');
  }
  await page.goto('http://127.0.0.1:4203/');
  await page.getByRole('link', { name: 'Account & data deletion', exact: true }).click();
  await page.locator('#delete-title').waitFor();
  await page.goto('http://127.0.0.1:4203/privacy/');
  await page.getByRole('link', { name: 'Request account deletion or a copy of your data', exact: true }).click();
  await page.locator('#delete-title').waitFor();
  await page.addInitScript(() => {
    localStorage.setItem('ratpool.settings', JSON.stringify({ quality: 'low', musicOn: false, soundOn: false }));
    window.__privacyLinks = [];
    window.open = (...args) => { window.__privacyLinks.push(args); return null; };
  });
  for (const [width, height] of [[1366, 768], [844, 390]]) {
    await page.setViewportSize({ width, height });
    await page.goto('http://127.0.0.1:4204/?screen=settings', { waitUntil: 'domcontentloaded', timeout: 120000 });
    await page.getByRole('button', { name: 'Delete account', exact: true }).waitFor({ timeout: 120000 });
    for (const [name, url] of [
      ['Delete account', 'https://www.ratpool.example/delete-account'],
      ['Request my data', 'https://www.ratpool.example/delete-account#request-data'],
      ['Privacy policy', 'https://www.ratpool.example/privacy/'],
    ]) {
      await page.getByRole('button', { name, exact: true }).click();
      assert.deepEqual(await page.evaluate(() => window.__privacyLinks.at(-1)), [url, '_blank', 'noopener,noreferrer']);
    }
    await page.screenshot({ path: `.probes/privacy/settings-${width}.png` });
  }
  assert.deepEqual(errors, []);
  console.log('PASS: public page, slash variants, routing, responsive layout, request emails, anchors, site links and desktop/mobile Settings controls');
} finally {
  await browser?.close();
  for (const server of servers) server.kill();
  website.closeAllConnections();
  website.close();
}
