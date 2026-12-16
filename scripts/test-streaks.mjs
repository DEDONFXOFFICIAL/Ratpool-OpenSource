// Exercise the actual room with in-memory seats and the local scene in a disposable demo.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { mkdirSync } from "node:fs";
import { chromium } from "playwright";
import { createServer } from "vite";

const require = createRequire(import.meta.url);
const { build } = createRequire(require.resolve("vite/package.json"))("esbuild");
const dir = ".probes/streaks";
mkdirSync(dir, { recursive: true });
await build({ entryPoints: ["server/src/room.ts"], outfile: dir + "/room.cjs",
  platform: "node", format: "cjs", packages: "external", bundle: true });
const { Room } = require("../" + dir + "/room.cjs");
const seats = Array.from({ length: 16 }, (_, slot) => {
  const inbox = [];
  return { slot, wallet: "test" + slot, score: 0, kills: 0, deaths: 0, inbox,
    ws: { send: text => inbox.push(JSON.parse(text)) } };
});
const room = Object.assign(Object.create(Room.prototype), {
  seats, mode: "pool", env: { REPEAT_KILL_SECONDS: 10 }, repeatKills: new Map(),
  combat: { reasons: {} }, log() {},
});
const [me, rival] = seats;
// State-only decoys cannot enter the combat ledger, even with a direct hit packet.
const observations = [];
room.phase = "live";
room.log = (ev, fields) => observations.push({ ev, ...fields });
me.last = { x: 20, y: 40 };
const nSeats = seats.length;
for (let i = 0; i < 5; i++) {
  const now = 4000 * (i + 1);
  room.presentDecoys(now);
  const snapshot = me.inbox.at(-1);
  assert.equal(snapshot.type, "state");
  assert.equal(snapshot.f.length, nSeats / 2);
  assert.ok(snapshot.f.every(f => f.s >= 40));
  const packet = { a: 0, v: snapshot.f[0].s, d: 100, k: "b" };
  const before = seats.map(s => s.inbox.length);
  room.onHit(me, packet, now + 200);
  room.onHit(me, packet, now + 300);
  room.onHit(rival, packet, now + 400);
  assert.equal(me.aimReview.total, i + 1);
  assert.deepEqual(seats.map(s => s.inbox.length), before);
  assert.equal(observations.filter(l => l.ev === "aim-review").length, i === 4 ? 1 : 0);
}
assert.equal(seats.length, nSeats);
assert.equal(me.kills, 0);
assert.equal(me.score, 0);
assert.equal(me.streak, undefined);
assert.equal(rival.aimReview, undefined);
room.onHit(me, { a: 0, v: 1, d: 100 }, 20400); // real seat with no position
assert.equal(rival.dead, undefined);
assert.equal(rival.hp, undefined);
await build({ entryPoints: ["src/arena/aimReview.ts"], outfile: dir + "/review.cjs",
  platform: "node", format: "cjs", bundle: true });
const { aimedAtDecoy, recordAim } = require("../" + dir + "/review.cjs");
const field = { since: 100000, points: [{x: 200, y: 200}] };
const aim = (a, enemies = []) => aimedAtDecoy(field, {x:0,y:0}, a, 500, () => enemies);
assert.ok(aim(Math.PI/4));
assert.ok(!aim(0));
assert.ok(!aim(Math.PI/4, [{x:275,y:270}]));
assert.equal(recordAim(me.aimReview, field, 100500).times.length, 1);
// A directional match does not require a client to send a hit claim.
room.decoys = { since: Date.now() - 500, points: [{ x: 300, y: 300 }] };
room.env.COMBAT_CHECKS = "off";
const beforeAim = me.inbox.length;
room.onEvent(me, { k: "fire", s: 0, w: 0, x: 100, y: 100, px: 100, py: 100, a: [Math.PI / 4], id: 1 });
assert.equal(observations.at(-1).source, "direction");
assert.equal(me.inbox.length, beforeAim);
assert.equal(me.score, 0);
assert.equal(me.kills, 0);
assert.equal(me.streak, undefined);
console.log("PASS decoys, deduplication, review-only logs, no hidden bodies or credit");
const windowMs = 4000;
let total = 0;
let now = 0;
for (let n = 1; n <= 12; n++) {
  now += windowMs - 1;
  room.kill(seats[n + 1], me, now);
  total += 10 + Math.min(4, n - 1);
  assert.equal(me.score, total);
  assert.deepEqual(me.inbox.at(-1).streak, { count: n, expiresAt: now + windowMs });
  assert.ok(seats.slice(1).every(s => !s.inbox.at(-1).streak));
  if (n === 2) room.kill(seats[15], rival, now);
}
assert.equal(rival.score, 10);
const deadline = now + windowMs;
room.kill(seats[13], me, deadline - 1); // repeated victim, no credit or timer refresh
assert.equal(me.inbox.at(-1).streak, undefined);
assert.equal(me.streak.expiresAt, deadline);
room.kill(seats[14], me, deadline);
assert.equal(me.streak.count, 1);
assert.equal(me.score, total + 10);
room.kill(me, me, deadline + 100);
assert.equal(me.streak, undefined);
assert.equal(me.score, total + 10);
assert.equal(me.kills, 13);
assert.equal(me.inbox.at(-1).streak, undefined);
// A death inside the window breaks only the victim's streak, even with a fast respawn.
me.dead = false;
const back = me.respawnAt;
room.kill(rival, me, back);
assert.equal(me.streak.count, 1);
seats[2].dead = false;
room.kill(seats[2], me, back + 50);
assert.equal(me.streak.count, 2);
const earned = me.score;
seats[3].dead = false;
room.kill(me, seats[3], back + 100);
assert.equal(me.streak, undefined);
assert.equal(me.score, earned);
assert.equal(seats[3].streak.count, 1);
assert.ok(me.respawnAt < back + 50 + windowMs);
me.dead = false;
seats[4].dead = false;
room.kill(seats[4], me, me.respawnAt);
assert.equal(me.streak.count, 1);
assert.equal(me.score, earned + 10);
console.log("PASS room credit, four-second cutoff, death resets, cap, repeats and private messages");

process.env.VITE_CHAIN = "off";
process.env.VITE_BASE = "/";
const server = await createServer({ server: { host: "127.0.0.1", port: 4216, strictPort: true, hmr: false } });
let browser;
try {
  await server.listen();
  browser = await chromium.launch({ channel: "chromium", args: ["--autoplay-policy=no-user-gesture-required"] });
  for (const touch of [false, true]) {
    const page = await browser.newPage({ viewport: touch ? {width: 844, height: 390} : {width: 1280, height: 720},
      hasTouch: touch, isMobile: touch, reducedMotion: "reduce" });
    const errors = [];
    page.on("pageerror", e => errors.push(e.message));
    await page.addInitScript(() => localStorage.setItem("ratpool.settings", JSON.stringify({ quality: "low" })));
    await page.goto("http://127.0.0.1:4216/?screen=arena&mode=free", { waitUntil: "domcontentloaded", timeout: 240000 });
    await page.waitForFunction(() => window.__arena?.fighters?.length > 16, undefined, { timeout: 180000 });
    const result = await page.evaluate(async () => {
      const scene = window.__arena;
      scene.frozen = true;
      scene.countText?.setVisible(false);
      scene.countSub?.setVisible(false);
      const { sfx, streakTitle: titleForKill } = await import("/src/audio/sfx.ts");
      const { music } = await import("/src/audio/music.ts");
      const expected = ["Double Kill", "Triple Kill", "Epic Kill", "Monstrous", "Supreme",
        "Rampage", "Unstoppable", "Legendary", "Oh my God!"];
      expected.forEach((label, i) => {
        if (titleForKill(i + 2) !== label) throw Error("Incorrect streak label " + (i + 2));
      });
      if (titleForKill(12) !== "Oh my God!") throw Error("Final call must stay singular after ten");
      sfx.unlock();
      await sfx.loadSamples();
      const clips = [...sfx.samples.keys()].filter(k => k.startsWith('announcer/'));
      if (clips.length !== 10) throw Error('Expected exactly one recording per call');
      const fuel = scene.textures.get("pu_fuel").getSourceImage();
      const icon = document.querySelector('img[src$="jet-fuel.png"]');
      await icon.decode();
      const canvas = document.createElement("canvas");
      const ctx = canvas.getContext("2d");
      const pixels = image => {
        ctx.clearRect(0, 0, 32, 32);
        ctx.drawImage(image, 0, 0, 32, 32);
        return canvas.toDataURL();
      };
      if (pixels(fuel) !== pixels(icon)) throw Error("Fuel pickup must use the same jerry can");
      const [p, bot, ...others] = scene.fighters;
      if (p.dead || p.kills || bot.kills) throw Error("Arena fixture started late");
      const { hudStore: hud, WEAPONS: guns } = await import("/src/arena/shared.ts");
      const clock = [scene.matchSeconds, scene.startedAt];
      scene.matchSeconds = 180;
      scene.startedAt = scene.time.now + 5000;
      scene.updateHud(scene.time.now);
      if (hud.timeLeft !== 180) throw Error("Pregame clock must hold at three minutes");
      scene.updateHud(scene.startedAt + 1000);
      if (hud.timeLeft !== 179) throw Error("Match clock failed to start");
      [scene.matchSeconds, scene.startedAt] = clock;
      const old = p.weaponIndex;
      for (const [i, def] of guns.entries()) {
        if (def.kind === "MELEE" || !def.reserve) continue;
        p.weaponIndex = i;
        p.mags[i] = 0;
        p.reserves[i] = 1;
        scene.updateWeapon(p, 1000);
        const end = p.reloadEndsAt;
        if (!p.reloading || end <= 1000) throw Error("No automatic reload " + i);
        scene.updateWeapon(p, end);
        if (p.mags[i] !== 1 || p.reserves[i] || p.reloading) throw Error("Reserve accounting " + i);
        p.mags[i] = 0;
        scene.updateWeapon(p, end + 1);
        if (p.reloading || p.mags[i] || p.reserves[i]) throw Error("Invented ammo " + i);
        p.mags[i] = def.magazine;
        p.reserves[i] = def.reserve;
      }
      p.weaponIndex = old;
      const pickup = kind => scene.onPickup(p.sprite, {
        visible: true, active: true, disableBody() {},
        getData: name => name === "kind" ? kind : undefined,
      });
      p.fuel = 1;
      pickup("fuel");
      if (p.fuel !== p.fuelMax) throw Error("Partial fuel refill");
      p.mags[old] = p.reserves[old] = 0;
      pickup("weapon");
      if (p.mags[old] !== guns[old].magazine || p.reserves[old] !== guns[old].reserve ||
          hud.killFeed.length || p.kills || p.score || hud.tip?.text !== "Ammo replenished")
        throw Error("Ammo pickup leaked into kill feed or failed to replenish");
      hud.tip = undefined;
      // Keep this short-lived meter visible while slower machines capture a frame.
      // The scene is already frozen. Advance the same monotonic clock explicitly.
      const start = Math.floor(performance.now());
      window.testElapsed = 0;
      performance.now = () => start + window.testElapsed;
      const calls = [];
      for (let i = 0; i < 12; i++) {
        if (i === 11) window.testElapsed = 3999;
        scene.kill(others[i], p);
        const buf = sfx.announcement?.source.buffer;
        calls.push(buf ? [...sfx.samples].find(([, b]) => b === buf)?.[0] : null);
      }
      window.testElapsed += 600;
      scene.updateHud(scene.time.now);
      const voice = sfx.announcement;
      scene.kill(others[12], bot);
      scene.kill(others[13], bot);
      return { score: p.score, calls, bot: bot.score, privateVoice: sfx.announcement === voice,
        ducked: music.ducked, music: music.track, playing: music.ctx.state };
    });
    assert.deepEqual(result, { score: 158, calls: [null, ...[2,3,4,5,6,7,8,9,10,10,10].map(n => "announcer/" + n)],
      bot: 21, privateVoice: true, ducked: true, music: "yards", playing: "running" });
    const meter = page.locator(".hud-streak");
    await meter.waitFor({ timeout: 30000 });
    assert.match(await meter.innerText(), /×12/);
    assert.match(await meter.innerText(), /\+4 bonus/i);
    assert.match(await meter.innerText(), /3\.4s/);
    const health = await page.locator('[data-hud-control="status"]').boundingBox();
    const timer = await page.locator('[data-hud-control="timer"]').boundingBox();
    const streak = await meter.boundingBox();
    assert.ok(health.x + health.width < streak.x && streak.x + streak.width < timer.x,
      "Streak sits between health and timer");
    assert.ok(Math.abs(health.y - streak.y) < 2 && Math.abs(timer.y - streak.y) < 2);
    assert.ok(await page.locator('img[src$="jet-fuel.png"]').evaluate(img => img.naturalWidth > 0));
    await page.screenshot({ path: dir + (touch ? "/phone.png" : "/desktop.png") });
    await page.evaluate(() => { window.testElapsed = 3999 + 4000; });
    await meter.waitFor({ state: "hidden", timeout: 15000 });
    const reset = await page.evaluate(async () => {
      const scene = window.__arena;
      const { sfx } = await import("/src/audio/sfx.ts");
      const { music } = await import("/src/audio/music.ts");
      const [p] = scene.fighters;
      scene.kill(scene.fighters[16], p);
      sfx.setMuted(true);
      sfx.announce(2);
      return [p.score, p.streak.count, !!sfx.announcement, music.ducked];
    });
    assert.deepEqual(reset, [168, 1, false, false]);
    const personal = await page.evaluate(async () => {
      const scene = window.__arena;
      const { sfx, streakTitle } = await import("/src/audio/sfx.ts");
      const { hudStore } = await import("/src/arena/shared.ts");
      const { auditMatch } = await import("/src/state/integrity.ts");
      scene.updateMap();
      const [p, bot] = scene.fighters;
      const decoys = hudStore.map.enemies.filter(e => e.observationOnly).length;
      const report = { ...scene.report(), elapsedMs: 90000, aimReview: {total: 8, peak: 7} };
      const valid = auditMatch(report).ok && !auditMatch({...report,score:9999}).ok;
      const old = bot.hp;
      bot.puppet = true;
      bot.wire = null;
      bot.invulnUntil = 0;
      scene.damage(bot, 900, p);
      const protectedBody = !bot.dead && bot.hp === old;
      bot.puppet = false;
      sfx.setMuted(false);
      scene.kill(bot, bot);
      const privateCue = !sfx.announcement && !hudStore.selfKO;
      p.invulnUntil = 0;
      scene.damage(p, 900, p, false, { k: "s", w: 5, e: 14 });
      scene.updateHud(scene.time.now);
      return [streakTitle(4), valid, decoys, Math.floor(scene.fighters.length / 2), protectedBody, privateCue,
        sfx.announcement?.source.buffer === sfx.samples.get("announcer/self"), p.score, p.kills, p.streak, hudStore.streak];
    });
    assert.deepEqual(personal, ["Epic Kill", true, 20, 20, true, true, true, 168, 13, undefined, undefined]);
    const pop = page.locator(".hud-self-ko");
    await pop.waitFor({ timeout: 10000 });
    await meter.waitFor({ state: "hidden" });
    assert.equal(await pop.innerText(), "SUICIDE!");
    const badge = await pop.boundingBox();
    assert.ok(badge.width >= 90 && badge.x > 0 && badge.x + badge.width < page.viewportSize().width);
    if (touch) {
      const swap = await page.locator('[data-hud-control="swap"]').boundingBox();
      assert.ok(swap.y + swap.height < badge.y);
    }
    await page.screenshot({path: dir + (touch ? "/self-phone.png" : "/self.png")});
    await page.evaluate(async () => {
      const scene = window.__arena;
      const [p] = scene.fighters;
      scene.kill(scene.fighters[20], p); // lingering damage during the respawn countdown
      if (p.streak || p.score !== 178) throw Error("Posthumous kill restarted streak or lost base credit");
      window.testElapsed += 721;
      scene.updateHud(scene.time.now);
      const { sfx } = await import("/src/audio/sfx.ts");
      sfx.setMuted(true);
      scene.respawn(p);
      sfx.setMuted(false);
      scene.kill(scene.fighters[21], p);
      if (p.streak?.count !== 1 || p.score !== 188 || sfx.announcement) throw Error("Streak carried across respawn");
      scene.kill(scene.fighters[22], p);
      if (!sfx.announcement || p.streak.count !== 2) throw Error("No fresh double after respawn");
      scene.kill(p, scene.fighters[23]);
      if (p.streak || sfx.announcement || p.score !== 199) throw Error("Opponent death reset failed");
      scene.respawn(p);
    });
    await pop.waitFor({state:"hidden",timeout:10000});
    const live = await page.evaluate(async () => {
      const scene = window.__arena;
      const { sfx } = await import("/src/audio/sfx.ts");
      const { music } = await import("/src/audio/music.ts");
      sfx.setMuted(false);
      const [p] = scene.fighters;
      scene.net = { toLocal: t => t };
      scene.slotToIdx = new Map(scene.fighters.map((_, i) => [i, i]));
      const { hudStore: hud } = await import("/src/arena/shared.ts");
      const frame = document.querySelector(".hud-hit-frame");
      const beforeHit = p.hp;
      scene.onNet({ type: "hp", s: 0, hp: 25, a: 1, dot: false });
      if (!frame || frame.hidden || frame.dataset.critical !== "true" || hud.hp !== 25)
        throw Error("Damage must be visible in the same turn as the health event");
      scene.onNet({ type: "hp", s: 0, hp: beforeHit, a: 0, dot: false });
      scene.updateHud(scene.time.now);
      const event = { type: "kill", a: 1, v: 17, respawnAt: Date.now() + 2200,
        streak: { count: 2, expiresAt: Date.now() + 4000 } };
      scene.onNet(event);
      const heardRival = !!sfx.announcement;
      scene.onNet({type:"state", from:-1, f:[{s:40,x:p.sprite.x,y:p.sprite.y}]});
      scene.onNet({ ...event, a: 0, v: 40 });
      if (sfx.announcement || scene.fighterBySlot(40)) throw Error("Observation slot became a fighter");
      scene.onNet({ ...event, a: 0, v: 18, streak: undefined });
      const heardUncredited = !!sfx.announcement;
      scene.onNet({ ...event, a: 0, v: 19 });
      const heardDouble = sfx.announcement?.source.buffer === sfx.samples.get("announcer/2") && p.streak?.count === 2;
      scene.onNet({ ...event, a: 0, v: 0, streak: undefined });
      if (sfx.announcement?.source.buffer !== sfx.samples.get("announcer/self")) throw Error("Missing live self KO");
      delete performance.now;
      sfx.background(true);
      scene.net = null;
      return [heardRival, heardUncredited, heardDouble, p.streak, p.score, !!sfx.announcement, music.ducked];
    });
    assert.deepEqual(live, [false, false, true, undefined, 199, false, false]);
    assert.deepEqual(errors, []);
    await page.close();
    console.log("PASS Free Play score, voice selection, mute, music, HUD and expiry", touch ? "phone" : "desktop");
  }
} finally {
  await browser?.close();
  await server.close();
}
