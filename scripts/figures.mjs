/**
 * Screenshot the figure inspector.
 *
 * Pairs with tools/figures.html, which draws the arena's own rat rig — same
 * canvases, same offsets, same z-order — several times life size, across every
 * build, weapon, aim angle and gear set.
 *
 * This exists because in the fight a fighter is about fifty pixels tall, and at
 * that size art faults are invisible: the rat that read as a teddy bear, the
 * white sock on its muzzle, the arm buried under the gun and the feet that
 * looked like swollen knobs were all found this way and none of them were
 * findable by playing.
 *
 * It runs its own dev server, because the inspector imports TypeScript source
 * directly — the point is to see the rig exactly as authored, with no build
 * step in between to blame.
 *
 * Run: npm run figures       (writes .smoke/figures.png)
 */

import { chromium } from "playwright";
import { spawn, execSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const OUT = path.join(ROOT, ".smoke", "figures.png");
const PORT = 4184;

/** Clear a port left held by an interrupted run, so this is safe to re-run. */
function freePort(port) {
  try {
    const out = execSync(`netstat -ano | findstr :${port}`, { encoding: "utf8", stdio: "pipe" });
    const pids = new Set(
      out
        .split("\n")
        .filter((l) => l.includes("LISTENING"))
        .map((l) => l.trim().split(/\s+/).pop())
        .filter((pid) => pid && pid !== "0"),
    );
    for (const pid of pids) execSync(`taskkill /F /PID ${pid}`, { stdio: "ignore" });
  } catch {
    /* nothing listening — the normal case */
  }
}

/**
 * Kill a spawned server and everything it started.
 *
 * On Windows the server is launched through a shell, so `.kill()` reaps the
 * shell and leaves vite running — the port stays held and this script never
 * exits because the orphan's pipes are still open. Killing the whole tree is
 * the only thing that actually ends it.
 */
function killTree(child) {
  try {
    if (process.platform === "win32") execSync(`taskkill /F /T /PID ${child.pid}`, { stdio: "ignore" });
    else child.kill("SIGKILL");
  } catch {
    /* already gone */
  }
}

function startDev() {
  const p = spawn(
    process.platform === "win32" ? "npx.cmd" : "npx",
    ["vite", "dev", "--port", String(PORT), "--strictPort"],
    { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32" },
  );
  return new Promise((resolve, reject) => {
    const bail = setTimeout(() => reject(new Error("dev server did not start")), 30000);
    p.stdout.on("data", (d) => {
      if (String(d).includes(String(PORT))) {
        clearTimeout(bail);
        setTimeout(() => resolve(p), 500);
      }
    });
    p.stderr.on("data", (d) => process.stderr.write(String(d)));
  });
}

mkdirSync(path.dirname(OUT), { recursive: true });
freePort(PORT);
const server = await startDev();

let browser;
for (const channel of ["chrome", "msedge", undefined]) {
  try {
    browser = await chromium.launch(channel ? { channel } : {});
    break;
  } catch {
    /* try the next browser */
  }
}
if (!browser) {
  killTree(server);
  throw new Error("no browser available — install Chrome or Edge");
}

const errors = [];
const page = await browser.newPage({ viewport: { width: 1000, height: 1400 } });
page.on("pageerror", (e) => errors.push(String(e)));
// The generic "failed to load resource" console line carries no URL, so it
// cannot be told apart from the favicon 404 every dev server emits. The
// response listener below catches real failures, with the URL attached.
page.on("console", (m) => {
  if (m.type() !== "error") return;
  if (m.text().includes("Failed to load resource")) return;
  errors.push(m.text());
});
page.on("requestfailed", (r) => errors.push(`request failed: ${r.url()}`));
page.on("response", (r) => {
  if (r.status() >= 400 && !r.url().includes("favicon")) errors.push(`${r.status()} ${r.url()}`);
});

try {
  // Not "networkidle": the dev server holds an HMR websocket open, so the page
  // is never idle and the wait simply never returns. Waiting for the rig's own
  // canvases is both faster and a real assertion that it rendered.
  await page.goto(`http://localhost:${PORT}/tools/figures.html`, { waitUntil: "load" });
  await page.locator("canvas").first().waitFor({ state: "visible", timeout: 30000 });
  await page.waitForFunction(() => document.querySelectorAll("canvas").length > 20, null, {
    timeout: 30000,
  });
  await page.waitForTimeout(800);
  await page.screenshot({ path: OUT, fullPage: true });
} finally {
  await browser.close();
  killTree(server);
}

if (errors.length) {
  console.log("errors:");
  for (const e of [...new Set(errors)]) console.log(`  ! ${e}`);
  process.exit(1);
}
console.log(`wrote ${OUT}`);
// Explicit, because a stray handle from the dev server would otherwise keep
// the process alive long after the work is done.
process.exit(0);
