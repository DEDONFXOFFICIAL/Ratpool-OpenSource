/**
 * Playable smoke test.
 *
 * Typechecking and building prove the code compiles. They prove nothing about
 * whether the game actually opens, whether a screen renders, whether a button
 * leads anywhere, or whether the console is quietly full of errors. This drives
 * a real browser through the whole flow — landing, wallet, arena select, hub,
 * character creator, lobby, pooling, match — screenshotting every step and
 * failing on any console error or unhandled exception.
 *
 * It also runs a second pass as a phone in portrait, which is the configuration
 * that has produced every layout bug so far, because the stage rotates 90° there
 * and desktop testing never exercises that path.
 *
 * Run: npm run smoke        (screenshots land in .smoke/)
 */

import { chromium, devices } from "playwright";
import { spawn, execSync } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const OUT = path.join(ROOT, ".smoke");
const PORT = 4183;
const URL = `http://localhost:${PORT}/`;

const problems = [];
let shotN = 0;

/**
 * Free the port before binding it.
 *
 * A run that is interrupted leaves its preview server holding the port, and
 * every later run then dies on "port already in use" — which reads like a broken
 * test rather than a stale process. Clearing it first makes the script safe to
 * re-run without thinking about it.
 */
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
    for (const pid of pids) {
      execSync(`taskkill /F /PID ${pid}`, { stdio: "ignore" });
      console.log(`freed port ${port} (killed stale pid ${pid})`);
    }
  } catch {
    /* nothing listening — the normal case */
  }
}

/**
 * Build before previewing.
 *
 * `vite preview` serves whatever is already in dist/. Without this the suite
 * happily tests the last build instead of the working tree — a run passed here
 * against a dist/ two hours stale, so it exercised none of the fixes it was
 * being used to verify. A green that does not describe your code is worse than
 * a red, because it looks like proof.
 *
 * --no-build skips it when you know dist/ is current and want the loop fast.
 *
 * Built with the chain off. This suite walks the demo — the build ratpool.example
 * serves — and a headless browser has no Phantom in it, so the on-chain door
 * would stop it at "no wallet found" before a single screen was tested. The
 * devnet build is tested by a person with a wallet, against devnet.
 */
function build() {
  if (process.argv.includes("--no-build")) {
    console.log("(skipping build — testing whatever is already in dist/)");
    return;
  }
  console.log("building (VITE_CHAIN=off)…");
  execSync(process.platform === "win32" ? "npm.cmd run build" : "npm run build", {
    cwd: ROOT,
    stdio: "inherit",
    // The heap the real builds use (build-all.mjs): the default ran out of memory.
    env: { ...process.env, VITE_CHAIN: "off", NODE_OPTIONS: "--max-old-space-size=4096" },
  });
}

function startPreview() {
  const p = spawn(
    process.platform === "win32" ? "npx.cmd" : "npx",
    ["vite", "preview", "--port", String(PORT), "--strictPort"],
    { cwd: ROOT, stdio: ["ignore", "pipe", "pipe"], shell: process.platform === "win32" },
  );
  return new Promise((resolve, reject) => {
    const done = setTimeout(() => reject(new Error("preview server did not start")), 30000);
    p.stdout.on("data", (d) => {
      if (String(d).includes(String(PORT))) {
        clearTimeout(done);
        setTimeout(() => resolve(p), 400);
      }
    });
    p.stderr.on("data", (d) => process.stderr.write(String(d)));
  });
}

async function shot(page, label) {
  const name = `${String(++shotN).padStart(2, "0")}-${label}.png`;
  await page.screenshot({ path: path.join(OUT, name) });
  console.log(`    shot: ${name}`);
}

/**
 * Click something by its visible text, preferring an actual button.
 *
 * Matching raw text alone is a trap: panel headers use the same words as the
 * buttons beneath them ("Connect Wallet" above "Connect Solana Wallet"), so a
 * plain text match happily clicks the title and the test then sits on an
 * unchanged screen wondering why nothing happened.
 */
async function tap(page, text, { optional = false, timeout = 6000 } = {}) {
  // Buttons first, text last. Escaped, because the stake tiers are literally
  // "$0.10" and "$1" — regex metacharacters that would otherwise match the
  // wrong card, or nothing at all.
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
      /* try the next strategy */
    }
  }
  if (!optional) problems.push(`could not tap "${text}"`);
  else console.log(`    (skipped: ${text})`);
  return false;
}

function watch(page, tag) {
  page.on("console", (m) => {
    if (m.type() === "error") problems.push(`[${tag}] console error: ${m.text().slice(0, 200)}`);
  });
  page.on("pageerror", (e) => problems.push(`[${tag}] page error: ${String(e).slice(0, 200)}`));
}

async function runFlow(page, tag) {
  console.log(`\n--- ${tag} ---`);
  await page.goto(URL, { waitUntil: "load" });

  // The landing screen holds a real loading bar; it opens on tap once ready.
  await page.waitForTimeout(3500);
  await shot(page, `${tag}-landing`);
  // Tap the middle of whatever viewport we are in. A hardcoded desktop
  // coordinate silently lands outside a phone viewport and the run then looks
  // like the app is broken when it is only the test aiming off-screen.
  const vp = page.viewportSize();
  await page.mouse.click(vp.width / 2, vp.height / 2);
  await page.waitForTimeout(900);
  await shot(page, `${tag}-after-landing`);

  // The demo door. (The on-chain door lists wallets, which a headless browser
  // has none of — see build().)
  await tap(page, "Enter the demo", { optional: true });
  await page.waitForTimeout(1200);
  await shot(page, `${tag}-wallet`);

  // The age and responsibility gate, once per install: two affirmations,
  // then the button lights. Absent on a return visit, hence optional.
  const boxes = page.getByRole("checkbox");
  if ((await boxes.count()) >= 2) {
    await boxes.nth(0).click();
    await boxes.nth(1).click();
    await page.waitForTimeout(200);
    await tap(page, "Agree", { optional: true });
    await page.waitForTimeout(900);
    await shot(page, `${tag}-after-terms`);
  }

  // Arena select — the 2D card is the live one.
  await tap(page, "Sewer Arena", { optional: true });
  await page.waitForTimeout(900);
  await shot(page, `${tag}-after-mode`);

  // First run forces the character creator.
  if (await tap(page, "Start Game", { optional: true })) {
    await page.waitForTimeout(800);
  }
  await shot(page, `${tag}-creator-or-hub`);

  const nameBox = page.locator('input[placeholder="ENTER NAME"]');
  if (await nameBox.count()) {
    await nameBox.fill("SmokeRat");

    // Move off the defaults before screenshotting. A fresh rat is Bald and
    // Clean Shaven, so a default portrait proves nothing about whether hair and
    // moustaches actually draw — the two traits most likely to be silently dead.
    for (const trait of ["hairstyle", "moustache", "glasses", "footwear"]) {
      const next = page.locator(`[data-trait="${trait}"] button`).last();
      if (await next.count()) {
        await next.click();
        await page.waitForTimeout(120);
      } else {
        problems.push(`[${tag}] creator has no control for "${trait}"`);
      }
    }
    await page.waitForTimeout(400);
    await shot(page, `${tag}-creator-named`);
    await tap(page, "Lock In Character", { optional: true });
    await page.waitForTimeout(500);
    await tap(page, "Lock It In", { optional: true });
    await page.waitForTimeout(1200);
    await shot(page, `${tag}-after-lock`);
  }

  return true;
}

/**
 * Get back to the hub from wherever we are.
 *
 * Clicking back up through nested screens is brittle — the layout editor sits
 * inside settings, and a missing back button turns into a silently skipped test
 * rather than a failure. Reloading is the honest route and exercises something
 * worth exercising anyway: the wallet session and saved character must survive
 * a refresh, which is exactly what the owner asked for.
 */
async function gotoHub(page, tag) {
  // Applied before the reload so the arena picks it up on the way in.
  const q = process.argv.find((a) => a.startsWith("--quality="));
  if (q) await forceQuality(page, q.slice("--quality=".length));
  await page.reload({ waitUntil: "load" });
  await page.waitForTimeout(2500);
  const vp = page.viewportSize();
  await page.mouse.click(vp.width / 2, vp.height / 2); // dismiss the landing screen
  await page.waitForTimeout(1200);

  // A remembered session should land on arena select, not back at the wallet.
  const body = await page.evaluate(() => document.body.innerText);
  if (/connect (solana )?wallet/i.test(body)) {
    problems.push(`[${tag}] wallet session did not survive a reload — asked to connect again`);
    await tap(page, "Connect Solana", { optional: true });
    await page.waitForTimeout(1200);
  } else {
    console.log("    OK — session survived the reload");
  }

  await tap(page, "Sewer Arena", { optional: true });
  await page.waitForTimeout(1000);
}

/**
 * Force a graphics quality before dropping into a match.
 *
 * Written straight into the settings store rather than clicked through the UI,
 * because the point here is to measure the arena at a known quality, not to
 * test the toggle. Comparing the two runs is what turns "the backdrop is
 * probably the bottleneck" into a number.
 */
async function forceQuality(page, quality) {
  await page.evaluate((q) => {
    try {
      const key = "ratpool.settings";
      const s = JSON.parse(localStorage.getItem(key) ?? "{}");
      s.quality = q;
      localStorage.setItem(key, JSON.stringify(s));
    } catch {
      /* private mode — the run just measures the default */
    }
  }, quality);
}

/**
 * Play an actual match.
 *
 * This is the part that matters most and was hardest to reach. The arena is by
 * far the largest thing in the project and none of it — scene boot, procedural
 * backdrop, figure rasterising, physics, the roaming zone, respawns — runs at
 * all during a build or a menu walkthrough. A single bad texture call or a null
 * body reference would sail through `tsc` and only ever show up as a black
 * screen after a player had already staked money.
 *
 * So the test queues for a real lobby, waits out the real pooling, drives real
 * input, and leaves through the real forfeit prompt. Slow on purpose: the point
 * is that it is the same path a player takes, with nothing stubbed.
 */
async function playMatch(page, tag) {
  console.log(`\n--- ${tag}: match ---`);
  // Not optional. A match phase that quietly declines to run and lets the suite
  // report "passed" is worse than one that fails, because it looks like proof.
  if (!(await tap(page, "Start Game"))) {
    await shot(page, `${tag}-no-start-game`);
    return;
  }
  await page.waitForTimeout(900);
  await shot(page, `${tag}-lobby`);

  // Which pool to queue for. Tiers fill at different rates, so choosing one is
  // in practice choosing a roster size — which is how the frame rate is
  // measured against rat count without wiring a test hook into the game.
  const tierArg = process.argv.find((a) => a.startsWith("--tier="));
  const tier = tierArg ? tierArg.slice("--tier=".length) : "0.10";

  // Plain text: tap() escapes metacharacters itself, so escaping here too would
  // send a literal backslash into the matcher and find nothing.
  if (!(await tap(page, tier, { optional: true }))) {
    problems.push(`[${tag}] could not enter the ${tier} pool`);
    return;
  }

  // A lobby fills on its own schedule and waits up to its full window, so this
  // has to outlast the worst case rather than a typical one.
  console.log("    queuing (lobby window is up to 60s)…");
  // Wait for the aim stick, not for a canvas. Every rat portrait in the
  // matchmaking panel is itself a canvas, so "a canvas exists" is true while
  // still sitting in the queue — which made this pass without ever reaching
  // the arena. The combat HUD only exists once the match is actually running.
  try {
    await page.locator('[data-hud-control="aim"]').first().waitFor({ state: "visible", timeout: 120000 });
  } catch {
    await shot(page, `${tag}-stuck-in-lobby`);
    problems.push(`[${tag}] never reached the arena — lobby or pooling stalled`);
    return;
  }
  await page.waitForTimeout(2500); // let the scene boot and the first frame land
  await shot(page, `${tag}-arena`);

  // A scene that throws on create still leaves a canvas behind, so prove the
  // renderer actually drew something. A blank frame is nearly uniform and
  // compresses to almost nothing; a real arena frame does not.
  const frame = await page.screenshot();
  console.log(`    first arena frame: ${Math.round(frame.length / 1024)}KB`);
  if (frame.length < 25000) {
    problems.push(`[${tag}] arena rendered a near-blank frame (${frame.length} bytes)`);
  }

  // Frame rate, measured rather than assumed. A pooled lobby now fields every
  // rat that staked — up to fifty — so "does it still run smoothly" stopped
  // being a rhetorical question. Counting rAF callbacks is what the browser
  // actually delivered, not what the engine thinks it drew.
  const fps = await page.evaluate(
    () =>
      new Promise((resolve) => {
        let frames = 0;
        const t0 = performance.now();
        const tick = () => {
          frames++;
          if (performance.now() - t0 < 3000) requestAnimationFrame(tick);
          else resolve(Math.round((frames * 1000) / (performance.now() - t0)));
        };
        requestAnimationFrame(tick);
      }),
  );
  // With --profile, record where the frame actually goes. Bisecting by removing
  // scene layers turned out to be a poor way to find this: rat count barely
  // mattered and switching the atmosphere off changed nothing, which only says
  // what the cost is *not*. A profile says what it is — and if the main thread
  // is mostly idle, the answer is that the cost is on the GPU, not in the code.
  if (process.argv.includes("--profile")) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Profiler.enable");
    await cdp.send("Profiler.setSamplingInterval", { interval: 200 });
    await cdp.send("Profiler.start");
    await page.waitForTimeout(4000);
    const { profile } = await cdp.send("Profiler.stop");

    const self = new Map();
    const byId = new Map(profile.nodes.map((n) => [n.id, n]));
    let total = 0;
    for (let i = 0; i < profile.samples.length; i++) {
      const n = byId.get(profile.samples[i]);
      if (!n) continue;
      const f = n.callFrame;
      const name = `${f.functionName || "(anonymous)"} ${f.url.split("/").pop() ?? ""}:${f.lineNumber}`;
      self.set(name, (self.get(name) ?? 0) + 1);
      total++;
    }
    console.log(`    --- profile: ${total} samples over 4s ---`);
    for (const [name, n] of [...self.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12)) {
      console.log(`      ${String(Math.round((n / total) * 100)).padStart(3)}%  ${name}`);
    }
    await cdp.detach();
  }

  const rats = await page.evaluate(() => {
    const m = document.body.innerText.match(/MAP\s*[·.-]\s*(\d+)\s*RATS/i);
    return m ? Number(m[1]) : null;
  });
  console.log(`    ${rats ?? "?"} rats in the arena, ${fps} fps`);
  // This used to be a ratchet at 22, and it went red after the world was
  // restored to its true size. `npm run perf` then took the arena apart under
  // controlled conditions — re-reading the baseline between every ablation,
  // because the frame rate slides through a match and a single baseline turns
  // that slide into a finding. The result: switching off the rats, the tags,
  // the scenery, the backdrop, the React HUD *and* three quarters of the drawn
  // pixels, all at once, moved the frame rate by -0.1 fps. The same untouched
  // scene measured anywhere from 16.8 to 28 fps depending only on what else the
  // machine was doing.
  //
  // A number that does not respond to the thing it is supposed to measure is
  // not a measurement of it. Held at 22 this gate failed on machine load and
  // passed on machine luck, and a suite that is red for reasons you cannot act
  // on gets ignored — which is how it stops catching the failures it could.
  // So the threshold now marks a stall, not a budget: this catches the arena
  // seizing up, and the printed number above is the trend line for a human.
  // Frame cost belongs to `npm run perf`, where it can be attributed.
  const FPS_STALL = 10;
  if (fps < FPS_STALL) {
    problems.push(
      `[${tag}] arena stalled at ${fps} fps with ${rats ?? "?"} rats (a stall is under ${FPS_STALL})`,
    );
  }

  // The clock is the cheapest proof that the update loop is running rather than
  // the scene having booted and immediately died.
  const clock = () => page.evaluate(() => (document.body.innerText.match(/\b\d:\d\d\b/) ?? [""])[0]);
  const t0 = await clock();

  // Drive it. Every one of these is a distinct code path in the scene, and each
  // has crashed at some point during development.
  await page.keyboard.down("d");
  await page.waitForTimeout(1200);
  await page.keyboard.down("w"); // jetpack
  await page.waitForTimeout(1200);
  await page.keyboard.up("w");
  await page.keyboard.up("d");
  await page.keyboard.down("s"); // crouch / crawl
  await page.waitForTimeout(900);
  await page.keyboard.up("s");
  for (const key of ["r", "g", "q"]) {
    // reload, grenade, weapon switch; the cutlass uses the attack control.
    await page.keyboard.press(key);
    await page.waitForTimeout(700);
  }

  // Fire: drag the aim stick out and hold, which is how a phone actually shoots.
  const aim = page.locator('[data-hud-control="aim"]').first();
  if (await aim.count()) {
    const b = await aim.boundingBox();
    if (b) {
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      await page.mouse.down();
      await page.mouse.move(b.x + b.width / 2 + 40, b.y + b.height / 2 - 10, { steps: 6 });
      await page.waitForTimeout(2500);
      await page.mouse.up();
    }
  }

  await page.waitForTimeout(2000);
  await shot(page, `${tag}-arena-played`);

  // Zoom all the way in and take a close look. This checks the +/- buttons do
  // something, and it is the only way to actually see how a rat reads in the
  // fight — at default zoom a fighter is barely fifty pixels tall.
  const zoomIn = page.locator('[title="Zoom in"]').first();
  if (await zoomIn.count()) {
    for (let i = 0; i < 5; i++) {
      await zoomIn.click({ force: true });
      await page.waitForTimeout(150);
    }
    await page.waitForTimeout(1200);
    await shot(page, `${tag}-arena-zoomed`);
  } else {
    problems.push(`[${tag}] no zoom-in control in the combat HUD`);
  }

  // Is every control in the HUD actually pressable?
  //
  // The plates gave .panel a 13px cast rim on all four sides, which grew every
  // panel by 26px in both directions. Panels are placed by hand-tuned absolute
  // offsets, so growing them silently pushed boxes over their neighbours: the
  // minimap ended at y=148 and swallowed the centre of the Leave button at
  // y=146. Nothing looked wrong — the button was drawn, on top, fully opaque —
  // and leaving a match with real money in it did nothing.
  //
  // It read as flakiness because touch hides it. Chrome adjusts a tap to the
  // nearest clickable element within a radius, so a finger found the button and
  // a mouse did not, and the suite failed on whichever platform it happened to
  // be looking at. Asking the document who owns each centre pixel is the check
  // that cannot be fooled by either.
  const covered = await page.evaluate(() => {
    const bad = [];
    for (const el of document.querySelectorAll("button")) {
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) continue;
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      if (cx < 0 || cy < 0 || cx > innerWidth || cy > innerHeight) continue;
      const top = document.elementFromPoint(cx, cy);
      // Its own control on top of it is fine, and normal: the throw pad is a
      // wrapper that owns the pointer events with the plate drawn as a button
      // inside it, so the wrapper is legitimately the topmost thing at the
      // centre. Only a foreign element — one neither inside the control nor
      // containing it — is actually stealing the press.
      if (top && (top === el || el.contains(top) || top.contains(el))) continue;
      bad.push({
        label: (el.textContent || el.getAttribute("title") || "?").trim().slice(0, 24),
        by: top ? (top.textContent || top.className || top.tagName).toString().trim().slice(0, 28) : "nothing",
      });
    }
    return bad;
  });
  for (const c of covered) {
    problems.push("[" + tag + "] HUD control \"" + c.label + "\" is covered at its centre by \"" + c.by + "\"");
  }
  if (!covered.length) console.log("    OK — every HUD control owns its own centre");

  const t1 = await clock();
  console.log(`    match clock: ${t0} → ${t1}`);
  if (t0 && t0 === t1) problems.push(`[${tag}] match clock never advanced (stuck at ${t0})`);

  // Out through the real prompt: Quit, then "Leave the Arena" (a staked
  // match settles however you go). The labels changed on 10 September; a
  // test looking for the old ones sat in the match until its ten minutes
  // ran out, which reads as a hang.
  if (!(await tap(page, "Quit", { optional: true }))) {
    problems.push(`[${tag}] no Quit button in the HUD`);
  }
  await page.waitForTimeout(600);
  await tap(page, "Quit Game", { optional: true });
  await page.waitForTimeout(2500);
  await shot(page, `${tag}-results`);

  // A staked match does not end because one rat left: the record stays
  // open, the clock runs on, and the hub is where you land, with the stake
  // gone from the balance and a match still to settle. That is the design
  // (see Arena.tsx, leave). A results board here would be the old bug.
  const body = await page.evaluate(() => document.body.innerText);
  if (/start game/i.test(body)) console.log("    OK — quit left the match running and returned to the hub");
  else if (/rank|placed|finished/i.test(body)) console.log("    OK — match ended on a results board");
  else problems.push(`[${tag}] leaving the match landed somewhere unexpected`);

  await tap(page, "Back to Lobby", { optional: true });
  await page.waitForTimeout(900);
}

/** The layout editor is where the rotated-stage maths actually gets exercised. */
async function testLayoutEditor(page, tag) {
  console.log(`\n--- ${tag}: HUD layout editor ---`);
  await tap(page, "Settings", { optional: true });
  await page.waitForTimeout(800);
  await shot(page, `${tag}-settings`);

  if (!(await tap(page, "Customise", { optional: true }))) return;
  await page.waitForTimeout(700);
  await shot(page, `${tag}-editor-before`);

  // Drag the move stick a known distance and check the stored offset moved the
  // way a person would expect: down-and-right on screen, whatever the rotation.
  const before = await page.evaluate(() => {
    try {
      return JSON.parse(localStorage.getItem("ratpool.settings") ?? "{}")?.hud?.move ?? null;
    } catch {
      return null;
    }
  });

  // Grab the move stick itself and drag it a known distance on SCREEN.
  const ghost = page.locator('[data-hud-control="move"]').first();
  if (!(await ghost.count())) {
    problems.push(`[${tag}] layout editor has no draggable controls`);
    return;
  }
  const box = await ghost.boundingBox();
  const DX = 80;
  const DY = 50;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + DX, box.y + box.height / 2 + DY, { steps: 15 });
  await page.mouse.up();
  await page.waitForTimeout(400);
  await shot(page, `${tag}-editor-after`);

  const after = await page.evaluate(() => {
    try {
      return JSON.parse(localStorage.getItem("ratpool.settings") ?? "{}")?.hud?.move ?? null;
    } catch {
      return null;
    }
  });
  const moved = await ghost.boundingBox();
  console.log(`    stored offset before: ${JSON.stringify(before)}`);
  console.log(`    stored offset after:  ${JSON.stringify(after)}`);
  console.log(
    `    on-screen moved by:   dx=${Math.round(moved.x - box.x)} dy=${Math.round(moved.y - box.y)} (dragged dx=${DX} dy=${DY})`,
  );

  // The control must follow the finger on screen, whatever the stage rotation.
  // This is the exact bug that made the editor unusable on a phone: the stored
  // offset changed, but along the wrong axis, so the control ran away sideways.
  const okX = Math.abs(moved.x - box.x - DX) <= 14;
  const okY = Math.abs(moved.y - box.y - DY) <= 14;
  if (!okX || !okY) {
    problems.push(
      `[${tag}] dragged control did not follow the pointer: ` +
        `moved (${Math.round(moved.x - box.x)}, ${Math.round(moved.y - box.y)}) ` +
        `for a drag of (${DX}, ${DY})`,
    );
  } else {
    console.log("    OK — control tracked the pointer");
  }
}

async function main() {
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });

  freePort(PORT);
  console.log("starting preview server…");
  build();
  const server = await startPreview();
  console.log(`preview up on ${URL}`);

  // Prefer a browser that is already on the machine. Playwright's own Chromium
  // is a large download that fails behind some networks, and there is no reason
  // to fetch a second browser when Chrome or Edge is already installed — the
  // engine is the same one the players use, which is arguably the better test.
  let browser;
  for (const channel of ["chrome", "msedge", undefined]) {
    try {
      browser = await chromium.launch(channel ? { channel } : {});
      console.log(`browser: ${channel ?? "bundled chromium"}`);
      break;
    } catch {
      /* try the next one */
    }
  }
  if (!browser) {
    server.kill();
    throw new Error(
      "no browser available — install Chrome/Edge, or run: npx playwright install chromium",
    );
  }
  try {
    // --- desktop -----------------------------------------------------------
    const desktop = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const p1 = await desktop.newPage();
    watch(p1, "desktop");
    await runFlow(p1, "desktop");
    await testLayoutEditor(p1, "desktop");
    await gotoHub(p1, "desktop");
    await playMatch(p1, "desktop");
    await closeOrMoveOn(desktop);

    // --- phone, portrait: the rotated-stage path ---------------------------
    // Skippable, because the phone pass roughly doubles the run and the desktop
    // pass is the one being iterated on while chasing a specific fault.
    // Not a `return`: that used to leave the try block straight into the
    // finally, and the verdict below never printed for a desktop-only run.
    if (!process.argv.includes("--desktop-only")) {
      const phone = await browser.newContext({ ...devices["Pixel 7"] });
      const p2 = await phone.newPage();
      watch(p2, "phone");
      await runFlow(p2, "phone");
      await testLayoutEditor(p2, "phone");
      await gotoHub(p2, "phone");
      // The phone is the real target and the rotated stage is where things
      // break, so it plays a match too — but it is also the slow half of the
      // run, hence the opt-out for when only the desktop path is being
      // iterated on.
      if (!process.argv.includes("--no-phone-match")) await playMatch(p2, "phone");
      await closeOrMoveOn(phone);
    }
  } finally {
    await closeOrMoveOn(browser);
    server.kill();
  }

  console.log("\n=========================");
  if (problems.length) {
    console.log(`${problems.length} PROBLEM(S):`);
    for (const p of [...new Set(problems)]) console.log(`  ! ${p}`);
    console.log(`\nscreenshots in ${OUT}`);
    process.exit(1);
  }
  console.log("smoke passed — no console errors, flow reachable");
  console.log(`screenshots in ${OUT}`);
  process.exit(0);
}

/**
 * Close a context or browser, but not forever. A page with the arena's WebGL
 * context still alive can hold Chrome's teardown open indefinitely, and the
 * verdict matters more than a clean exit; the process ends right after.
 */
async function closeOrMoveOn(thing) {
  await Promise.race([thing.close().catch(() => {}), new Promise((r) => setTimeout(r, 8000))]);
}

await main();
