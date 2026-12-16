import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// Uses the workspace's existing Playwright installation, not a site dependency.
process.chdir(fileURLToPath(new URL('../../', import.meta.url)));
const baseUrl = process.argv[2] || 'http://127.0.0.1:4199';
const browser = await chromium.launch({ channel: process.env.RATPOOL_TEST_BROWSER || 'chrome', headless: true });
mkdirSync('.menus/site-review', { recursive: true });
const reports = [];
for (const [name, width, height, motion] of [
  ['desktop', 1440, 1000, 'no-preference'],
  ['phone', 390, 844, 'no-preference'],
  ['small', 320, 740, 'reduce'],
  ['landscape', 844, 390, 'no-preference'],
]) {
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion: motion,
    isMobile: name !== 'desktop',
    hasTouch: name !== 'desktop',
    // A phone says it is one: the site's handheld check reads this.
    ...(name !== 'desktop'
      ? { userAgent: 'Mozilla/5.0 (Linux; Android 14; SM-S928B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Mobile Safari/537.36' }
      : {}),
  });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(baseUrl);
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(700);
  await page.screenshot({ path: `.menus/site-review/${name}.png`, fullPage: true });
  await page.screenshot({ path: `.menus/site-review/${name}-viewport.png` });
  // Public game links use /play.
  // The in-app-browser escape (#dl-chrome) reopens this same site in Chrome.
  // Social links and the explicit Google Play download are deliberate external destinations.
  const external = await page.locator('a[href^="http"]:not(#dl-chrome):not(#dl-play):not([data-social])').count();
  if (external) throw new Error('Unexpected external destination');
  const gameLinks = await page
    .locator('a[href="/play"], a[href="/demo"]')
    .evaluateAll((items) => items.map((item) => item.getAttribute('href')));
  if (!gameLinks.includes('/play') || gameLinks.includes('/demo')) throw new Error('Invalid game link');
  const touch = name !== 'desktop';
  if (!touch && await page.locator('.get-app:visible').count()) throw new Error('Desktop download button');
  for (const label of touch ? ['Download app'] : ['Play'])
    if (!(await page.locator('.nav-actions').getByText(label, { exact: true }).isVisible()))
      throw new Error(`Top bar is missing ${label}`);
  if (touch && (await page.locator('.nav-actions').getByText('Play', { exact: true }).isVisible()))
    throw new Error('Play shows in a phone top bar');
  if ((await page.locator('a[data-social][href="https://x.com/Ratpoolxyz"]').count()) < 2)
    throw new Error('The X link is missing');
  if ((await page.locator('.pool').count()) !== 4) throw new Error('Expected four pools');
  const entries = await page.locator('input[name="calc-tier"]').evaluateAll((items) => items.map((item) => Number(item.value)));
  if (JSON.stringify(entries) !== '[1,10,20,50]') throw new Error('Pool entries do not match the current release');
  // The clock and the prize count change at different roster sizes.
  // Exercise every slider and tier combination once, plus boundary cases on touch screens.
  await page.evaluate((all) => {
    const slider = document.querySelector('#calc-range');
    const value = (id) => Number(document.getElementById(id).textContent.replace(/[,x]| min/g, ''));
    if (slider.min !== '2' || slider.max !== '40' || slider.step !== '1') throw Error('Wrong lobby range');
    const sizes = all ? Array.from({ length: 39 }, (_, i) => i + 2) : [2, 5, 14, 19, 24, 25, 40];
    for (const radio of document.querySelectorAll('input[name="calc-tier"]')) {
      radio.click();
      const entry = Number(radio.value);
      for (const n of sizes) {
        slider.value = String(n);
        slider.dispatchEvent(new Event('input', { bubbles: true }));
        const shares = n < 4 ? [90] : n < 7 ? [52,38] : n < 10 ? [40,28,22] :
          n < 14 ? [32,24,19,15] : n < 19 ? [27,21,17,14,11] :
          n < 25 ? [23,19,16,13,11,8] : [20,18,16,12,10,8,6];
        const minutes = n < 4 ? 3 : n < 7 ? 4 : n < 10 ? 5 : n < 15 ? 6 :
          n < 20 ? 7 : n < 25 ? 8 : 10;
        const pot = entry * n;
        const expected = {
          n, pot, time: minutes, places: shares.length, fee: pot / 10, prizes: pot * 0.9,
          net: pot * shares[0] / 100 - entry, mult: n * shares[0] / 100,
          skulls: Math.floor(({ 1: 100, 10: 200, 20: 300, 50: 400 })[entry] * Math.min(n - 1, 24) / 24),
        };
        for (const [key, amount] of Object.entries(expected)) {
          const actual = value('calc-' + key);
          if (!Number.isFinite(actual) || Math.abs(actual - amount) > 0.001)
            throw Error('Incorrect ' + key + ' for ' + n + ' players at ' + entry);
        }
        for (let i = 0; i < 7; i++) {
          const id = 'calc-' + (i + 1);
          const visible = document.getElementById(id).closest('li').offsetHeight > 0;
          if (visible !== (i < shares.length) || Math.abs(value(id) - pot * (shares[i] ?? 0) / 100) > 0.001)
            throw Error('Incorrect ' + id + ' for ' + n + ' players at ' + entry);
        }
      }
    }
    document.querySelector('input[name="calc-tier"][value="1"]').click();
  }, name === 'desktop');
  if (await page.locator('.coin-lane, [data-weapon]').count())
    throw new Error('Removed hero coins or weapon picker came back');
  for (let i = 0; i < 5; i++) {
    await page.locator(`.dot[data-slide="${i}"]`).click();
    if ((await page.locator(`.dot[data-slide="${i}"]`).getAttribute('aria-current')) !== 'true')
      throw new Error('Scene selection failed');
  }
  if (!/test USDC/i.test(await page.locator('.how').innerText()))
    throw new Error('Devnet labeling missing');
  await page.locator('#faq').scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  if (!(await page.locator('.hero').evaluate((item) => item.classList.contains('is-paused'))))
    throw new Error('Offscreen hero still animates');
  if (touch) {
    await page.locator('.get-app').first().click();
    if (!(await page.locator('dialog').isVisible())) throw new Error('Dialog failed');
    if (!(await page.locator('#dl-play').isVisible()) || (await page.locator('#dl-play').getAttribute('href')) !== 'https://play.google.com/store/apps/details?id=xyz.ratpool.app')
      throw new Error('Google Play download choice is missing or incorrect');
    const badge = await page.locator('#dl-play img').evaluate((img) => ({ loaded: img.complete && img.naturalWidth > 0, width: img.clientWidth, height: img.clientHeight, naturalWidth: img.naturalWidth, naturalHeight: img.naturalHeight }));
    if (!badge.loaded || badge.height < 28 || Math.abs(badge.width / badge.height - badge.naturalWidth / badge.naturalHeight) > 0.05)
      throw new Error('Google Play badge is missing, too small or distorted');
    // Exercise the optional APK layout even without a local release file.
    await page.locator('#dl-apk').evaluate(el => { el.hidden = false; });
    if (!(await page.locator('#dl-apk').isVisible()) || !(await page.locator('#dl-apk').getAttribute('href')).startsWith('/download/RatPool.apk?v='))
      throw new Error('Website APK download choice is missing');
    const alignment = await page.evaluate(() => {
      const image = document.querySelector('#dl-play img').getBoundingClientRect();
      const website = document.querySelector('#dl-apk').getBoundingClientRect();
      const visible = { x: image.x + image.width * 41 / 646, y: image.y + image.height * 41 / 250,
        right: image.x + image.width * 605 / 646, width: image.width * 564 / 646,
        bottom: image.y + image.height * 209 / 250, height: image.height * 168 / 250 };
      const button = document.querySelector('#dl-apk');
      const sideBySide = window.matchMedia('(min-width:640px) and (max-height:540px)').matches;
      return { x: sideBySide ? Math.abs(website.y - visible.y) : Math.abs(website.x - visible.x),
        width: Math.abs(website.width - visible.width),
        height: Math.abs(website.height - visible.height), gap: sideBySide ? website.left - visible.right : website.top - visible.bottom,
        clearSpace: visible.height / 4, clip: getComputedStyle(button).clipPath,
        overflow: button.scrollWidth > button.clientWidth,
        actionsInView: !sideBySide || (website.top >= 0 && website.bottom <= innerHeight &&
          visible.y >= 0 && visible.bottom <= innerHeight) };
    });
    if (alignment.x > 1.5 || alignment.width > 1.5 || alignment.height > 1.5 ||
        alignment.gap < alignment.clearSpace - 1.5 || alignment.clip !== 'none' || alignment.overflow || !alignment.actionsInView)
      throw new Error(`Download badges do not align: ${JSON.stringify(alignment)}`);
    await page.locator('dialog').screenshot({ path: `.menus/site-review/${name}-downloads.png` });
    if (name === 'landscape') {
      await page.locator('#dl-apk').evaluate((el) => { el.hidden = true; });
      const centered = await page.locator('#dl-play').evaluate((el) => {
        const box = el.getBoundingClientRect();
        const parent = el.closest('dialog').getBoundingClientRect();
        return Math.abs(box.x + box.width / 2 - parent.x - parent.width / 2) < 1.5;
      });
      if (!centered) throw new Error('Single Play option is not centered when website downloads are hidden');
      await page.locator('#dl-apk').evaluate((el) => { el.hidden = false; });
    }
    await page.keyboard.press('Escape');
    if (await page.locator('dialog').isVisible()) throw new Error('Dialog escape failed');
    if (
      !(await page
        .locator('.get-app')
        .first()
        .evaluate((item) => item === document.activeElement))
    )
      throw new Error('Dialog did not restore focus');
  }
  await page.evaluate(() => scrollTo(0, 0));
  await page.waitForTimeout(1200);
  const perf = await page.evaluate(async () => {
    const timings = [];
    let last = performance.now();
    await new Promise((resolve) => {
      const start = last;
      const sample = (now) => {
        timings.push(now - last);
        last = now;
        if (now - start < 2500) requestAnimationFrame(sample);
        else resolve();
      };
      requestAnimationFrame(sample);
    });
    return {
      fps: Math.round(1000 / (timings.reduce((a, b) => a + b, 0) / timings.length)),
      overflow: document.documentElement.scrollWidth > innerWidth,
      paused: document.querySelector('#motion').getAttribute('aria-pressed'),
      resources: performance
        .getEntriesByType('resource')
        .map((r) => ({ name: r.name, bytes: r.transferSize })),
    };
  });
  if (perf.overflow) throw new Error(`${name} overflows horizontally`);
  if (motion === 'reduce' && perf.paused !== 'true') throw new Error('Reduced motion failed');
  const activeArt = page.locator('.slide.is-active img');
  if (motion === 'reduce') {
    if ((await activeArt.evaluate((item) => getComputedStyle(item).animationName)) !== 'none')
      throw new Error('Reduced-motion hero animates');
  } else {
    await page.locator('#motion').click();
    if ((await activeArt.evaluate((item) => getComputedStyle(item).animationPlayState)) !== 'paused')
      throw new Error('Pause control failed');
    await page.locator('#motion').click();
  }
  if (errors.length) throw new Error(errors.join('\n'));
  reports.push({ name, errors, ...perf });
  await context.close();
}
await browser.close();
writeFileSync('.menus/site-review/report.json', JSON.stringify(reports, null, 2));
console.log(
  JSON.stringify(
    reports.map(({ resources, ...rest }) => rest),
    null,
    2,
  ),
);
