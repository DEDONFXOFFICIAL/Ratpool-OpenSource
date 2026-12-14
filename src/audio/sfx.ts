import { assetUrl } from "@/assetUrl";
import { onBackground } from "./background";

import { music } from "./music";

// Index by credited streak count. The last clip repeats for all higher counts.
const calls = ["", "", "Double Kill", "Triple Kill", "Epic Kill", "Monstrous",
  "Supreme", "Rampage", "Unstoppable", "Legendary", "Oh my God!"];

export function streakTitle(count: number) {
  return calls[Math.min(count, calls.length - 1)];
}

type SfxName =
  | "shot"
  | "smg"
  | "hit"
  | "death"
  | "jump"
  | "jet"
  | "click"
  | "select"
  | "coin"
  | "drop"
  | "lowfuel"
  | "win"
  | "lose"
  | "readybeep"
  | "gobeep";

// Semantic gameplay events routed through the spatial layer (sfx.event).
export type EventName =
  | "weapon.pistol"
  | "weapon.smg"
  | "weapon.rifle"
  | "weapon.shotgun"
  | "weapon.sniper"
  | "weapon.rocket"
  | "weapon.dryfire"
  | "weapon.reload"
  | "weapon.melee"
  | "hit"
  | "explode"
  | "death"
  | "jump"
  | "jet"
  | "footstep"
  | "gas"
  | "lowfuel";

const MUTE_KEY = "ratpool.muted";

/**
 * Sounds playing at once. A forty-rat match fires faster than a budget phone
 * can mix: past this, distant shots are left out first, and past twice this
 * everything positioned away from the player (owner, 2026-10-08: the enemy's
 * guns went quiet partway through a Free Play match on a phone).
 */
const MAX_VOICES = 32;
/** Within this of the listener a sound is never left out for the cap. */
const ALWAYS_HEARD = 240;

class Sfx {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noiseBuf: AudioBuffer | null = null;
  private space: GainNode | null = null; // send into the room tail
  /**
   * Real recordings, keyed by clip name.
   *
   * Empty until they land, and every recorded sound still has its synthesised
   * recipe underneath it. That is not belt-and-braces, it is the difference
   * between a game that is silent on a slow connection and one that is not:
   * the first shot of a match can be fired long before a 30KB file has arrived,
   * and a missing sample must never be a missing sound.
   */
  private samples = new Map<string, AudioBuffer>();
  private sampleLoad: Promise<void> | null = null;
  private announcement?: { source: AudioBufferSourceNode; gain: GainNode };
  private jetGate = 0;
  /** Sources started and not yet ended (MAX_VOICES). */
  private voices = 0;
  private beepGate = 0;
  private stepGate = 0;
  private listenerX = 0;
  private listenerY = 0;
  private listenerHalf = 640;
  muted = false;

  constructor() {
    try {
      this.muted = localStorage.getItem(MUTE_KEY) === "1";
    } catch {
      /* ignore */
    }
  }

  private away = false;
  private resumeAfter = false;

  /** Minimised, no sound at all; back, the effects work again (see music.background). */
  background(hidden: boolean) {
    if (hidden === this.away) return;
    this.away = hidden;
    if (hidden) this.stopAnnouncement();
    if (!this.ctx) return;
    if (hidden) {
      this.resumeAfter = this.ctx.state === "running";
      if (this.resumeAfter) void this.ctx.suspend().catch(() => {});
    } else if (this.resumeAfter) {
      void this.ctx.resume().catch(() => {});
      this.resumeAfter = false;
    }
  }

  /** Call from a user-gesture handler (tap/click) to create/resume audio. */
  unlock() {
    this.ensure();
    if (this.ctx && this.ctx.state === "suspended") {
      this.resumingUntil = performance.now() + 1000;
      this.ctx.resume().catch(() => {});
    }
    void this.loadSamples();
  }

  /**
   * Pull the recorded clips in, once.
   *
   * Fired from unlock() rather than at module load because decodeAudioData needs
   * a context, and a context cannot exist before a gesture. Failures are
   * swallowed on purpose: a clip that does not arrive simply leaves the
   * synthesised version in charge, which is a quieter gun, not a broken game.
   */
  loadSamples(): Promise<void> {
    if (this.sampleLoad) return this.sampleLoad;
    this.ensure();
    const ctx = this.ctx;
    if (!ctx) return Promise.resolve();
    const keys = [
      "w_pistol", "w_smg", "w_rifle", "w_shotgun", "w_sniper", "w_rocket",
      "w_explode", "w_reload", "w_rack", "w_melee", "w_hit", "w_flesh",
    ];
    this.sampleLoad = Promise.all(
      [...keys, "announcer/self", ...calls.slice(2).map((_, i) => `announcer/${i + 2}`)].map(async (k) => {
        try {
          const path = k.startsWith("w_") ? `weapons/${k}` : k;
          const res = await fetch(assetUrl(`assets/audio/${path}.wav${k.startsWith("announcer/") ? "?v=4" : ""}`));
          if (!res.ok) return;
          this.samples.set(k, await ctx.decodeAudioData(await res.arrayBuffer()));
        } catch {
          /* stays synthesised */
        }
      }),
    ).then(() => undefined);
    return this.sampleLoad;
  }

  /**
   * Play a recorded clip, if it has arrived.
   *
   * Returns false when it has not, which is the caller's cue to fall through to
   * the synthesised recipe. `rate` detunes: every shot leaves the barrel a
   * little different, and forty rats firing the identical waveform sounds like
   * one rat with an echo.
   */
  private clip(key: string, t0: number, dest: AudioNode, gain = 1, rate = 1): boolean {
    const buf = this.samples.get(key);
    if (!buf || !this.ctx) return false;
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    src.playbackRate.value = rate;
    const g = this.ctx.createGain();
    g.gain.value = gain;
    src.connect(g).connect(dest);
    this.voice(src, g);
    src.start(t0);
    return true;
  }

  /** A new call takes priority over the previous one, even on simultaneous kills. */
  announce(count: number) {
    if (count >= 2) this.playAnnouncement(`announcer/${Math.min(count, calls.length - 1)}`);
  }

  announceSelfKO() {
    this.playAnnouncement("announcer/self");
  }

  private playAnnouncement(key: string) {
    if (this.muted || this.away || !this.volume) return;
    const buffer = this.samples.get(key);
    const ctx = this.ready();
    if (!buffer || !ctx || !this.master) return;
    this.stopAnnouncement();
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const gain = ctx.createGain();
    source.connect(gain).connect(this.master);
    this.announcement = { source, gain };
    source.onended = () => {
      source.disconnect();
      gain.disconnect();
      if (this.announcement?.source === source) {
        this.announcement = undefined;
        music.duck(false);
      }
    };
    music.duck(true);
    source.start(ctx.currentTime + 0.035);
  }

  stopAnnouncement() {
    if (!this.announcement) return;
    const { source, gain } = this.announcement;
    this.announcement = undefined;
    const now = source.context.currentTime;
    gain.gain.setTargetAtTime(0, now, 0.006);
    source.stop(now + 0.03);
    music.duck(false);
  }

  private volume = 0.5;

  /** Master level is independent of mute, so unmuting restores the chosen mix. */
  setVolume(value: number) {
    this.volume = Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : 0.5;
    if (this.master) this.master.gain.value = this.muted ? 0 : this.volume;
  }

  setMuted(m: boolean) {
    this.muted = m;
    if (m) this.stopAnnouncement();
    try {
      localStorage.setItem(MUTE_KEY, m ? "1" : "0");
    } catch {
      /* ignore */
    }
    if (this.master) this.master.gain.value = m ? 0 : this.volume;
  }

  /** A source counted while it plays; its nodes unplugged when it ends, so a long match does not pile them up. */
  private voice(src: AudioScheduledSourceNode, ...nodes: AudioNode[]) {
    this.voices++;
    src.onended = () => {
      this.voices = Math.max(0, this.voices - 1);
      try {
        src.disconnect();
        for (const n of nodes) n.disconnect();
      } catch {
        /* already gone */
      }
    };
  }

  /**
   * Back to running if something other than us paused it: a phone can
   * suspend or interrupt the sound mid-match (a notification, the audio
   * focus), and nothing used to start it again until a fresh tap on certain
   * controls (owner, 2026-10-08). Called on every touch and key and when the
   * context changes state.
   */
  wake() {
    const ctx = this.ctx;
    if (!ctx || this.away) return;
    if (ctx.state === "closed") {
      this.drop();
      return;
    }
    if (ctx.state !== "running") {
      this.resumingUntil = performance.now() + 1000;
      void ctx.resume().catch(() => {});
    }
  }

  /** A resume asked for just now: sounds made meanwhile wait for it rather than being lost (a tap's own click). */
  private resumingUntil = 0;

  /** A closed context is replaced by the next sound (ensure). The recordings carry over: buffers belong to no context. */
  private drop() {
    this.stopAnnouncement();
    this.ctx = null;
    this.master = null;
    this.space = null;
    this.voices = 0;
    // Times on the old context's clock: a new one starts near zero.
    this.jetGate = 0;
    this.beepGate = 0;
    this.stepGate = 0;
  }

  /** Ready to make a sound now: a context that is not running would only queue it up. */
  private ready(): AudioContext | null {
    this.ensure();
    const ctx = this.ctx;
    if (!ctx || !this.master) return null;
    // Not running: only inside the window a resume just opened. Asking again
    // from here kept reopening it while the phone held the sound paused, and
    // the sounds queued meanwhile all played at once on its return.
    if (ctx.state !== "running") return performance.now() < this.resumingUntil ? ctx : null;
    return ctx;
  }

  private ensure() {
    if (this.ctx && this.ctx.state === "closed") this.drop();
    if (this.ctx) return;
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
      this.ctx.onstatechange = () => this.wake();
      this.master = this.ctx.createGain();
      this.master.gain.value = this.muted ? 0 : this.volume;
      this.master.connect(this.ctx.destination);
      const len = Math.floor(this.ctx.sampleRate * 0.5);
      const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = buf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
      this.noiseBuf = buf;
    } catch {
      this.ctx = null;
    }
  }

  play(name: SfxName) {
    if (this.muted) return;
    const ctx = this.ready();
    if (!ctx || !this.master) return;
    const t = ctx.currentTime;
    switch (name) {
      case "shot":
        this.gunshot(t, this.master, { crack: 0.34, body: 0.42, bodyHz: 1500, bodyDur: 0.085, thumpHz: 92, thump: 0.3, tail: 0.2, mech: 0.09, mechHz: 4200 });
        break;
      case "smg":
        this.gunshot(t, this.master, { crack: 0.26, body: 0.3, bodyHz: 2000, bodyDur: 0.05, thumpHz: 110, thump: 0.18, tail: 0.1, mech: 0.07, mechHz: 5200 });
        break;
      case "hit":
        this.tone(t, 0.08, "square", 440, 170, 0.24);
        this.noise(t, 0.04, "bandpass", 1600, 0.2);
        break;
      case "death":
        this.tone(t, 0.5, "sawtooth", 320, 46, 0.4);
        this.noise(t, 0.24, "lowpass", 700, 0.3);
        break;
      case "jump":
        this.tone(t, 0.18, "sine", 300, 620, 0.22);
        break;
      case "jet": {
        if (t < this.jetGate) return;
        this.jetGate = t + 0.06;
        this.noise(t, 0.1, "bandpass", 560, 0.13);
        break;
      }
      case "click":
        this.tone(t, 0.045, "square", 600, 600, 0.12);
        break;
      case "select":
        this.tone(t, 0.09, "triangle", 520, 760, 0.16);
        this.tone(t + 0.08, 0.12, "triangle", 780, 1040, 0.16);
        break;
      case "coin":
        this.tone(t, 0.09, "triangle", 900, 1350, 0.2);
        this.tone(t + 0.08, 0.14, "triangle", 1300, 1900, 0.18);
        break;
      case "drop":
        this.tone(t, 0.13, "sine", 480, 120, 0.26);
        this.noise(t + 0.06, 0.05, "lowpass", 900, 0.16);
        break;
      case "lowfuel": {
        if (t < this.beepGate) return;
        this.beepGate = t + 0.5;
        this.tone(t, 0.09, "square", 880, 880, 0.12);
        break;
      }
      // The start-of-match count. Deliberately a plain, hard beep rather than
      // anything musical: it is a timing signal, and it has to be legible
      // through whatever else is going on without being mistaken for a pickup
      // or a hit. The final one is longer, lower under the top note, and
      // brighter, so "go" is unmistakably not another "wait".
      case "readybeep":
        this.tone(t, 0.11, "square", 760, 760, 0.2);
        break;
      case "gobeep":
        this.tone(t, 0.4, "square", 1240, 1240, 0.24);
        this.tone(t + 0.015, 0.38, "triangle", 620, 620, 0.18);
        break;
      case "win":
        [523, 659, 784, 1046].forEach((f, i) => this.tone(t + i * 0.12, 0.16, "triangle", f, f, 0.2));
        break;
      case "lose":
        [440, 349, 262].forEach((f, i) => this.tone(t + i * 0.14, 0.22, "sawtooth", f, f * 0.9, 0.22));
        break;
    }
  }

  // --- Firearms -------------------------------------------------------------
  // A gunshot is not one sound. Every real one is four things arriving almost
  // together, and leaving any of them out is what makes synthesised gunfire read
  // as an arcade blip:
  //   1. crack  — a 2-4 ms burst of bright noise; the initial pressure spike
  //   2. body   — a filtered noise blast, the actual "bang"
  //   3. thump  — a fast pitch-drop sine giving it weight in the chest
  //   4. tail   — the room answering back, sent to the convolver
  // plus a small metallic action click a few ms later for the mechanism.

  private gunshot(
    t: number,
    dest: AudioNode,
    o: {
      crack: number; // level of the initial spike
      body: number; // level of the blast
      bodyHz: number; // blast brightness
      bodyDur: number;
      thumpHz: number; // low-end punch, 0 to skip
      thump: number;
      tail: number; // how much room it excites
      mech: number; // action / slide click level
      mechHz: number;
    },
  ) {
    const ctx = this.ctx!;
    const jitter = 1 + (Math.random() - 0.5) * 0.12;

    // 1. crack
    this.noise(t, 0.028, "highpass", 3200 * jitter, o.crack, dest);

    // 2. body — two filters so it has both a bright edge and a low shoulder
    this.noise(t, o.bodyDur, "bandpass", o.bodyHz * jitter, o.body, dest);
    this.noise(t + 0.002, o.bodyDur * 1.6, "lowpass", o.bodyHz * 0.42, o.body * 0.75, dest);

    // 3. thump
    if (o.thump > 0) {
      const g = ctx.createGain();
      const osc = ctx.createOscillator();
      osc.type = "sine";
      osc.frequency.setValueAtTime(o.thumpHz * 2.6 * jitter, t);
      osc.frequency.exponentialRampToValueAtTime(Math.max(24, o.thumpHz * 0.5), t + 0.11);
      g.gain.setValueAtTime(o.thump, t);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.16);
      osc.connect(g).connect(dest);
      this.voice(osc, g);
      osc.start(t);
      osc.stop(t + 0.2);
    }

    // 4. tail into the room
    if (this.space && o.tail > 0) {
      this.noise(t, o.bodyDur * 0.8, "bandpass", o.bodyHz * 0.7, o.tail, this.space);
    }

    // action click
    if (o.mech > 0) {
      this.noise(t + 0.035, 0.03, "bandpass", o.mechHz, o.mech, dest);
      this.noise(t + 0.075, 0.025, "bandpass", o.mechHz * 1.35, o.mech * 0.6, dest);
    }
  }

  private env(g: GainNode, t0: number, peak: number, attack: number, dur: number) {
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(peak, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + dur);
  }

  private tone(
    t0: number,
    dur: number,
    type: OscillatorType,
    f0: number,
    f1: number,
    peak: number,
    dest?: AudioNode,
  ) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(f0, t0);
    if (f1 !== f0) o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t0 + dur);
    const g = ctx.createGain();
    this.env(g, t0, peak, 0.004, dur);
    o.connect(g).connect(dest ?? this.master!);
    this.voice(o, g);
    o.start(t0);
    o.stop(t0 + dur + 0.03);
  }

  private noise(t0: number, dur: number, type: BiquadFilterType, freq: number, peak: number, dest?: AudioNode) {
    const ctx = this.ctx!;
    if (!this.noiseBuf) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    const g = ctx.createGain();
    this.env(g, t0, peak, 0.002, dur);
    src.connect(f).connect(g).connect(dest ?? this.master!);
    this.voice(src, f, g);
    src.start(t0);
    src.stop(t0 + dur + 0.03);
  }

  // ---- Spatial event layer ----
  // The scene fires *semantic* events (weapon.fire, hit, explode, jet, footstep, …)
  // instead of concrete synth recipes; this layer adds distance attenuation, stereo
  // pan relative to the camera, and per-event pitch variation. The synth recipes
  // generate the audio procedurally.

  /** Camera-relative listener: the view centre and half its width. */
  setListener(x: number, y: number, halfWidth: number) {
    this.listenerX = x;
    this.listenerY = y;
    this.listenerHalf = Math.max(120, halfWidth);
  }

  /** Build a gain→pan bus for a world position; returns master when unpositioned. */
  private bus(t0: number, x?: number, y?: number): AudioNode {
    const ctx = this.ctx!;
    if (x === undefined) return this.master!;
    const dx = x - this.listenerX;
    // Attenuate on true distance when the caller knows its y. Horizontal-only
    // made a rat three floors above you sound like one standing beside you.
    const dy = y === undefined ? 0 : y - this.listenerY;
    const dist = Math.hypot(dx, dy);
    const att = Math.max(0.1, Math.min(1, 1 - dist / (this.listenerHalf * 2.2)));
    const g = ctx.createGain();
    g.gain.setValueAtTime(att, t0);
    if ("createStereoPanner" in ctx) {
      const p = (ctx as AudioContext).createStereoPanner();
      p.pan.value = Math.max(-1, Math.min(1, dx / this.listenerHalf));
      g.connect(p).connect(this.master!);
    } else {
      g.connect(this.master!);
    }
    return g;
  }

  /**
   * Fire a named gameplay event, optionally positioned in the world.
   *
   * `range` is the distance beyond which the event is simply not played. For
   * gunfire that is the weapon's own reach, which makes the sound carry
   * information rather than noise: in a fifty-rat match every shot on the map
   * used to be audible at a floor of ten percent, so the room was a permanent
   * wall of gunfire and none of it told you anything. Now a shot you can hear
   * is a shot that could have hit you.
   */
  event(name: EventName, x?: number, y?: number, range?: number) {
    if (this.muted) return;
    const ctx = this.ready();
    if (!ctx) return;
    if (x !== undefined) {
      const dist = Math.hypot(x - this.listenerX, y === undefined ? 0 : y - this.listenerY);
      if (range !== undefined && dist > range) return;
      // Over the cap, the far ones go first; well over it, all but the near.
      if (this.voices >= MAX_VOICES * 2 && dist > ALWAYS_HEARD) return;
      if (this.voices >= MAX_VOICES && dist > Math.max(this.listenerHalf, ALWAYS_HEARD)) return;
    }
    const t = ctx.currentTime;
    // The paced ones are asked for every frame: turned away before any
    // routing is made for them, or each refusal left a gain and a panner
    // wired into the mix, a hundred a second (review, 2026-10-19).
    if ((name === "jet" && t < this.jetGate) || (name === "footstep" && t < this.stepGate) || (name === "lowfuel" && t < this.beepGate)) return;
    const d = this.bus(t, x, y);
    const v = () => 1 + (Math.random() - 0.5) * 0.14; // small pitch variation
    switch (name) {
      // Each of these plays the real recording when it is loaded and falls back
      // to the synthesised recipe when it is not. The recipes are kept rather
      // than deleted: they are the only sound the game has for the first few
      // seconds of a session, and they are tuned to sit in the same place in the
      // mix as the clips that replace them.
      case "weapon.pistol":
        if (this.clip("w_pistol", t, d, 0.85, v())) break;
        this.gunshot(t, d, { crack: 0.34, body: 0.42, bodyHz: 1500, bodyDur: 0.085, thumpHz: 92, thump: 0.3, tail: 0.2, mech: 0.09, mechHz: 4200 });
        break;
      case "weapon.smg":
        // Fast and dry: barely any room, so a burst stays legible instead of smearing.
        if (this.clip("w_smg", t, d, 0.6, v())) break;
        this.gunshot(t, d, { crack: 0.26, body: 0.3, bodyHz: 2000, bodyDur: 0.05, thumpHz: 110, thump: 0.18, tail: 0.1, mech: 0.07, mechHz: 5200 });
        break;
      case "weapon.rifle":
        if (this.clip("w_rifle", t, d, 0.8, v())) break;
        this.gunshot(t, d, { crack: 0.44, body: 0.46, bodyHz: 1750, bodyDur: 0.1, thumpHz: 80, thump: 0.34, tail: 0.3, mech: 0.1, mechHz: 4600 });
        break;
      case "weapon.shotgun":
        // All shoulder, no crack — a wide low blast, then a heavy pump. The pump
        // is a separate recording because it is a separate event: the shell is
        // racked a beat after the shot, not inside it.
        if (this.clip("w_shotgun", t, d, 0.9, v())) {
          this.clip("w_rack", t + 0.34, d, 0.4);
          break;
        }
        this.gunshot(t, d, { crack: 0.2, body: 0.6, bodyHz: 780, bodyDur: 0.17, thumpHz: 58, thump: 0.5, tail: 0.42, mech: 0, mechHz: 0 });
        this.noise(t + 0.26, 0.05, "bandpass", 2600, 0.14, d);
        this.noise(t + 0.4, 0.05, "bandpass", 2100, 0.13, d);
        break;
      case "weapon.sniper":
        if (this.clip("w_sniper", t, d, 0.95, v())) break;
        this.gunshot(t, d, { crack: 0.6, body: 0.5, bodyHz: 1300, bodyDur: 0.14, thumpHz: 62, thump: 0.42, tail: 0.62, mech: 0.12, mechHz: 3600 });
        break;
      case "weapon.rocket":
        // A launch, not a gunshot: the back-blast whoosh comes first, then the
        // motor lighting and running away from the listener. The recorded blast
        // keeps the synthesised motor over it — no recording of a launcher
        // firing contains a rocket that is still flying away from you.
        if (this.clip("w_rocket", t, d, 0.95)) {
          this.tone(t + 0.05, 0.6, "sawtooth", 320 * v(), 90, 0.1, d);
          this.noise(t + 0.06, 0.5, "bandpass", 1400, 0.09, d);
          break;
        }
        this.noise(t, 0.09, "highpass", 900, 0.5, d);
        this.noise(t, 0.55, "lowpass", 700, 0.42, d);
        this.tone(t, 0.14, "sawtooth", 150 * v(), 60, 0.34, d);
        this.tone(t + 0.05, 0.6, "sawtooth", 320 * v(), 90, 0.16, d);
        this.noise(t + 0.06, 0.5, "bandpass", 1400, 0.13, d);
        break;
      case "weapon.dryfire":
        this.noise(t, 0.02, "bandpass", 3800, 0.16, d);
        this.tone(t, 0.03, "square", 520, 340, 0.07, d);
        break;
      case "weapon.reload":
        // Magazine out, magazine in, bolt released — three distinct metal events.
        if (this.clip("w_reload", t, d, 0.55)) break;
        this.noise(t, 0.04, "bandpass", 2200, 0.16, d);
        this.noise(t + 0.16, 0.05, "bandpass", 1500, 0.2, d);
        this.noise(t + 0.34, 0.045, "bandpass", 3400, 0.22, d);
        this.tone(t + 0.34, 0.06, "square", 300, 190, 0.1, d);
        break;
      case "weapon.melee":
        if (this.clip("w_melee", t, d, 0.7, v())) break;
        this.noise(t, 0.07, "bandpass", 2400, 0.2, d);
        this.tone(t, 0.09, "sawtooth", 700, 240, 0.14, d);
        break;
      case "hit": {
        // Wet impact, not a beep: a thud with a short slap of noise over it.
        if (this.clip(Math.random() < 0.5 ? "w_hit" : "w_flesh", t, d, 0.7, v())) break;
        const variants = [1500, 1700, 1300];
        this.tone(t, 0.07, "sine", 260 * v(), 90, 0.26, d);
        this.noise(t, 0.045, "bandpass", variants[Math.floor(Math.random() * 3)], 0.22, d);
        this.noise(t + 0.01, 0.09, "lowpass", 500, 0.14, d);
        break;
      }
      case "explode": {
        // Shockwave, debris, then the tunnel ringing after it. The recording
        // keeps the convolved tail, because the clip carries its own room and
        // this one is a sewer.
        if (this.clip("w_explode", t, d, 1, 0.92 + Math.random() * 0.16)) {
          if (this.space) this.noise(t, 0.5, "lowpass", 900, 0.34, this.space);
          break;
        }
        this.noise(t, 0.06, "highpass", 2400, 0.4, d);
        this.noise(t, 0.42, "lowpass", 420, 0.6, d);
        this.tone(t, 0.5, "sawtooth", 190 * v(), 32, 0.4, d);
        if (this.space) this.noise(t, 0.5, "lowpass", 900, 0.5, this.space);
        this.noise(t + 0.1, 0.3, "bandpass", 1800, 0.12, d);
        break;
      }
      case "death":
        this.tone(t, 0.5, "sawtooth", 320, 46, 0.4, d);
        this.noise(t, 0.24, "lowpass", 700, 0.3, d);
        this.noise(t + 0.14, 0.22, "lowpass", 260, 0.16, d); // body hitting concrete
        break;
      case "jump":
        this.tone(t, 0.18, "sine", 300, 620, 0.22, d);
        break;
      case "jet": {
        this.jetGate = t + 0.06;
        this.noise(t, 0.1, "bandpass", 560, 0.13, d);
        break;
      }
      case "footstep":
        this.stepGate = t + 0.26;
        this.noise(t, 0.05, "lowpass", 320 * v(), 0.12, d);
        break;
      case "gas": {
        // A canister venting: the crack of it splitting, then a long hiss that
        // does not stop when the bang does. The point of the sound is that it
        // OUTLASTS the explosion — the ear is what tells you the danger is
        // still there after the fireball has gone.
        this.noise(t, 0.12, "highpass", 3200, 0.3, d);
        this.noise(t + 0.04, 1.1, "bandpass", 1900, 0.22, d);
        this.noise(t + 0.5, 1.6, "bandpass", 1400, 0.12, d);
        this.tone(t, 0.3, "sawtooth", 160, 70, 0.1, d);
        break;
      }
      case "lowfuel": {
        this.beepGate = t + 0.5;
        this.tone(t, 0.09, "square", 880, 880, 0.12, d);
        break;
      }
    }
  }
}

export const sfx = new Sfx();
onBackground((hidden) => sfx.background(hidden));
// Any touch or key brings the effects back if the phone paused them.
if (typeof window !== "undefined") {
  for (const ev of ["pointerdown", "touchstart", "keydown"] as const) {
    window.addEventListener(ev, () => sfx.wake(), { capture: true, passive: true });
  }
}
