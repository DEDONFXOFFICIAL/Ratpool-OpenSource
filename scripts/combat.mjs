/**
 * Measure whether the fight actually happens.
 *
 * The owner reported that rats do not die. The results board agreed — every
 * fighter finished on zero kills and zero score — but that run played for only
 * a few seconds, which proves nothing. Before changing the bots on a hunch this
 * plays a real match length and counts what happens, and, more usefully,
 * reports how many pairs of rats are ever close enough to shoot each other.
 * If nobody is ever in range, the bug is the map and the wandering, not the
 * damage code.
 *
 * Runs against `vite dev`, because the scene handle it samples is dev-only.
 *
 * Run: npm run combat  [--seconds=120]
 */

import { chromium } from "playwright";
import { spawn, execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 4185;
const URL = `http://localhost:${PORT}/`;
const arg = (k, d) => {
  const a = process.argv.find((x) => x.startsWith(`--${k}=`));
  return a ? a.slice(k.length + 3) : d;
};
const SECONDS = Number(arg("seconds", "120"));

function freePort(port) {
  try {
    const out = execSync(`netstat -ano | findstr :${port}`, { encoding: "utf8", stdio: "pipe" });
    const pids = new Set(
      out.split("\n").filter((l) => l.includes("LISTENING")).map((l) => l.trim().split(/\s+/).pop()).filter((p) => p && p !== "0"),
    );
    for (const pid of pids) execSync(`taskkill /F /PID ${pid}`, { stdio: "ignore" });
  } catch { /* nothing listening */ }
}

function killTree(child) {
  try {
    if (process.platform === "win32") execSync(`taskkill /F /T /PID ${child.pid}`, { stdio: "ignore" });
    else child.kill("SIGKILL");
  } catch { /* already gone */ }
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
        setTimeout(() => resolve(p), 600);
      }
    });
    p.stderr.on("data", (d) => process.stderr.write(String(d)));
  });
}

async function tap(page, text, optional = false) {
  const rx = new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  for (const c of [page.getByRole("button", { name: rx }), page.locator("button", { hasText: rx }), page.getByText(rx)]) {
    try {
      const el = c.first();
      await el.waitFor({ state: "visible", timeout: 2500 });
      await el.click({ timeout: 2500 });
      console.log(`    tapped: ${text}`);
      return true;
    } catch { /* next strategy */ }
  }
  if (!optional) throw new Error(`could not tap "${text}"`);
  console.log(`    (no "${text}")`);
  return false;
}

/** Everything the probe wants to know, read straight off the live scene. */
const SAMPLE = () => {
  const s = window.__arena;
  // The scene is torn down when the match ends, and a half-destroyed group
  // throws rather than reporting empty — so check before touching anything.
  if (!s || !s.fighters || !s.sys || !s.sys.isActive || !s.sys.isActive()) return null;
  const fs = s.fighters;
  const alive = fs.filter((f) => !f.dead);
  let kills = 0, deaths = 0, hpSum = 0;
  for (const f of fs) { kills += f.kills; deaths += f.deaths; hpSum += f.hp; }
  // How many ordered pairs are inside the range a bot will fire at (720px)?
  // This is the number that says whether an engagement is even possible.
  let inRange = 0, nearestSum = 0;
  for (const a of alive) {
    let nearest = Infinity;
    for (const b of alive) {
      if (a === b) continue;
      const d = Math.hypot(a.sprite.x - b.sprite.x, a.sprite.y - b.sprite.y);
      if (d < 720) inRange++;
      if (d < nearest) nearest = d;
    }
    nearestSum += Number.isFinite(nearest) ? nearest : 0;
  }
  // Is anyone actually shooting? Total rounds left in every clip falls as
  // shots are fired, and live projectile counts say whether they reach the
  // world at all. Without these, "nobody is dying" cannot be told apart from
  // "nobody is firing".
  let mags = 0;
  for (const f of fs) mags += f.mags.reduce((a, b) => a + b, 0);
  // Where the local player actually sits in frame, as a fraction of the view.
  // 0.5/0.5 is dead centre. This is the only honest answer to "is the camera
  // holding them in the middle" — the screenshot always catches one moment.
  const p = fs[0];
  const cam = s.cameras.main;
  const v = cam.worldView;
  const self = {
    fx: Math.round(((p.sprite.x - v.x) / v.width) * 100) / 100,
    fy: Math.round(((p.sprite.y - v.y) / v.height) * 100) / 100,
    y: Math.round(p.sprite.y),
    grounded: !!p.grounded,
    zoom: Math.round(cam.zoom * 100) / 100,
    figDy: Math.round(p.fig.container.y - p.sprite.y),
    rot: Math.round((p.fig.container.rotation * 180) / Math.PI),
  };
  return {
    self,
    mags,
    bullets: s.bullets && s.bullets.getLength ? s.bullets.getLength() : -1,
    rockets: s.rockets && s.rockets.getLength ? s.rockets.getLength() : -1,
    n: fs.length,
    alive: alive.length,
    kills,
    deaths,
    avgHp: Math.round(hpSum / fs.length),
    feed: (s.feedId ?? 0),
    pairsInRange: inRange / 2,
    avgNearest: Math.round(nearestSum / Math.max(1, alive.length)),
    world: { w: s.arena?.world?.w, h: s.arena?.world?.h },
  };
};

async function main() {
  freePort(PORT);
  const server = await startDev();
  let browser;
  const done = (code) => { try { browser?.close(); } catch {} killTree(server); process.exit(code); };
  try {
    browser = await chromium.launch({ channel: "chrome" });
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.on("pageerror", (e) => console.log("  page error:", String(e).slice(0, 200)));
    page.on("console", (m) => { if (m.type() === "error") console.log("  console error:", m.text().slice(0, 200)); });

    await page.goto(URL, { waitUntil: "load" });
    // The landing screen opens on tap, but only once its loader finishes.
    // Clicking on a fixed delay races the loader and leaves the run sitting
    // on "TAP TO ENTER THE SEWER" while every later tap quietly misses.
    const vp = page.viewportSize();
    // Wait for the landing screen to go, not for a fixed delay, and only tap
    // once its loader actually says it is ready. Bailing out on "the text does
    // not say TAP TO ENTER" is wrong: while it is still loading it says
    // ENTERING THE SEWER, so that test exits before the first tap and every
    // later step then misses in silence.
    for (let i = 0; i < 40; i++) {
      if (!(await page.locator(".landing").count())) break;
      const txt = await page.evaluate(() => document.body.innerText);
      if (/tap to enter/i.test(txt)) await page.mouse.click(vp.width / 2, vp.height / 2);
      await page.waitForTimeout(500);
    }
    await page.waitForTimeout(600);
    await tap(page, "Connect Solana", true);
    await page.waitForTimeout(1200);
    await tap(page, "Sewer Arena", true);
    await page.waitForTimeout(900);
    await tap(page, "Start Game", true);
    await page.waitForTimeout(800);

    const nameBox = page.locator('input[placeholder="ENTER NAME"]');
    if (await nameBox.count()) {
      await nameBox.fill("ProbeRat");
      await tap(page, "Lock In Character", true);
      await page.waitForTimeout(500);
      await tap(page, "Lock It In", true);
      await page.waitForTimeout(1500);
    }
    // Hub -> lobby -> pool. The lobby fills on its own schedule and can hold
    // for its full window, so the wait has to outlast the worst case.
    await tap(page, "Start Game", true);
    await page.waitForTimeout(1200);
    await tap(page, "$0.10", true);
    console.log("  queuing for the $0.10 pool (up to 120s)...");

    try {
      await page.locator("[data-hud-control='aim']").first().waitFor({ state: 'visible', timeout: 130000 });
    } catch (e) {
      await page.screenshot({ path: path.join(ROOT, '.smoke', 'combat-stuck.png') });
      console.log('  stuck — screenshot at .smoke/combat-stuck.png');
      console.log("  visible text:", (await page.evaluate(() => document.body.innerText)).slice(0, 400).split(String.fromCharCode(10)).join(" | "));
      throw e;
    }
    await page.waitForTimeout(2500);

    // Count the collision callback and the damage call themselves. Clips are
    // draining and bullets are in flight, so the question is no longer whether
    // anyone shoots — it is which link between muzzle and health breaks.
    await page.evaluate(() => {
      const s = window.__arena;
      const proto = Object.getPrototypeOf(s);
      window.__c = { bulletHit: 0, rocketHit: 0, damage: 0, kill: 0 };
      const map = { onBulletHit: "bulletHit", onRocketHit: "rocketHit", damage: "damage", kill: "kill" };
      for (const name of Object.keys(map)) {
        const orig = proto[name];
        if (typeof orig !== "function") { window.__c[map[name]] = -1; continue; }
        proto[name] = function (...a) { window.__c[map[name]]++; return orig.apply(this, a); };
      }
    });


    console.log(`\nin the arena — sampling for ${SECONDS}s\n`);
    console.log("   t     alive  kills  deaths  avgHp  pairs<720  avgNearest    mags  ammo-in-flight");

    const rows = [];
    for (let t = 0; t <= SECONDS; t += 10) {
      const s = await page.evaluate(SAMPLE);
      if (!s) { console.log(`  scene gone at ${t}s (match ended) — stopping here`); break; }
      rows.push(s);
      if (t === 0) await page.screenshot({ path: path.join(ROOT, ".smoke", "combat-frame.png") });
      console.log(
        `  ${String(t).padStart(4)}s ` +
        `${String(s.alive).padStart(6)} ${String(s.kills).padStart(6)} ${String(s.deaths).padStart(7)} ` +
        `${String(s.avgHp).padStart(6)} ${String(s.pairsInRange).padStart(10)} ${String(s.avgNearest).padStart(11)} ${String(s.mags).padStart(7)} ${String(s.bullets).padStart(6)}  ` + `fx=${s.self.fx} fy=${s.self.fy} y=${s.self.y} gnd=${s.self.grounded ? 1 : 0} zoom=${s.self.zoom} figDy=${s.self.figDy} rot=${s.self.rot}`,
      );
      if (t < SECONDS) await page.waitForTimeout(10000);
    }

  const counters = await page.evaluate(() => window.__c);
  console.log(`
collision callbacks: ${JSON.stringify(counters)}`);
    const last = rows[rows.length - 1];
    console.log(`\nworld ${last.world.w}x${last.world.h}, ${last.n} fighters`);
    console.log(`after ${SECONDS}s: ${last.kills} kills, ${last.deaths} deaths`);
    const everInRange = Math.max(...rows.map((r) => r.pairsInRange));
    console.log(`most pairs ever within firing range at one instant: ${everInRange}`);
    console.log(`typical distance to your nearest rival: ${Math.round(rows.reduce((a, r) => a + r.avgNearest, 0) / rows.length)}px`);
    if (last.kills === 0) console.log("\nVERDICT: nothing died. The core loop does not resolve.");
    done(0);
  } catch (e) {
    console.error("\nprobe failed:", e.message);
    done(1);
  }
}

main();
