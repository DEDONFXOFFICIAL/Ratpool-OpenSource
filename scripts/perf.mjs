/**
 * Find out what the frame time is actually spent on.
 *
 * With the world at its true size the suite went red: 18 fps desktop against a
 * floor of 22. There are three plausible causes and I have already been wrong
 * twice this week by picking one on instinct, so this picks none of them. It
 * boots a real match and then switches parts of the scene off one at a time,
 * reading the frame rate back after each. Whatever restores the most frames is
 * the thing that costs them.
 *
 * Ablation is visibility only — nothing is destroyed, so the run stays a real
 * match and each ablation is undone before the next, with the baseline re-read
 * at the end to prove the numbers were not just drifting with the fight.
 *
 * Runs against `vite dev`, because the scene handle it drives is dev-only.
 *
 * Run: npm run perf
 */

import { chromium } from "playwright";
import { spawn, execSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = 4186;
const URL = `http://localhost:${PORT}/`;

function freePort(port) {
  try {
    const out = execSync(`netstat -ano | findstr :${port}`, { encoding: "utf8", stdio: "pipe" });
    const pids = new Set(
      out
        .split("\n")
        .filter((l) => l.includes("LISTENING"))
        .map((l) => l.trim().split(/\s+/).pop())
        .filter((p) => p && p !== "0"),
    );
    for (const pid of pids) execSync(`taskkill /F /PID ${pid}`, { stdio: "ignore" });
  } catch {
    /* nothing listening */
  }
}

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
        setTimeout(() => resolve(p), 600);
      }
    });
    p.stderr.on("data", (d) => process.stderr.write(String(d)));
  });
}

async function tap(page, text, optional = false) {
  const rx = new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
  for (const c of [
    page.getByRole("button", { name: rx }),
    page.locator("button", { hasText: rx }),
    page.getByText(rx),
  ]) {
    try {
      const el = c.first();
      await el.waitFor({ state: "visible", timeout: 2500 });
      await el.click({ timeout: 2500 });
      return true;
    } catch {
      /* next strategy */
    }
  }
  if (!optional) throw new Error(`could not tap "${text}"`);
  return false;
}

/** Walk to a live match. Same route the smoke test takes. */
async function enterMatch(page) {
  await page.goto(URL, { waitUntil: "load" });
  const vp = page.viewportSize();
  // Tap only once the loader says it is ready, and wait for the screen to go
  // rather than for a fixed delay — otherwise every later step misses silently.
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
    await nameBox.fill("PerfRat");
    await tap(page, "Lock In Character", true);
    await page.waitForTimeout(500);
    await tap(page, "Lock It In", true);
    await page.waitForTimeout(1500);
  }
  await tap(page, "Start Game", true);
  await page.waitForTimeout(1200);
  await tap(page, "$0.10", true);
  console.log("  queuing for the $0.10 pool (up to 130s)...");
  await page.locator("[data-hud-control='aim']").first().waitFor({ state: "visible", timeout: 130000 });
  await page.waitForTimeout(3000);
}

/** Install the ablation switches on the page, once, against the live scene. */
const INSTALL = () => {
  const s = window.__arena;
  // Scroll factor is what separates painted-once scenery from the world: the
  // parallax plates and the flat wash behind them do not track one-to-one.
  const isBackdrop = (o) => o.scrollFactorX !== undefined && o.scrollFactorX !== 1;
  const bodies = new Set();
  for (const f of s.fighters) {
    if (f.fig && f.fig.container) bodies.add(f.fig.container);
    if (f.sprite) bodies.add(f.sprite);
  }
  window.__ab = {
    // The rat art: a container of ten or so images per fighter.
    rats(on) {
      for (const f of s.fighters) if (!f.isPlayer && f.fig && f.fig.container) f.fig.container.setVisible(on);
    },
    // Names and the new overhead health bars.
    tags(on) {
      for (const f of s.fighters) {
        if (f.isPlayer) continue;
        if (f.label) f.label.setVisible(on);
        if (f.hpBg) f.hpBg.setVisible(on);
        if (f.hpFill) f.hpFill.setVisible(on);
      }
    },
    // Three full-world parallax plates plus the wash behind them.
    backdrop(on) {
      for (const o of s.children.list) if (isBackdrop(o) && o.setVisible) o.setVisible(on);
    },
    // Everything the level is built from: platforms, pipes, grime, decor.
    scenery(on) {
      for (const o of s.children.list) {
        if (isBackdrop(o) || bodies.has(o) || !o.setVisible) continue;
        if (o.type === "Text") continue;
        o.setVisible(on);
      }
    },
    // Fill rate: change nothing but how many pixels get written. Frame time
    // that scales with area is the GPU; frame time that ignores it is not.
    // Done through the camera's viewport, not the scale manager — the game
    // runs at a fixed stage size with no parent to measure against, so
    // setGameSize has nothing to resize to and throws.
    pixels(on) {
      const cam = s.cameras.main;
      if (on) cam.setSize(s.game.canvas.width, s.game.canvas.height);
      else cam.setSize(Math.round(s.game.canvas.width / 2), Math.round(s.game.canvas.height / 2));
    },
    // The HUD is React over the canvas. The browser's layout and paint of that
    // overlay lands in none of Phaser's timers, so it is invisible to every
    // measurement here while still costing the frame.
    hud(on) {
      if (!window.__dom) {
        window.__dom = [];
        for (const el of document.querySelectorAll("body > * > *")) {
          if (el.tagName === "CANVAS" || el.querySelector("canvas")) continue;
          window.__dom.push([el, el.style.display]);
        }
      }
      for (const [el, d] of window.__dom) el.style.display = on ? d : "none";
    },
  };
  // Everything at once. If the frame rate does not recover with the rats, the
  // scenery, the backdrop, the HUD and three quarters of the pixels all gone,
  // then the game is not what is costing the frame and no amount of tuning the
  // game will buy one back.
  window.__ab.all = (on) => {
    for (const k of ["rats", "tags", "backdrop", "scenery", "pixels", "hud"]) window.__ab[k](on);
  };
  window.__fps = () => Math.round(s.game.loop.actualFps * 10) / 10;
  // A census by kind. If the frame rate sags as the match runs, the cause is
  // something being made and never unmade, and the only way to name it is to
  // watch which kind of thing keeps growing.
  window.__census = () => {
    const by = {};
    for (const o of s.children.list) {
      const k = o.type + (o.texture && o.texture.key ? ":" + o.texture.key : "");
      by[k] = (by[k] || 0) + 1;
    }
    return {
      fps: window.__fps(),
      objects: s.children.list.length,
      textures: Object.keys(s.textures.list).length,
      tweens: s.tweens.getTweens().length,
      bodies: s.physics.world.bodies.size + s.physics.world.staticBodies.size,
      by,
    };
  };
  const counts = { total: s.children.list.length, backdrop: 0, text: 0, fighters: s.fighters.length };
  for (const o of s.children.list) {
    if (isBackdrop(o)) counts.backdrop++;
    if (o.type === "Text") counts.text++;
  }
  counts.textures = Object.keys(s.textures.list).length;
  return counts;
};

/**
 * Is the match still running? Every number here is taken from a live scene,
 * and a probe that outlives the match reports the frame rate of the results
 * board while claiming to describe the arena.
 */
async function alive(page) {
  return page.evaluate(() => {
    const s = window.__arena;
    return !!(s && s.sys && s.sys.isActive && s.sys.isActive() && s.cameras && s.cameras.main);
  });
}

/** Let the smoothed frame rate settle, then average it. */
async function fps(page, settleMs = 1400, samples = 4) {
  await page.waitForTimeout(settleMs);
  let sum = 0;
  for (let i = 0; i < samples; i++) {
    sum += await page.evaluate(() => window.__fps());
    await page.waitForTimeout(400);
  }
  return Math.round((sum / samples) * 10) / 10;
}

async function main() {
  freePort(PORT);
  const server = await startDev();
  let browser;
  const done = (code) => {
    try {
      browser?.close();
    } catch {
      /* already closed */
    }
    killTree(server);
    process.exit(code);
  };
  try {
    browser = await chromium.launch({ channel: "chrome" });
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.on("pageerror", (e) => console.log("  page error:", String(e).slice(0, 200)));

    await enterMatch(page);
    const counts = await page.evaluate(INSTALL);
    console.log(
      `\nscene: ${counts.fighters} fighters, ${counts.total} display objects ` +
        `(${counts.backdrop} backdrop, ${counts.text} text), ${counts.textures} textures\n`,
    );

    // The growth census that used to run here is gone: it watched for 60s and
    // found nothing accumulating — object, texture, tween and body counts were
    // all flat. It also outlived the match, which is what made every later
    // number drift. Measure quickly, while the fight is still a fight.
    const gpu = await page.evaluate(() => {
      const s = window.__arena;
      const gl = s.game.renderer.gl;
      return {
        // Phaser.AUTO falls back to the canvas renderer without a word when
        // WebGL is missing, and a canvas-renderer frame rate says nothing
        // about how the game runs on a real device.
        mode: s.game.renderer.type === 2 ? "WebGL" : "CANVAS 2D",
        gpu: gl ? gl.getParameter(gl.RENDERER) : "none",
        vendor: gl ? gl.getParameter(gl.VENDOR) : "none",
        dpr: window.devicePixelRatio,
        buffer: [s.game.canvas.width, s.game.canvas.height],
      };
    });
    console.log(`  renderer: ${gpu.mode} — ${gpu.gpu} (${gpu.vendor})`);
    console.log(`  drawing buffer ${gpu.buffer[0]}x${gpu.buffer[1]}, dpr ${gpu.dpr}\n`);

    // A match opens fast and settles: 38 fps in the first seconds, ~22 by the
    // fifteenth, as fifty rats spread out and start shooting. Measuring during
    // that slide compares each ablation against a different game.
    console.log("  letting the match settle (20s)...");
    await page.waitForTimeout(20000);

    // The baseline is re-read between every ablation and each result is scored
    // against the mean of the baselines either side of it. A single baseline
    // taken once at the top silently turns drift into a finding.
    let base = await fps(page);
    console.log(`  baseline                         ${String(base).padStart(5)} fps`);

    const results = [];
    for (const name of ["all", "pixels", "hud", "scenery", "backdrop", "rats", "tags"]) {
      if (!(await alive(page))) {
        console.log(`  match ended before "${name}" — stopping here`);
        break;
      }
      await page.evaluate((n) => window.__ab[n](false), name);
      const off = await fps(page);
      await page.evaluate((n) => window.__ab[n](true), name);
      const after = (await alive(page)) ? await fps(page) : base;
      const around = (base + after) / 2;
      const gain = Math.round((off - around) * 10) / 10;
      results.push({ name, off, gain });
      console.log(
        `  without ${name.padEnd(24)} ${String(off).padStart(5)} fps   ` +
          `${gain >= 0 ? "+" : ""}${gain}   (baseline either side: ${base} / ${after})`,
      );
      base = after;
    }

    results.sort((a, b) => b.gain - a.gain);
    if (results.length) {
      const top = results[0];
      console.log(
        top.gain >= 2
          ? `\nmost expensive: ${top.name} (worth ${top.gain} fps)`
          : `\nnothing here is worth more than ${top.gain} fps — the cost is not in any one of these.`,
      );
    }
    done(0);
  } catch (e) {
    console.error("\nperf probe failed:", e.message);
    done(1);
  }
}

main();
