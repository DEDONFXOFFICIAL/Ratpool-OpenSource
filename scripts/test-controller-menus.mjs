import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const url = process.env.CONTROLS_TEST_URL || "http://127.0.0.1:4196";
let server, browser;
const errors = [];
async function ready() {
  if (!process.env.CONTROLS_TEST_URL) {
    server = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "--host", "127.0.0.1", "--port", "4196", "--strictPort"], { env: { ...process.env, VITE_CHAIN: "off" }, stdio: ["ignore", "pipe", "pipe"] });
    server.stderr.on("data", data => process.stderr.write(data));
  }
  for (let i = 0; i < 120; i++) {
    if (server?.exitCode != null) throw new Error("Demo server exited");
    try { if ((await fetch(url)).ok) return; } catch { /* starting */ }
    await new Promise(resolve => setTimeout(resolve, 500));
  }
  throw new Error("Demo server did not start");
}
async function frames(page) { await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(resolve))))); }
async function raw(page, { id = "USB test controller", mapping = "standard", axes = [0, 0, 0, 0], held = [], count = 17 } = {}) {
  await page.evaluate(({ id, mapping, axes, held, count }) => {
    window.testPads = [{ index: 0, id, connected: true, mapping, axes, buttons: Array.from({ length: count }, (_, i) => ({ pressed: held.includes(i), value: held.includes(i) ? 1 : 0, touched: held.includes(i) })) }];
  }, { id, mapping, axes, held, count });
  await frames(page);
}
async function press(page, button, extra = {}) { await raw(page, { ...extra, held: [] }); await raw(page, { ...extra, held: [button] }); await raw(page, { ...extra, held: [] }); }
async function focusPad(page, locator, extra = {}) {
  for (let i = 0; i < 220; i++) {
    if (await locator.evaluate(el => el === document.activeElement)) return;
    await press(page, 5, extra);
  }
  throw new Error(`Controller could not reach ${await locator.innerText()}`);
}
async function choose(page, locator, extra = {}) { await focusPad(page, locator, extra); await press(page, 0, extra); }
async function newPage(context, screen) {
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  page.on("pageerror", error => { errors.push(error.message); console.error(error.message); });
  await page.addInitScript(() => {
    localStorage.setItem("ratpool.settings", JSON.stringify({ quality: "low", musicOn: false, soundOn: false }));
    window.testPads = [];
    Object.defineProperty(navigator, "getGamepads", { configurable: true, value: () => window.testPads });
  });
  await page.goto(`${url}/${screen ? `?screen=${screen}` : ""}`, { waitUntil: "domcontentloaded", timeout: 120000 });
  return page;
}
async function titleInputs() {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" });
  const cases = [
    { key: "a", label: "letter key without a controller" },
    { key: "Enter", pad: {}, label: "Enter with an idle controller" },
    { key: "Space", pad: { held: [7] }, label: "Space with a held controller trigger" },
    { key: "ArrowRight", pad: { mapping: "" }, label: "arrow key with an unmapped controller" },
    { pad: { held: [7] }, label: "mouse with a held controller trigger" },
  ];
  for (const scenario of cases) {
    const page = active = await newPage(context);
    const cue = page.getByRole("button", { name: /tap to enter the sewer/i });
    await cue.waitFor({ timeout: 90000 });
    if (scenario.pad) await raw(page, scenario.pad);
    if (scenario.key === "a") {
      await page.keyboard.press("Shift");
      assert.equal(await cue.isVisible(), true, "a modifier alone must not leave the title");
    }
    if (scenario.key) await page.keyboard.press(scenario.key);
    else await page.mouse.click(100, 100);
    await page.getByRole("button", { name: "Enter the demo", exact: true }).waitFor({ timeout: 10000 });
    assert.equal(await page.getByRole("checkbox").count(), 0, "title entry must not activate the next screen");
    console.log(`PASS title entry: ${scenario.label}`);
    await page.close();
  }
  await context.close();
}
let active;
try {
  await ready();
  await mkdir(".probes/controller-menus", { recursive: true });
  browser = await chromium.launch({ headless: true, channel: process.env.CONTROLS_BROWSER_CHANNEL || "chromium" });
  await titleInputs();
  assert.deepEqual(errors, []);
  if (!process.argv.includes("--title-only")) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, reducedMotion: "reduce" });
  const page = active = await newPage(context);
  const enter = page.getByRole("button", { name: /tap to enter the sewer/i });
  await enter.waitFor({ timeout: 90000 });
  await raw(page, { held: [0] }); // first browser report can contain the activation press
  assert.equal(await enter.evaluate(el => el === document.activeElement), true);
  assert.equal(await enter.isVisible(), true, "initial held button must focus without selecting");
  await frames(page);
  assert.equal(await enter.isVisible(), true, "held activation must not repeat a select");
  await raw(page);
  await press(page, 0);
  const demo = page.getByRole("button", { name: "Enter the demo", exact: true });
  await demo.waitFor();
  await choose(page, demo);
  const age = page.getByRole("checkbox").nth(0);
  const risk = page.getByRole("checkbox").nth(1);
  const transactions = page.getByRole("checkbox").nth(2);
  const agree = page.getByRole("button", { name: /Agree.*Enter RatPool/i });
  await age.waitFor();
  await page.getByText("Test USDC stakes. Top 7 players get paid.", { exact: true }).waitFor();
  assert.equal(await age.getAttribute("aria-checked"), "false", "controller must not auto-accept consent");
  await choose(page, age);
  await press(page, 13);
  assert.equal(await risk.evaluate(el => el === document.activeElement), true, "D-pad down moves between checkboxes");
  await press(page, 0);
  assert.equal(await agree.isEnabled(), false, "transactions require explicit consent");
  await choose(page, transactions);
  await choose(page, agree);
  await choose(page, page.getByRole("button", { name: /Sewer Arena/i }));
  await choose(page, page.getByRole("button", { name: /Create Your Rat/i }));
  const name = page.getByRole("textbox", { name: "Rat name", exact: true });
  await name.waitFor();
  await choose(page, name);
  const keyboard = page.getByRole("dialog", { name: "Rat name", exact: true });
  await keyboard.waitFor();
  await choose(page, keyboard.getByRole("button", { name: "Type a", exact: true }));
  await choose(page, keyboard.getByRole("button", { name: "Type b", exact: true }));
  await choose(page, keyboard.getByRole("button", { name: "Type c", exact: true }));
  await choose(page, keyboard.getByRole("button", { name: "Done typing", exact: true }));
  await keyboard.waitFor({ state: "hidden" });
  assert.equal(await name.inputValue(), "abc", "controller keyboard must update the real character form");
  await choose(page, page.getByRole("button", { name: "Lock In Rat", exact: true }));
  await choose(page, page.getByRole("button", { name: "Lock It In", exact: true }));
  await choose(page, page.getByRole("button", { name: "Skip", exact: true }));
  const settings = page.getByRole("button", { name: /Settings/i }).first();
  await choose(page, settings);
  const volume = page.getByRole("slider", { name: "Effects volume", exact: true });
  await volume.waitFor();
  await focusPad(page, volume);
  const before = Number(await volume.inputValue());
  await press(page, 15);
  assert.ok(Number(await volume.inputValue()) > before, "D-pad right adjusts a real settings slider");
  await press(page, 1);
  await page.getByRole("button", { name: "Free Play", exact: true }).waitFor();
  console.log("PASS controller-only landing, demo consent, arena choice, character text entry, menus, sliders and Back");
  await page.screenshot({ path: ".probes/controller-menus/hub.png" });

  await page.evaluate(() => { window.testPads = []; });
  await frames(page);
  const bluetooth = { id: "Bluetooth test controller" };
  await raw(page, bluetooth);
  await press(page, 0, bluetooth);
  await choose(page, page.getByRole("button", { name: /Settings/i }).first(), bluetooth);
  await volume.waitFor();
  await press(page, 1, bluetooth);
  await page.getByRole("button", { name: /Free Play/i }).waitFor();
  console.log("PASS browser-standard USB and Bluetooth device reports use the same menu path");

  if (process.argv.includes("--public-menu-only")) {
    assert.deepEqual(errors, []);
    console.log("Public demo controller menu checks passed.");
  } else {
  await choose(page, page.getByRole("button", { name: /Free Play/i }), bluetooth);
  await page.getByRole("button", { name: "Controls guide", exact: true }).waitFor({ timeout: 90000 });
  await page.waitForFunction(() => window.__arena?.startedAt > 0 && !window.__arena.startsAt && !window.__arena.countPending, undefined, { timeout: 90000 });
  await page.evaluate(async () => { window.testInput = (await import('/src/arena/shared.ts')).arenaInput; });
  await raw(page, { ...bluetooth, axes: [.8, 0, 1, 0], held: [7] });
  await page.waitForFunction(() => window.testInput.moveX > .5 && window.testInput.firing);
  assert.equal(await page.locator('[data-controller-focus]').count(), 0, "menu focus must not remain over live gameplay");
  await press(page, 9, bluetooth);
  await page.getByRole("button", { name: "Keep Fighting", exact: true }).waitFor();
  await choose(page, page.getByRole("button", { name: "Quit Game", exact: true }), bluetooth);
  await page.getByRole("button", { name: /Free Play/i }).waitFor();
  console.log("PASS menu-to-gameplay handoff, controller quit dialog selection, and return to menu");

  // A generic pad with swapped face buttons, inverted axes, analog triggers
  // and a hat axis is calibrated through the actual guided setup UI.
  const genericContext = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const generic = active = await newPage(genericContext, "settings");
  const base = { id: "Generic USB / Bluetooth pad", mapping: "", axes: [0, 0, 0, 0, -1, -1, 0] };
  await raw(generic, base);
  await generic.getByRole("button", { name: "Controller setup / test", exact: true }).click();
  const setup = generic.getByRole("dialog", { name: "Controller setup", exact: true });
  await setup.waitFor();
  await setup.getByRole("button", { name: "Start guided setup", exact: true }).click();
  const captures = [
    { axis: 2, value: -1 }, { axis: 0, value: 1 }, { axis: 3, value: 1 }, { axis: 1, value: -1 },
    ...[2, 3, 0, 1, 4, 5].map(button => ({ button })),
    { axis: 4, value: 1 }, { axis: 5, value: 1 }, { button: 8 }, { button: 9 },
    { axis: 6, value: -1 }, { axis: 6, value: 1 }, { axis: 6, value: -.5 }, { axis: 6, value: .5 },
  ];
  for (let i = 0; i < captures.length; i++) {
    await setup.getByText(`Step ${i + 1} of ${captures.length}`, { exact: true }).waitFor();
    await raw(generic, base);
    const capture = captures[i];
    const axes = [...base.axes];
    if (capture.axis !== undefined) axes[capture.axis] = capture.value;
    await raw(generic, { ...base, axes, held: capture.button === undefined ? [] : [capture.button] });
    await raw(generic, base);
  }
  await setup.getByRole("button", { name: "Save controller layout", exact: true }).click();
  await setup.getByRole("button", { name: "Close controller setup", exact: true }).click();
  assert.ok(await generic.evaluate(() => localStorage.getItem('ratpool.controllerProfiles')?.includes('Generic USB / Bluetooth pad')));
  await raw(generic, { ...base, axes: [0, 0, -1, 1, -1, 1, -.5], held: [2] });
  const mapped = await generic.evaluate(async () => {
    const pad = (await import('/src/input/gamepads.ts')).mappedGamepads()[0];
    return { axes: pad.axes, south: pad.buttons[0].pressed, fire: pad.buttons[7].pressed, left: pad.buttons[14].pressed, up: pad.buttons[12].pressed };
  });
  assert.deepEqual({ ...mapped, axes: mapped.axes.map(v => v || 0) }, { axes: [1, 0, 1, 0], south: true, fire: true, left: true, up: false });
  await raw(generic, base);
  await generic.reload({ waitUntil: "domcontentloaded" });
  await raw(generic, base);
  await generic.getByText(/Connected: Generic USB \/ Bluetooth pad.*custom layout/).waitFor();
  await raw(generic, base);
  await press(generic, 2, base); // custom A
  await press(generic, 3, base); // custom B
  const create = generic.getByRole("button", { name: /Create Your Rat/i });
  await create.waitFor();
  await frames(generic);
  assert.equal(await create.evaluate(el => el === document.activeElement), true, "new-player menu must focus Create Your Rat, not Disconnect");
  console.log("PASS guided generic mapping, hat D-pad, analog triggers, persistence and custom Back navigation");
  await generic.screenshot({ path: ".probes/controller-menus/generic.png" });
  await create.click();
  await generic.getByRole("textbox", { name: "Rat name", exact: true }).fill("Custom Pad");
  await generic.getByRole("button", { name: "Lock In Rat", exact: true }).click();
  await generic.getByRole("button", { name: "Lock It In", exact: true }).click();
  await generic.getByRole("button", { name: "Skip", exact: true }).click();
  await generic.getByRole("button", { name: /Free Play/i }).click();
  await generic.waitForFunction(() => window.__arena?.startedAt > 0 && !window.__arena.startsAt && !window.__arena.countPending, undefined, { timeout: 90000 });
  await generic.evaluate(async () => { window.testInput = (await import('/src/arena/shared.ts')).arenaInput; });
  await raw(generic, base);
  await raw(generic, { ...base, axes: [0, 0, -.9, 1, -1, 1, 0] });
  await generic.waitForFunction(() => window.testInput.moveX > .5 && window.testInput.firing);
  await press(generic, 9, base);
  await generic.getByRole("button", { name: "Keep Fighting", exact: true }).waitFor();
  await press(generic, 3, base);
  await generic.getByRole("button", { name: "Keep Fighting", exact: true }).waitFor({ state: "hidden" });
  console.log("PASS calibrated non-standard pad controls actual gameplay and in-match Back");
  assert.deepEqual(errors, []);
  console.log("All controller menu checks passed.");
  }
  }
} catch (error) {
  if (active && !active.isClosed()) {
    console.error((await active.locator('body').innerText()).slice(0, 1800));
    await active.screenshot({ path: ".probes/controller-menus/failure.png" });
  }
  throw error;
} finally { await browser?.close(); server?.kill(); }
