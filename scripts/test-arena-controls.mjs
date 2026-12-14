/** Desktop/controller/touch regression checks against a local demo Vite server. */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const url = process.env.CONTROLS_TEST_URL || "http://127.0.0.1:4194";
let server;
let browser;
const errors = [];

async function ready() {
  if (!process.env.CONTROLS_TEST_URL) {
    server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", "4194", "--strictPort"], {
      env: { ...process.env, VITE_CHAIN: "off" }, stdio: ["ignore", "pipe", "pipe"],
    });
    server.stderr.on("data", chunk => process.stderr.write(chunk));
  }
  for (let tries = 0; tries < 120; tries++) {
    if (server?.exitCode != null) throw new Error(`Demo server exited: ${server.exitCode}`);
    try { if ((await fetch(url)).ok) return; } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error("Demo server did not start");
}

async function arena(context) {
  const page = await context.newPage();
  page.on("pageerror", error => { errors.push(error.message); console.error("Browser exception:", error.stack || error.message); });
  await page.addInitScript(() => {
    localStorage.setItem("ratpool.settings", JSON.stringify({ quality: "low", soundOn: false, musicOn: false }));
    window.testPads = [];
    Object.defineProperty(navigator, "getGamepads", { configurable: true, value: () => window.testPads });
  });
  await page.goto(`${url}/?screen=arena&mode=tutorial`, { waitUntil: "domcontentloaded", timeout: 120000 });
  await page.waitForFunction(() => {
    const scene = window.__arena;
    return scene?.fighters?.[0] && scene.sys.isActive() && scene.startedAt > 0 && !scene.startsAt && !scene.countPending;
  }, undefined, { timeout: 90000 });
  await page.evaluate(async () => {
    // Exercise real grenades without their delayed self-damage interrupting
    // later control checks during a respawn. Damage rules are tested elsewhere.
    window.__arena.fighters[0].invulnUntil = Number.POSITIVE_INFINITY;
    const { arenaInput, hudStore } = await import("/src/arena/shared.ts");
    window.testInput = arenaInput;
    window.testHud = hudStore;
  });
  return page;
}

async function expectInput(page, predicate, label) {
  try {
    await page.waitForFunction(predicate, undefined, { timeout: 10000 });
  } catch (error) {
    console.error(label, await page.evaluate(async () => ({ input: window.testInput, mouse: (await import('/src/arena/desktopInput.ts')).mouseAim, mode: document.querySelector('[data-input-mode]')?.getAttribute('data-input-mode'), focus: document.hasFocus(), viewport: [innerWidth, innerHeight] })));
    await page.screenshot({ path: ".probes/controls/failure.png" });
    throw error;
  }
  console.log(`PASS ${label}`);
}

async function pad(page, axes = [0, 0, 0, 0], held = [], mapping = "standard") {
  await page.evaluate(({ axes, held, mapping }) => {
    window.testPads = [{
      index: 0, id: "Test controller", connected: true, mapping, axes,
      buttons: Array.from({ length: 17 }, (_, index) => ({ pressed: held.includes(index), touched: held.includes(index), value: held.includes(index) ? 1 : 0 })),
    }];
  }, { axes, held, mapping });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

try {
  await ready();
  await mkdir(".probes/controls", { recursive: true });
  browser = await chromium.launch({ headless: true, channel: process.env.CONTROLS_BROWSER_CHANNEL || "chromium" });
  const desktop = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await arena(desktop);
  assert.equal(await page.locator('[data-hud-control="move"], [data-hud-control="aim"]').count(), 0, "desktop must not render touch sticks");
  const guide = page.getByRole("dialog", { name: "Controls guide" });
  await page.keyboard.press("Escape");
  const quit = page.getByRole("dialog", { name: "Quit the match" });
  await quit.waitFor();
  assert.deepEqual(await quit.getByRole("button").allTextContents(), ["Keep Fighting", "Quit Game"]);
  await quit.getByRole("button", { name: "Keep Fighting" }).click();
  const openHelp = () => page.keyboard.press("h");
  assert.equal(await guide.isVisible(), false, "guide is hidden by default");
  assert.equal(await page.locator(".hud-controls-help").count(), 0, "no persistent instructions cover the arena");
  await openHelp();
  await guide.waitFor();
  assert.equal(await page.getByRole("button", { name: "Controls guide", exact: true }).count(), 0, "desktop opens help with H instead of a HUD button");
  await guide.getByText("R or right click", { exact: true }).waitFor();
  await guide.getByText("Aim, then press G", { exact: true }).waitFor();
  assert.equal(await guide.getByRole("rowheader", { name: "Melee", exact: true }).count(), 0);
  await page.keyboard.down("d");
  await expectInput(page, () => window.testInput.moveX === 0 && !window.testInput.firing, "controls guide blocks gameplay input");
  await page.keyboard.up("d");
  await page.keyboard.press("Tab");
  assert.equal(await page.locator(".hud-scoreboard").count(), 0, "Tab inside the guide must not open scores");
  await page.keyboard.press("Escape");
  await guide.waitFor({ state: "hidden" });
  assert.equal(await page.getByRole("button", { name: "Keep Fighting" }).count(), 0, "Escape closes help without opening quit");
  await page.keyboard.down("Space");
  await expectInput(page, () => window.testInput.thrusting, "Escape from help returns keyboard focus to gameplay");
  await page.keyboard.up("Space");
  await openHelp();
  await guide.getByRole("button", { name: "Close controls guide" }).click();
  await guide.waitFor({ state: "hidden" });
  await page.keyboard.down("Space");
  await expectInput(page, () => window.testInput.thrusting, "close button returns keyboard focus to gameplay");
  await page.keyboard.up("Space");
  await page.mouse.click(900, 380);
  console.log("PASS H opens the guide; close button and Escape restore gameplay focus");
  await page.keyboard.down("d");
  await expectInput(page, () => window.testInput.moveX === 1, "keyboard moves right without touching an analog");
  await page.keyboard.up("d");
  await page.keyboard.down("a");
  await expectInput(page, () => window.testInput.moveX === -1, "keyboard moves left");
  await page.keyboard.up("a");
  await page.keyboard.down("Space");
  await expectInput(page, () => window.testInput.thrusting && window.testInput.dirY === -1, "Space jumps and jets");
  await page.keyboard.up("Space");
  await page.mouse.move(900, 380);
  await expectInput(page, () => window.testInput.aiming && window.testInput.aimX > 0, "mouse aims right through the camera");
  await page.mouse.move(350, 380);
  await expectInput(page, () => window.testInput.aiming && window.testInput.aimX < 0, "mouse aims left");
  for (const size of [{ width: 1024, height: 768 }, { width: 1600, height: 900 }]) {
    await page.setViewportSize(size);
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    await page.waitForFunction(({ width, height }) => !!document.elementFromPoint(width * .75, height * .55)?.closest('[data-arena-world]'), size);
    await page.mouse.move(size.width * .75, size.height * .55);
    await expectInput(page, () => window.testInput.aiming && window.testInput.aimX > 0, `mouse aiming after resize ${size.width}`);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await page.keyboard.press("-");
  await page.mouse.move(900, 380);
  await expectInput(page, () => window.testInput.aimX > 0 && window.testInput.aiming, "mouse aim after zoom");
  const magazine = await page.evaluate(() => window.testHud.mag);
  await page.mouse.down();
  await expectInput(page, () => window.testInput.firing, "mouse trigger starts firing");
  await page.waitForFunction(magazine => window.testHud.mag < magazine, magazine);
  await page.mouse.up();
  await expectInput(page, () => !window.testInput.firing, "mouse release stops firing");
  assert.equal(await page.locator('[data-hud-control="melee"]').count(), 0, "gun melee button is removed");
  assert.equal(await page.locator('[data-hud-control="grenade"], [data-hud-control="reload"], [data-hud-control="zoom"], [data-coach="switch"]').count(), 0, "desktop combat HUD is read-only");
  // Real secondary clicks must reload the weapon AND cancel the native menu.
  await page.evaluate(() => {
    window.contextMenus = [];
    window.addEventListener('contextmenu', event => window.contextMenus.push(event.defaultPrevented));
  });
  await page.mouse.click(900, 380, { button: "right" });
  await expectInput(page, () => window.testHud.reloading, "right-click reload reaches the actual weapon");
  assert.deepEqual(await page.evaluate(() => window.contextMenus), [true], "right click must suppress the browser context menu in the arena");
  await page.waitForFunction(() => !window.testHud.reloading && window.testHud.mag > 0);
  await page.mouse.down();
  await page.waitForFunction(() => window.testHud.mag < 30);
  await page.mouse.up();
  await page.keyboard.press("r");
  await expectInput(page, () => window.testHud.reloading, "R still reloads the actual weapon");
  await page.waitForFunction(() => !window.testHud.reloading);
  const keyboardGrenades = await page.evaluate(() => window.testHud.grenades);
  await page.mouse.move(900, 380);
  await page.keyboard.press("g");
  await page.waitForFunction(before => window.testHud.grenades === before - 1, keyboardGrenades);
  console.log("PASS G throws a grenade without clicking its HUD icon");
  const gunSwings = await page.evaluate(() => window.__arena.swingsTaken);
  await page.keyboard.press("f");
  await page.evaluate(() => { window.testInput.wantMelee = true; });
  await page.waitForFunction(() => !window.testInput.wantMelee);
  assert.equal(await page.evaluate(() => window.__arena.swingsTaken), gunSwings, "F and stale melee requests cannot swing a gun");
  await page.keyboard.press("q");
  await expectInput(page, () => window.testHud.weaponKind === "MELEE", "Q equips the cutlass");
  await page.mouse.click(900, 380);
  await page.waitForFunction(before => window.__arena.swingsTaken > before, gunSwings);
  const bladeSwings = await page.evaluate(() => window.__arena.swingsTaken);
  await page.waitForTimeout(750);
  assert.equal(await page.evaluate(() => window.__arena.swingsTaken), bladeSwings, "one left click remains one cutlass strike");
  await page.keyboard.press("q");
  await expectInput(page, () => window.testHud.weaponKind !== "MELEE", "Q switches back to the gun");
  await page.evaluate(() => {
    const scene = window.__arena;
    const player = scene.fighters[0];
    player.dead = true;
    player.respawnAt = Number.POSITIVE_INFINITY;
  });
  await page.keyboard.press("q");
  await expectInput(page, () => !window.testHud.alive && window.testHud.weaponKind === "MELEE", "Q switches while waiting to respawn");
  await page.evaluate(() => { window.__arena.fighters[0].respawnAt = 0; });
  await expectInput(page, () => window.testHud.alive && window.testHud.weaponKind === "MELEE", "respawn keeps the selected weapon");
  await page.keyboard.press("q");
  await expectInput(page, () => window.testHud.weaponKind !== "MELEE", "Q switches back after respawn");
  // Context menus outside gameplay, and inside the modal guide, stay native.
  assert.equal(await page.evaluate(() => document.body.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))), true);
  await openHelp();
  await guide.waitFor();
  assert.equal(await guide.evaluate(el => el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))), true);
  const blockedGrenades = await page.evaluate(() => window.testHud.grenades);
  await page.keyboard.press("g");
  await page.keyboard.press("r");
  assert.equal(await page.evaluate(() => window.testHud.grenades), blockedGrenades, "guide must not throw grenades from shortcuts");
  assert.equal(await page.evaluate(() => window.testInput.wantReload), false, "guide must not queue reload");
  await page.keyboard.press("Escape");
  await guide.waitFor({ state: "hidden" });
  await page.mouse.move(900, 380);
  await page.mouse.down();
  await page.keyboard.down("d");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expectInput(page, () => !window.testInput.firing && window.testInput.moveX === 0 && !window.testInput.aiming, "blur releases movement, aim and trigger");
  await page.mouse.up();
  await page.keyboard.up("d");
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.keyboard.press("Tab");
  await page.locator(".hud-scoreboard").waitFor();
  await page.keyboard.down("a");
  await expectInput(page, () => window.testInput.moveX === 0, "scoreboard blocks gameplay input");
  await page.keyboard.up("a");
  await page.keyboard.press("Tab");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Keep Fighting" }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Keep Fighting" }).waitFor({ state: "hidden" });
  console.log("PASS keyboard menu and scoreboard shortcuts");

  await pad(page); // neutral arms the controller
  const controllerGunSwings = await page.evaluate(() => window.__arena.swingsTaken);
  for (const button of [1, 5]) { await pad(page, [0, 0, 0, 0], [button]); await pad(page); }
  assert.equal(await page.evaluate(() => window.__arena.swingsTaken), controllerGunSwings, "controller buttons no longer swing guns");
  await pad(page, [.8, 0, 0, -.9], [7]);
  await expectInput(page, () => window.testInput.moveX > .5 && window.testInput.aimY < 0 && window.testInput.firing, "controller independently moves, aims and fires");
  assert.equal(await page.locator('[data-input-mode="gamepad"]').count(), 1);
  await page.keyboard.down("a");
  await expectInput(page, () => window.testInput.moveX === -1 && !window.testInput.firing, "keyboard takes over from a held controller");
  await page.waitForTimeout(200);
  assert.equal(await page.evaluate(() => window.testInput.moveX), -1, "unchanged controller must not take control back");
  await page.keyboard.up("a");
  await pad(page, [0, 0, 0, 0]);
  await pad(page, [.08, -.05, .1, 0]);
  assert.equal(await page.evaluate(() => window.testInput.moveX), 0, "controller dead zone must reject drift");
  await pad(page, [0, 0, 0, -1], [0]);
  await expectInput(page, () => window.testInput.thrusting && window.testInput.dirY === -1, "controller jump and jet");
  await page.evaluate(() => window.dispatchEvent(new Event("blur")));
  await page.evaluate(() => window.dispatchEvent(new Event("focus")));
  await page.waitForTimeout(150);
  assert.equal(await page.evaluate(() => window.testInput.thrusting), false, "held controller must not resume after blur");
  await pad(page);
  await pad(page, [.8, 0, 1, 0], [7]);
  await expectInput(page, () => window.testInput.firing, "controller resumes after neutral");
  await page.evaluate(() => { window.testPads = []; });
  await expectInput(page, () => !window.testInput.firing && window.testInput.moveX === 0, "controller disconnection clears held input");
  await pad(page, [1, 0, 1, 0], [7], "");
  assert.equal(await page.evaluate(() => window.testInput.moveX), 0, "unmapped controllers are not assigned guessed buttons");
  await page.evaluate(() => { window.testPads = []; });
  await pad(page);
  await pad(page, [0, 0, 0, 0], [9]);
  await page.getByRole("button", { name: "Keep Fighting" }).waitFor();
  await pad(page);
  await pad(page, [0, 0, 0, 0], [9]);
  await page.getByRole("button", { name: "Keep Fighting" }).waitFor({ state: "hidden" });
  await pad(page);
  console.log("PASS controller menu opens and closes");
  await pad(page, [0, 0, 0, 0], [3]);
  await expectInput(page, () => window.testHud.weaponKind === "MELEE", "controller switches to cutlass");
  await page.waitForTimeout(250);
  assert.equal(await page.evaluate(() => window.testHud.weaponKind), "MELEE", "holding switch must not cycle weapons repeatedly");
  await pad(page);
  const strikesBefore = await page.evaluate(() => window.__arena.swingsTaken);
  await pad(page, [0, 0, 1, 0], [7]);
  await page.waitForFunction(before => window.__arena.swingsTaken > before, strikesBefore);
  console.log("PASS controller trigger strikes with the cutlass");
  await pad(page);
  await pad(page, [0, 0, 0, 0], [3]);
  await expectInput(page, () => window.testHud.weaponKind !== "MELEE", "controller switches back to gun");
  await pad(page);
  await pad(page, [0, 0, 1, 0], [7]);
  await page.waitForFunction(() => window.testHud.mag > 0 && window.testHud.mag < 30 && !window.testHud.reloading);
  await pad(page);
  await pad(page, [0, 0, 0, 0], [2]);
  await expectInput(page, () => window.testHud.reloading, "controller reload reaches the actual weapon");
  await pad(page);
  const grenadesBefore = await page.evaluate(() => window.testHud.grenades);
  await pad(page, [0, 0, 1, -.5], [4]);
  await page.waitForFunction(before => window.testHud.grenades < before, grenadesBefore);
  console.log("PASS controller throws gas");
  await pad(page);
  await page.screenshot({ path: ".probes/controls/controller.png" });
  await page.evaluate(() => { window.testPads = []; });
  await page.mouse.move(900, 380);
  await page.screenshot({ path: ".probes/controls/desktop.png" });

  // Use the actual demo store and profile rather than injecting paid items.
  // These purchases use the mock economy, never the live payment API.
  await page.goto(`${url}/?screen=profile`, { waitUntil: "domcontentloaded", timeout: 120000 });
  const primary = page.getByRole("button", { name: /^Weapon slot 1:/ });
  const backup = page.getByRole("button", { name: /^Weapon slot 2:/ });
  await primary.waitFor();
  const originalPrimary = await primary.getAttribute("aria-label");
  await page.getByRole("button", { name: "Store", exact: true }).click();
  for (let bought = 0; bought < 3; bought++) {
    const buy = page.getByRole("button", { name: /^Buy,/ }).first();
    const name = (await buy.locator('..').locator('.font-display').first().textContent()).trim();
    const card = page.locator('.store-item').filter({ has: page.getByText(name, { exact: true }) });
    await card.getByRole("button", { name: /^Buy,/ }).click();
    await card.getByRole("button", { name: "Choose in Profile", exact: true }).waitFor();
  }
  await page.getByRole("button", { name: "Choose in Profile", exact: true }).first().click();
  await primary.waitFor();
  assert.equal(await primary.getAttribute("aria-label"), originalPrimary, "buying weapons does not replace the primary");
  const picker = page.getByRole("dialog", { name: /^Choose (starting|backup) weapon$/ });
  const equip = async (name) => {
    await picker.getByRole("tab", { name, exact: true }).click();
    await picker.getByRole("button", { name: "Equip weapon", exact: true }).click();
    await picker.waitFor({ state: "hidden" });
  };
  await primary.click();
  const ownedOptions = await picker.getByRole("tab").evaluateAll(cards => cards.map(card => card.getAttribute("aria-label")));
  assert.equal(ownedOptions.length, 4, "picker shows the starter and the three purchases only");
  await equip(ownedOptions[1]);
  await backup.click();
  await equip(ownedOptions[2]);
  await primary.click();
  await equip(ownedOptions[2]);
  assert.equal(await backup.getAttribute("aria-label"), `Weapon slot 2: ${ownedOptions[1]}`, "selecting the other slot swaps the pair");
  await page.screenshot({ path: ".probes/controls/profile-loadout-desktop.png" });
  await page.reload({ waitUntil: "domcontentloaded" });
  await primary.waitFor();
  assert.equal(await primary.getAttribute("aria-label"), `Weapon slot 1: ${ownedOptions[2]}`, "primary persists after reload");
  assert.equal(await backup.getAttribute("aria-label"), `Weapon slot 2: ${ownedOptions[1]}`, "backup persists after reload");
  await page.setViewportSize({ width: 844, height: 390 });
  for (const control of [primary, backup]) {
    await control.scrollIntoViewIfNeeded();
    const box = await control.boundingBox();
    assert.ok(box && box.x >= 0 && box.x + box.width <= 845, "mobile profile slot selector fits");
  }
  await page.screenshot({ path: ".probes/controls/profile-loadout-mobile.png" });
  await backup.click();
  await picker.getByRole("button", { name: "Keep equipped" }).waitFor();
  await page.screenshot({ path: ".probes/controls/arsenal-picker-mobile.png" });
  await picker.getByRole("button", { name: "Close", exact: true }).click();
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.goto(`${url}/?screen=arena&mode=free`, { waitUntil: "domcontentloaded", timeout: 120000 });
  const firstWeapon = page.locator('[data-hud-control="weapon"] .font-display').first();
  await firstWeapon.waitFor({ timeout: 50000 });
  assert.equal((await firstWeapon.textContent())?.trim(), ownedOptions[2], "HUD opens on the selected starting weapon");
  await page.waitForFunction(() => window.__arena?.fighters?.[0] && !window.__arena.startsAt && !window.__arena.countPending, undefined, { timeout: 90000 });
  const pair = await page.evaluate(() => window.__arena.fighters[0].arsenal);
  assert.equal(pair.length, 2, "Free Play carries two selected weapons despite owning four");
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press("q");
    await page.waitForFunction(expected => window.__arena.fighters[0].weaponIndex === expected, pair[(i + 1) % 2]);
  }
  console.log("PASS real demo purchases, profile two-slot selection, swapping, persistence, mobile fit and Free Play switching only the selected pair");
  await page.close();

  const mobile = await browser.newContext({ viewport: { width: 844, height: 390 }, isMobile: true, hasTouch: true });
  const phone = await arena(mobile);
  assert.equal(await phone.locator('[data-hud-control="move"], [data-hud-control="aim"]').count(), 2);
  assert.equal(await phone.locator('[data-hud-control="melee"]').count(), 0, "touch gun melee button is removed too");
  // Normal entry already includes a tap; settle the first-gesture fullscreen
  // request before measuring touch control positions in this direct-entry test.
  await phone.touchscreen.tap(420, 230);
  await phone.waitForTimeout(300);
  await phone.getByRole("button", { name: "Controls guide", exact: true }).tap();
  const phoneGuide = phone.getByRole("dialog", { name: "Controls guide" });
  await phoneGuide.waitFor();
  const guideBounds = await phoneGuide.boundingBox();
  assert.ok(guideBounds.x >= 0 && guideBounds.y >= 0 && guideBounds.x + guideBounds.width <= 845 && guideBounds.y + guideBounds.height <= 391, "mobile guide fits the viewport");
  await phone.screenshot({ path: ".probes/controls/mobile-guide.png" });
  await phoneGuide.getByRole("button", { name: "Close controls guide" }).tap();
  await phoneGuide.waitFor({ state: "hidden" });
  const move = await phone.locator('[data-hud-control="move"]').boundingBox();
  const aim = await phone.locator('[data-hud-control="aim"]').boundingBox();
  const finger = (box, id, dx = 0) => ({ id, x: box.x + box.width / 2 + dx, y: box.y + box.height / 2 });
  const cdp = await mobile.newCDPSession(phone);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [finger(move, 1), finger(aim, 2)] });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [finger(move, 1, move.width * .4), finger(aim, 2, aim.width * .4)] });
  await expectInput(phone, () => window.testInput.moveX > .5 && window.testInput.firing, "mobile two-finger movement and firing still work");
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await expectInput(phone, () => window.testInput.moveX === 0 && !window.testInput.firing, "mobile touch release clears controls");
  await pad(phone);
  await pad(phone, [.9, 0, 1, 0], [7]);
  await expectInput(phone, () => window.testInput.moveX > .5 && window.testInput.firing, "controller works on a touch device");
  assert.equal(await phone.locator('[data-hud-control="move"], [data-hud-control="aim"]').count(), 0);
  await phone.evaluate(() => { window.testPads = []; });
  await phone.locator('[data-hud-control="move"]').waitFor();
  console.log("PASS phone touch controls return when controller disconnects");
  await phone.screenshot({ path: ".probes/controls/mobile.png" });
  assert.deepEqual(errors, [], "browser must have no uncaught exceptions");
  console.log("All arena control checks passed. Screenshots: .probes/controls/");
} finally {
  await browser?.close();
  server?.kill();
}
