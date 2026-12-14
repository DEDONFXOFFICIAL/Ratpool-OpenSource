/**
 * Screenshot every menu screen, and nothing else.
 *
 * The full smoke run plays two five-minute matches, which is the right thing
 * before a commit and far too slow to design against — a one-pixel change to a
 * plate corner should not cost eight minutes to look at. This walks the menus
 * only: landing, wallet, arena select, creator, hub, store, settings, lobby.
 *
 * It also shoots close crops of the plate corners, because that is where the
 * house style either holds together or falls apart, and at 1x on a 1280-wide
 * screenshot a three-pixel outline is not something anyone can judge.
 *
 * Run: npm run menus       (writes .menus/)
 */
import { chromium } from "playwright";
import { spawn, execSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const OUT = path.join(ROOT, ".menus");
const PORT = 4189;
const URL = `http://127.0.0.1:${PORT}/`;

let shotN = 0;
const problems = [];

async function waitFor(url, ms = 90000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) {
    try {
      if ((await fetch(url)).ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`dev server never came up on ${url}`);
}

async function shot(page, label) {
  const name = `${String(++shotN).padStart(2, "0")}-${label}.png`;
  await page.screenshot({ path: path.join(OUT, name) });
  console.log(`    shot: ${name}`);
}

/** Click by visible text, buttons first — same rule the smoke run uses. */
async function tap(page, text, { optional = false, timeout = 6000 } = {}) {
  const rx = new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  const candidates = [
    page.getByRole("button", { name: rx }),
    page.locator("button", { hasText: rx }),
    page.getByText(rx),
  ];
  for (const c of candidates) {
    const el = c.first();
    try {
      await el.waitFor({ state: "visible", timeout: timeout / candidates.length });
      await el.click({ timeout: 2500 });
      console.log(`    tapped: ${text}`);
      return true;
    } catch {
      /* next strategy */
    }
  }
  if (!optional) problems.push(`could not tap "${text}"`);
  return false;
}

/**
 * Magnified crop of one element's top-left corner and the whole element.
 * The corner is where a cut, an outline and a drop shadow have to agree.
 */
async function corner(page, selector, label, z = 6) {
  const el = page.locator(selector).first();
  if (!(await el.count())) {
    problems.push(`no element for corner shot "${label}" (${selector})`);
    return;
  }
  const box = await el.boundingBox();
  if (!box) return;
  const w = Math.min(60, Math.round(box.width));
  const h = Math.min(40, Math.round(box.height));
  const clip = { x: box.x - 6, y: box.y - 6, width: w + 12, height: h + 12 };
  const raw = await page.screenshot({ clip });
  const b64 = raw.toString("base64");
  const shown = await page.evaluate(
    async ({ b64, z, w, h }) => {
      const img = new Image();
      await new Promise((res, rej) => {
        img.onload = res;
        img.onerror = rej;
        img.src = "data:image/png;base64," + b64;
      });
      const c = document.createElement("canvas");
      c.width = img.width * z;
      c.height = img.height * z;
      const g = c.getContext("2d");
      g.imageSmoothingEnabled = false;
      g.drawImage(img, 0, 0, c.width, c.height);
      return c.toDataURL("image/png");
    },
    { b64, z, w, h },
  );
  const buf = Buffer.from(shown.split(",")[1], "base64");
  const { writeFileSync } = await import("node:fs");
  const name = `${String(++shotN).padStart(2, "0")}-corner-${label}.png`;
  writeFileSync(path.join(OUT, name), buf);
  console.log(`    corner: ${name}`);
}

rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

const dev = spawn(
  process.platform === "win32" ? "npx.cmd" : "npx",
  ["vite", "--port", String(PORT), "--strictPort"],
  { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32" },
);
dev.stdout.on("data", () => {});
dev.stderr.on("data", (d) => process.stderr.write(d));
const stop = () => {
  try {
    dev.kill();
    if (process.platform === "win32") execSync(`taskkill /pid ${dev.pid} /T /F`, { stdio: "ignore" });
  } catch {
    /* already gone */
  }
};
process.on("exit", stop);

let browser;
try {
  await waitFor(URL);
  browser = await chromium.launch({ channel: "chrome" }).catch(() => chromium.launch());
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(`console error: ${m.text().slice(0, 200)}`);
  });
  page.on("pageerror", (e) => problems.push(`page error: ${String(e).slice(0, 200)}`));

  await page.goto(URL, { waitUntil: "load" });

  // The landing screen only opens once its loader finishes, and under the dev
  // server that takes longer than under a built preview. Waiting a fixed 3.5s
  // meant the click landed on a bar at 90% and was ignored, and every later
  // screenshot was the landing page again. Wait for the invitation, then click
  // until it is actually gone.
  const invite = page.getByText(/tap to enter/i);
  await invite.first().waitFor({ state: "visible", timeout: 45000 }).catch(() => {});
  await shot(page, "landing");
  for (let i = 0; i < 12; i++) {
    if (!(await invite.count())) break;
    await page.mouse.click(640, 360);
    await page.waitForTimeout(600);
  }
  if (await invite.count()) problems.push("landing screen never opened");
  await page.waitForTimeout(600);

  await tap(page, "Connect Solana", { optional: true });
  await page.waitForTimeout(1000);
  await shot(page, "wallet");

  await tap(page, "Sewer Arena", { optional: true });
  await page.waitForTimeout(800);
  await shot(page, "arena-select");

  await tap(page, "Start Game", { optional: true });
  await page.waitForTimeout(800);

  const nameBox = page.locator('input[placeholder="ENTER NAME"]');
  if (await nameBox.count()) {
    await nameBox.fill("SmokeRat");
    for (const trait of ["hairstyle", "moustache", "glasses", "footwear"]) {
      const next = page.locator(`[data-trait="${trait}"] button`).last();
      if (await next.count()) {
        await next.click();
        await page.waitForTimeout(100);
      }
    }
    await page.waitForTimeout(300);
    await shot(page, "creator");
    await corner(page, ".btn--primary, button.btn", "creator-button");
    await tap(page, "Lock In Character", { optional: true });
    await page.waitForTimeout(400);
    await tap(page, "Lock It In", { optional: true });
    await page.waitForTimeout(1200);
  }

  await shot(page, "hub");
  await corner(page, ".btn--primary", "hub-start");
  await corner(page, ".panel--header", "hub-wordmark");

  await tap(page, "Profile", { optional: true });
  await page.waitForTimeout(900);
  await shot(page, "profile");
  await corner(page, ".panel", "profile-panel");
  await tap(page, "Hub", { optional: true });
  await page.waitForTimeout(700);

  await tap(page, "Store", { optional: true });
  await page.waitForTimeout(900);
  await shot(page, "store");
  await corner(page, ".gold-frame", "store-equipped");
  await tap(page, "Hub", { optional: true });
  await page.waitForTimeout(700);

  await tap(page, "Settings", { optional: true });
  await page.waitForTimeout(900);
  await shot(page, "settings");
  await tap(page, "Hub", { optional: true });
  await page.waitForTimeout(700);

  await tap(page, "Start Game", { optional: true });
  await page.waitForTimeout(1100);
  await shot(page, "lobby");
  await corner(page, ".btn--gold, .btn", "lobby-tier");

  console.log("\n=========================");
  if (problems.length) {
    console.log(`${problems.length} problem(s):`);
    for (const p of problems) console.log("  - " + p);
  } else {
    console.log("menus walked clean — no console errors");
  }
  console.log(`screenshots in ${OUT}`);
  process.exitCode = problems.length ? 1 : 0;
} finally {
  if (browser) await browser.close();
  stop();
}
