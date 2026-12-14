import { chromium } from 'playwright';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
process.chdir(fileURLToPath(new URL('../../', import.meta.url)));
const baseUrl = process.argv[2] || 'http://127.0.0.1:4199';
mkdirSync('.menus/site-review', { recursive: true });
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const reports = [];
for (const [name, width, height] of [
  ['desktop', 1440, 900],
  ['phone', 390, 844],
]) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.addInitScript(() => {
    window.longTasks = [];
    window.paints = [];
    new PerformanceObserver((list) =>
      window.longTasks.push(...list.getEntries().map((e) => e.duration)),
    ).observe({ type: 'longtask', buffered: true });
    new PerformanceObserver((list) =>
      window.paints.push(
        ...list.getEntries().map((e) => ({ name: e.entryType, start: e.startTime })),
      ),
    ).observe({ type: 'largest-contentful-paint', buffered: true });
  });
  await page.goto(baseUrl);
  await page.waitForTimeout(2500);
  const fps = async () =>
    page.evaluate(async () => {
      const intervals = [];
      let previous = performance.now();
      const start = previous;
      await new Promise((resolve) => {
        const step = (now) => {
          intervals.push(now - previous);
          previous = now;
          if (now - start < 4000) requestAnimationFrame(step);
          else resolve();
        };
        requestAnimationFrame(step);
      });
      intervals.sort((a, b) => a - b);
      return {
        fps: Math.round(1000 / (intervals.reduce((a, b) => a + b, 0) / intervals.length)),
        p95: Math.round(intervals[Math.floor(intervals.length * 0.95)]),
      };
    });
  const animated = await fps();
  await page.locator('#motion').click();
  await page.evaluate(() => scrollTo(0, 0));
  await page.waitForTimeout(600);
  const paused = await fps();
  const load = await page.evaluate(() => ({
    longTasks: window.longTasks,
    lcp: window.paints,
    resources: performance
      .getEntriesByType('resource')
      .map((r) => ({ name: r.name, bytes: r.encodedBodySize })),
    nav: performance
      .getEntriesByType('navigation')
      .map((n) => ({ dom: n.domContentLoadedEventEnd, load: n.loadEventEnd })),
  }));
  await page.screenshot({ path: `.menus/site-review/${name}-hero.png` });
  reports.push({ name, animated, paused, load });
  await page.close();
}
await browser.close();
writeFileSync('.menus/site-review/performance.json', JSON.stringify(reports, null, 2));
console.log(JSON.stringify(reports, null, 2));
