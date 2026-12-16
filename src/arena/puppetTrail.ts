/**
 * Where another player's rat should be drawn, from the reports its game sends
 * (owner, 2026-10-14: "it's skipping and lagging").
 *
 * The rat is shown a little in the past, between two places it really was,
 * so reports that arrive late or bunched together never show as a stop, a
 * slide back or a jump. Each report carries its sender's clock (ts), so a
 * bunch is spread back out over the time it was sent in; reports without one
 * (an older app) are timed by when they arrived.
 *
 * How far in the past follows the connection: a late report raises it at
 * once, and it eases back down over the next seconds of steady arrivals. The
 * picture's own clock never jumps: it runs a little faster to catch up after a
 * silence (the missed stretch played up to 1.4 times as fast rather than
 * skipped) and a
 * little slower when it is too close. When reports stop, the rat runs on
 * briefly at its last speed, then waits; it never runs backwards.
 *
 * Plain numbers in, plain numbers out: tested on its own
 * (scripts/test-puppet-trail.mjs).
 */

export interface TrailPoint {
  x: number;
  y: number;
  vx: number;
  vy: number;
  grounded: boolean;
}

interface Sample extends TrailPoint {
  /** On this phone's clock, ms. */
  t: number;
}

/** Stable links need about one send interval. Jitter adds its own margin. */
const MIN_DELAY = 50;
/**
 * Longest: past this the rat is too far behind to aim at fairly, and a shot
 * from where it really was lands on a player who has not seen it come
 * (tester session, 2026-10-18). It was 320.
 */
const MAX_DELAY = 220;
/** How quickly a raised delay comes back down once reports arrive evenly, ms per s. */
const SETTLE = 40;
/** How far past the last report the rat may run on at its last speed. */
const RUN_ON_MS = 200;
/** A report claiming to be older than this, against when it arrived, is timed as late as this. */
const MAX_SKEW_MS = 400;
/** Further behind than this (a long silence), the picture starts again from now. */
const RESTART_MS = 1500;
/** A sender's clock going back this far is a new clock: its game reloaded. */
const CLOCK_BACK_MS = 1000;
/** Or leaping this far beyond the time between arrivals: another game's clock. */
const CLOCK_LEAP_MS = 10_000;
/** Samples kept: about two seconds at fifteen a second. */
const KEEP = 32;
/** A correction this large is a respawn or a long silence: shown at once. */
const SNAP = 400;
/** How quickly a correction fades in, s. */
const EASE = 0.1;

export class PuppetTrail {
  private samples: Sample[] = [];
  /** Sender's clock to ours: the smallest arrival-minus-sent seen, crept up slowly. */
  private offset: number | null = null;
  private offsetAt = 0;
  /** The worst lateness lately, ms: sets the delay, and eases down. */
  private peak = 0;
  private peakAt = 0;
  private lastAt = 0;
  /** The sender's clock on its last report. */
  private lastTs: number | null = null;
  /** The picture's own clock, ms on this phone's clock. */
  private r: number | null = null;
  /** The last point drawn from the trail, and the correction still fading. */
  private prev: TrailPoint | null = null;
  private ex = 0;
  private ey = 0;

  /** A report, as it arrived (now: this phone's clock, ms). */
  push(p: TrailPoint, now: number, ts?: number): void {
    let t = now;
    let late = 0;
    if (typeof ts === "number" && Number.isFinite(ts)) {
      // A reloaded game starts its clock again: held against the old one,
      // every report was thrown out or timed far too late for the rest of the
      // match. Told by the clock itself going back or leaping, never by a
      // report arriving late (a long stall is not a new clock).
      if (this.lastTs !== null && (ts < this.lastTs - CLOCK_BACK_MS || ts - this.lastTs > now - this.lastAt + CLOCK_LEAP_MS)) {
        this.newSender();
        this.samples = [];
        this.r = null;
      }
      this.lastTs = ts;
      const gap = now - ts;
      // The fastest a report has come through is the clock difference; it
      // may only creep later (a slower route since), 1 ms a second.
      if (this.offset === null || gap < this.offset) this.offset = gap;
      else this.offset = Math.min(gap, this.offset + (now - this.offsetAt) / 1000);
      this.offsetAt = now;
      late = gap - this.offset;
      // Never later than it arrived, never older than a skew a lying clock could buy.
      t = Math.min(now, Math.max(now - MAX_SKEW_MS, ts + this.offset));
    } else if (this.lastAt) {
      // No clock: the gaps between arrivals stand in for it (an older app sends 15 a second).
      late = Math.max(0, now - this.lastAt - 1000 / 15);
    }
    this.lastAt = now;
    this.notePeak(late, now);
    const last = this.samples[this.samples.length - 1];
    // Out of order, or a repeat: the newer one is already here.
    if (last && t <= last.t) return;
    this.samples.push({ ...p, t });
    if (this.samples.length > KEEP) this.samples.shift();
  }

  private notePeak(late: number, now: number): void {
    const eased = Math.max(0, this.peak - (SETTLE * (now - this.peakAt)) / 1000);
    this.peak = Math.max(eased, Math.min(late, MAX_DELAY));
    this.peakAt = now;
  }

  /**
   * Another game sends this rat's reports now (it changed hands): its clock
   * and its connection are not the last one's. Where the rat is drawn stays.
   */
  newSender(): void {
    this.offset = null;
    this.peak = 0;
    this.lastTs = null;
    this.lastAt = 0;
  }

  /** Start the trail again from one point: a respawn, or the rat changing hands. */
  reset(p?: TrailPoint, now?: number): void {
    this.samples = p && now !== undefined ? [{ ...p, t: now }] : [];
    this.r = null;
    this.prev = null;
    this.ex = this.ey = 0;
  }

  get empty(): boolean {
    return this.samples.length === 0;
  }

  /** The delay the picture aims for now, ms. */
  private target(now: number): number {
    const eased = Math.max(0, this.peak - (SETTLE * (now - this.peakAt)) / 1000);
    // Recover the original margin during a stall. Speed up steady links
    // without asking the renderer to guess through a long gap.
    return Math.min(MAX_DELAY, MIN_DELAY + eased + Math.min(20, Math.max(0, eased - 75) * 0.5));
  }

  /** Where the trail puts the rat at this moment (now: this phone's clock, ms; dt: s). */
  at(now: number, dt: number): TrailPoint | null {
    const s = this.samples;
    if (!s.length) return null;
    const newest = s[s.length - 1];
    const want = this.target(now);
    if (this.r === null || now - this.r > RESTART_MS) this.r = Math.max(s[0].t, now - want);
    else {
      // Faster when too far behind, slower when too close: never a jump.
      const off = now - this.r - want;
      const rate = 1 + Math.max(-0.4, Math.min(0.4, off / 300));
      this.r += dt * 1000 * rate;
    }
    // Not past the last report by more than the run-on: the clock waits there.
    this.r = Math.min(this.r, newest.t + RUN_ON_MS, now);
    const r = this.r;
    if (r <= s[0].t) return { ...s[0] };
    for (let i = s.length - 1; i > 0; i--) {
      const a = s[i - 1];
      const b = s[i];
      if (r >= a.t && r <= b.t) {
        const span = b.t - a.t;
        const k = span > 0 ? (r - a.t) / span : 1;
        return {
          x: a.x + (b.x - a.x) * k,
          y: a.y + (b.y - a.y) * k,
          vx: a.vx + (b.vx - a.vx) * k,
          vy: a.vy + (b.vy - a.vy) * k,
          grounded: k < 0.5 ? a.grounded : b.grounded,
        };
      }
    }
    // Past the newest report: on at its speed for a moment, then wait there.
    const run = (r - newest.t) / 1000;
    const still = r - newest.t >= RUN_ON_MS;
    return {
      x: newest.x + newest.vx * run,
      y: newest.y + newest.vy * run,
      vx: still ? 0 : newest.vx,
      vy: still ? 0 : newest.vy,
      grounded: newest.grounded,
    };
  }

  /**
   * Where to draw it: the trail, plus whatever correction is still fading
   * in. The trail can step by more than the rat's own speed (a report landing
   * after the rat ran on past the last one), and that step is eased in over
   * about a tenth of a second instead of shown as a jump.
   */
  draw(now: number, dt: number): TrailPoint | null {
    const p = this.at(now, dt);
    if (!p) return null;
    if (this.prev) {
      const jx = p.x - this.prev.x - p.vx * dt;
      const jy = p.y - this.prev.y - p.vy * dt;
      const j = Math.hypot(jx, jy);
      if (j > SNAP) this.ex = this.ey = 0;
      else if (j > 3) {
        this.ex -= jx;
        this.ey -= jy;
      }
    }
    this.prev = p;
    const fade = Math.exp(-dt / EASE);
    this.ex *= fade;
    this.ey *= fade;
    return { ...p, x: p.x + this.ex, y: p.y + this.ey };
  }
}
