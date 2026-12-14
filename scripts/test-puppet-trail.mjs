// How another player's rat looks on a phone, the old way and the new
// (src/arena/puppetTrail.ts), over simulated connections. A rat runs back and
// forth and jumps; its game sends 15 reports a second over one connection
// (in order); the room bundles them every 33 ms; the phone draws 60 frames a
// second. Counted per run, what a player sees:
//   jumps    a frame where the rat moves further than it can (over 30 px)
//   blinks   a frame where it moves further than 60 px: a teleport
//   stops    a frame where it stands still although it was really running
//   wobbles  a change of direction the real rat never made
//   uneven   how much its step changes from one frame to the next (px, mean)
//   behind   how far behind the real rat it is drawn (px, mean): the price
//   node --experimental-strip-types scripts/test-puppet-trail.mjs
import { PuppetTrail } from "../src/arena/puppetTrail.ts";

const SPEED = 760;
const FRAME = 1000 / 60;
const SEND = 1000 / 20; // STATE_HZ
const SECONDS = 30;
const LEG = 1500;

/** The real rat at its own game's time g (ms). */
function truth(g) {
  const n = Math.floor(g / LEG);
  const into = g - n * LEG;
  const dir = n % 2 === 0 ? 1 : -1;
  const x0 = n % 2 === 0 ? 0 : (SPEED * LEG) / 1000;
  const ph = (g % 2000) / 2000;
  return {
    x: x0 + (dir * SPEED * into) / 1000,
    y: ph < 0.5 ? -Math.sin(ph * 2 * Math.PI) * 220 : 0,
    vx: dir * SPEED,
    vy: ph < 0.5 ? -Math.cos(ph * 2 * Math.PI) * 220 * Math.PI : 0,
  };
}

let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

/**
 * The sender's game time at real time t: it stands still while its phone
 * freezes (2 s in every 6, from 3 s on) when that is the case being run.
 */
function gameTime(kind, t) {
  if (kind !== "sender freezes") return t;
  let lost = 0;
  for (let s = 3000; s < t; s += 6000) lost += Math.min(2000, t - s);
  return t - lost;
}

/**
 * Each report's way to the phone, in two legs, as it really goes: the sender
 * to the room, where a flush every 33 ms passes on only the newest report of
 * each rat (room.ts pendingStates), then the room to the phone. Each leg is one
 * connection, in order. "stalls (sender)" holds up the first leg, so the room
 * drops all but the newest of the bunch; "stalls (phone)" holds up the second,
 * so the phone gets the room's flushes in a burst.
 */
function network(kind) {
  const atRoom = [];
  let prev = 0;
  for (let t = 0; t < SECONDS * 1000; t += SEND) {
    const frozen = kind === "sender freezes" && t >= 3000 && (t - 3000) % 6000 < 2000;
    if (frozen) continue;
    let up = 30 + rnd() * 10;
    if (kind === "mobile") up = 30 + rnd() * 70;
    if (kind === "stalls (sender)" && t % 2000 < 400) up += 400 - (t % 2000);
    const at = Math.max(prev, t + up);
    prev = at;
    atRoom.push({ sent: t, g: gameTime(kind, t), at });
  }
  const out = [];
  let i = 0, last = null, prevDown = 0;
  for (let flush = 33; flush < SECONDS * 1000 + 1000; flush += 33) {
    let newest = null;
    while (i < atRoom.length && atRoom[i].at <= flush) newest = atRoom[i++];
    if (!newest || newest === last) continue;
    last = newest;
    let down = 30 + rnd() * 10;
    if (kind === "mobile") down = 30 + rnd() * 70;
    if (kind === "stalls (phone)" && flush % 2000 < 400) down += 400 - (flush % 2000);
    const at = Math.max(prevDown, flush + down);
    prevDown = at;
    out.push({ sent: newest.sent, g: newest.g, at });
  }
  return out;
}

function oldWay(arrivals) {
  // applyPuppet as it was, in effect.
  let w = null, x = null, y = null, i = 0;
  const out = [];
  for (let now = 0; now < SECONDS * 1000; now += FRAME) {
    while (i < arrivals.length && arrivals[i].at <= now) {
      w = { ...truth(arrivals[i].g), at: arrivals[i].at };
      if (x === null) (x = w.x), (y = w.y);
      i++;
    }
    if (!w) continue;
    const dt = FRAME / 1000;
    const since = (now - w.at) / 1000;
    const age = since > 0.3 ? 0 : Math.min(0.12, since);
    const tx = w.x + w.vx * age, ty = w.y + w.vy * age;
    const k = Math.min(1, 14 * dt);
    const far = Math.hypot(tx - x, ty - y) > 260;
    x = far ? tx : x + (tx - x) * k;
    y = far ? ty : y + (ty - y) * k;
    out.push({ now, x, y });
  }
  return out;
}

function newWay(arrivals, withClock) {
  const trail = new PuppetTrail();
  let i = 0;
  const out = [];
  for (let now = 0; now < SECONDS * 1000; now += FRAME) {
    while (i < arrivals.length && arrivals[i].at <= now) {
      const a = arrivals[i];
      // The sender's clock runs on its own: a large offset, as two phones have.
      trail.push({ ...truth(a.g), grounded: false }, a.at, withClock ? a.sent + 987654 : undefined);
      i++;
    }
    const p = trail.draw(now, FRAME / 1000);
    if (p) out.push({ now, x: p.x, y: p.y });
  }
  return out;
}

function score(kind, frames) {
  let jumps = 0, blinks = 0, stops = 0, turns = 0, uneven = 0, behind = 0, n = 0, lastSign = 0, lastStep = null;
  for (let j = 1; j < frames.length; j++) {
    const a = frames[j - 1], b = frames[j];
    const dx = b.x - a.x, dy = b.y - a.y;
    const step = Math.hypot(dx, dy);
    // Really running over the last 300 ms (and not frozen): a stop shows.
    const g0 = gameTime(kind, b.now - 300), g1 = gameTime(kind, b.now);
    const running = g1 - g0 > 250;
    if (step > 30) jumps++;
    if (step > 60) blinks++;
    if (running && step < 0.5) stops++;
    if (Math.abs(dx) > 1) {
      const s = Math.sign(dx);
      if (lastSign && s !== lastSign) turns++;
      lastSign = s;
    }
    if (lastStep !== null) uneven += Math.abs(step - lastStep);
    lastStep = step;
    const tr = truth(gameTime(kind, b.now));
    behind += Math.hypot(tr.x - b.x, tr.y - b.y);
    n++;
  }
  const realTurns = Math.floor(gameTime(kind, SECONDS * 1000) / LEG);
  return { jumps, blinks, stops, wobbles: Math.max(0, turns - realTurns), uneven: +(uneven / n).toFixed(2), behind: Math.round(behind / n) };
}

const kinds = ["steady", "mobile", "stalls (sender)", "stalls (phone)", "sender freezes"];
console.log(`${Math.round((SECONDS * 1000) / FRAME)} frames per run`);
console.log("network          way         jumps  blinks  stops  wobbles  uneven  behind");
let worse = 0;
for (const kind of kinds) {
  seed = 7;
  const arrivals = network(kind);
  const o = score(kind, oldWay(arrivals));
  const n = score(kind, newWay(arrivals, true));
  const nc = score(kind, newWay(arrivals, false));
  const row = (way, r) =>
    console.log(`${kind.padEnd(16)} ${way.padEnd(11)} ${String(r.jumps).padStart(5)}  ${String(r.blinks).padStart(6)}  ${String(r.stops).padStart(5)}  ${String(r.wobbles).padStart(7)}  ${String(r.uneven).padStart(6)}  ${String(r.behind).padStart(6)}`);
  row("old", o);
  row("new", n);
  row("new, no ts", nc);
  if (n.blinks > o.blinks || n.wobbles > o.wobbles || n.uneven > o.uneven) worse++;
}
// Two cases on their own: a long stall on the way to the phone is not a new
// clock, and a sender whose game reloads mid-match is followed again at once.
function run(reports) {
  const trail = new PuppetTrail();
  let i = 0, kept = 0, maxStep = 0, prev = null, lastAt = 0;
  for (let now = 0; now < 12000; now += FRAME) {
    while (i < reports.length && reports[i].at <= now) {
      const r = reports[i++];
      trail.push({ x: r.x, y: 0, vx: SPEED, vy: 0, grounded: true }, r.at, r.ts);
    }
    const p = trail.draw(now, FRAME / 1000);
    if (p && prev && now > 1000) maxStep = Math.max(maxStep, Math.abs(p.x - prev.x));
    if (p) prev = p;
    lastAt = now;
  }
  return { maxStep, end: prev?.x ?? 0, last: reports[reports.length - 1].x, lastAt };
}
const steady = [];
for (let t = 0; t < 11000; t += SEND) {
  // 2.5 s held on the way to the phone from 4 s, then let through together.
  const at = t >= 4000 && t < 6500 ? 6500 + 40 : t + 60;
  steady.push({ x: (SPEED * t) / 1000, ts: 5000 + t, at });
}
const stall = run(steady);
const reload = [];
for (let t = 0; t < 11000; t += SEND) reload.push({ x: (SPEED * t) / 1000, ts: t < 5000 ? 900000 + t : t - 5000, at: t + 60 });
const back = run(reload);
console.log(`long stall: biggest step ${Math.round(stall.maxStep)} px, ends ${Math.round(stall.last - stall.end)} px behind`);
console.log(`sender reload: biggest step ${Math.round(back.maxStep)} px, ends ${Math.round(back.last - back.end)} px behind`);
if (stall.last - stall.end > 400) worse++, console.log("FAIL: a long stall left the rat stranded");
if (back.last - back.end > 400 || back.maxStep > 60) worse++, console.log("FAIL: a reloaded sender is not followed");
if (worse) {
  console.log(`FAIL: the new way is choppier somewhere on ${worse} network(s)`);
  process.exit(1);
}
console.log("ok");
