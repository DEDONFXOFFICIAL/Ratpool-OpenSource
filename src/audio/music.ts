import { assetUrl } from "@/assetUrl";
import { onBackground } from "./background";

// The menu streams the owner's song. Both arenas use an original Web Audio
// score, sharing a rhythm section with distinct harmonies and lead sounds.
export type TrackName = "menu" | "arena" | "yards";

// The owner's track. A plain URL under public/, not an import: at five
// megabytes it belongs in the network's hands, streamed and cached, rather
// than anywhere near the JavaScript bundle.
const STREAM_SRC = assetUrl("assets/audio/ready-to-hunt.mp3");

const MIX: Record<TrackName, number> = { menu: 0.55, arena: 0.32, yards: 0.32 };

// The gestures a browser will accept as "the player has touched the page".
const GESTURES = ["pointerdown", "keydown", "touchstart"] as const;

const LOOKAHEAD_MS = 90; // how often the scheduler wakes
const HORIZON = 0.35; // how far ahead it queues, in seconds

// Eight bars of sixteenth notes. Leave space in the last bar for a drum fill.
const RIFF = [0, 0, 3, 0, 7, 0, 10, 7];
const SEWER = [33, 33, 29, 31, 33, 36, 29, 31];
const YARDS = [38, 38, 34, 36, 38, 41, 36, 33];
const hz = (semi: number) => 440 * Math.pow(2, (semi - 69) / 12);

class Music {
  private ctx: AudioContext | null = null;
  private bus: GainNode | null = null;
  private wet: ConvolverNode | null = null;
  /** Shared noise for hats and snare. */
  private noise: AudioBuffer | null = null;
  private timer: number | null = null;
  private nextTime = 0;
  private step = 0;
  private track: TrackName = "menu";
  private enabled = true;
  private volume = 0.5;
  private playing = false;
  private ducked = false;

  private el: HTMLAudioElement | null = null;
  private fadeTimer: number | null = null;
  private armed = false;
  /** Off screen (minimised, locked): silent until the player is back. */
  private away = false;
  private resumeStream = false;
  private resumeSynth = false;

  /**
   * Minimised, the music stops; back, it carries on where it was. Only the
   * sound: the game itself is left alone (owner, 2026-09-30).
   */
  background(hidden: boolean) {
    if (hidden === this.away) return;
    this.away = hidden;
    if (hidden) {
      this.resumeStream = !!this.el && !this.el.paused;
      this.el?.pause();
      this.resumeSynth = this.ctx?.state === "running";
      if (this.resumeSynth) void this.ctx!.suspend().catch(() => {});
      return;
    }
    if (this.resumeStream) void this.el?.play().catch(() => this.armGesture());
    if (this.resumeSynth) void this.ctx?.resume().catch(() => {});
    this.resumeStream = this.resumeSynth = false;
  }

  configure(on: boolean, volume: number) {
    this.enabled = on;
    this.volume = volume;
    if (this.bus && this.ctx) {
      const target = on && this.playing && this.track !== "menu" ? this.gain() : 0;
      this.bus.gain.setTargetAtTime(target, this.ctx.currentTime, 0.25);
    }
    if (this.el) {
      if (on && this.playing && this.track === "menu") this.fadeTo(this.gain(), 250);
      else this.fadeTo(0, 250, true);
    }
    if (on && this.playing) this.begin();
  }

  /** Start (or switch) a bed. Safe to call on every screen change. */
  play(track: TrackName = "menu") {
    if (this.playing && this.track === track) {
      if (this.enabled) this.begin();
      return;
    }
    this.playing = true;
    if (this.track !== track) {
      // Whichever bed was up is not the one being asked for — take it down
      // before the other comes in, or a screen change stacks two of them.
      this.silence();
      this.track = track;
      this.step = 0;
    }
    if (!this.enabled) return;
    this.begin();
  }

  stop() {
    this.playing = false;
    this.silence();
  }

  /** The player's volume, scaled to whatever bed is currently up. */
  private gain() {
    return this.volume * MIX[this.track] * (this.ducked && this.track !== "menu" ? 0.32 : 1);
  }

  duck(active: boolean) {
    this.ducked = active;
    if (!this.ctx || !this.bus || !this.playing || !this.enabled || this.track === "menu") return;
    this.bus.gain.setTargetAtTime(this.gain(), this.ctx.currentTime, active ? 0.018 : 0.22);
  }

  private begin() {
    if (this.track === "menu") this.startStream();
    else this.startSynth();
  }

  private silence() {
    this.fadeTo(0, 400, true);
    if (this.bus && this.ctx) this.bus.gain.setTargetAtTime(0, this.ctx.currentTime, 0.4);
    if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }

  // --- the recorded track --------------------------------------------------

  private startStream() {
    const el = this.ensureStream();
    if (!el) return;
    // Leaving a match takes the track down over 400ms and pauses it at the end
    // of that ramp. Results comes straight back and asks for it again, well
    // inside those 400ms — without this the ramp would carry on running and
    // fade the music it had just been told to start.
    this.cancelFade();
    el.volume = this.gain();
    // Asked to play while off screen: it starts when the player is back.
    if (this.away) {
      this.resumeStream = true;
      return;
    }
    // play() returns a promise that rejects when the browser is not willing.
    // Not an error, and not something to log at the player: see armGesture.
    void el.play().catch(() => this.armGesture());
  }

  private ensureStream() {
    if (this.el) return this.el;
    try {
      const el = new Audio(STREAM_SRC);
      el.loop = true;
      el.preload = "auto";
      el.volume = 0;
      // The landing screen's loading bar waits on the artwork and the arena
      // chunk. It must never wait on five megabytes of music as well — the
      // track catches up on its own and the door opens on time either way.
      this.el = el;
      return el;
    } catch {
      return null;
    }
  }

  /**
   * A browser will not let a page make noise before the player has touched it,
   * and the landing screen is on screen before the first tap by definition. So
   * a rejected play() means "not yet", not "no": wait for the first gesture
   * anywhere on the page and try once more. In practice the tap that enters
   * the sewer is the tap that starts the music.
   */
  private armGesture() {
    if (this.armed) return;
    this.armed = true;
    const go = () => {
      this.armed = false;
      for (const type of GESTURES) window.removeEventListener(type, go);
      if (this.playing && this.enabled && this.track === "menu") this.startStream();
    };
    for (const type of GESTURES) {
      window.addEventListener(type, go, { once: true, passive: true });
    }
  }

  /**
   * Ramp the recorded track by hand. An <audio> element has no gain node to
   * automate, and a hard cut on the way into a match is the one place the
   * seam would be audible.
   */
  private cancelFade() {
    if (this.fadeTimer === null) return;
    window.clearInterval(this.fadeTimer);
    this.fadeTimer = null;
  }

  private fadeTo(target: number, ms: number, pauseAtZero = false) {
    const el = this.el;
    if (!el) return;
    this.cancelFade();
    const from = el.volume;
    const steps = Math.max(1, Math.round(ms / 40));
    let i = 0;
    this.fadeTimer = window.setInterval(() => {
      i++;
      const v = from + (target - from) * (i / steps);
      el.volume = Math.max(0, Math.min(1, v));
      if (i >= steps) {
        window.clearInterval(this.fadeTimer!);
        this.fadeTimer = null;
        if (pauseAtZero && target === 0) el.pause();
      }
    }, 40);
  }

  // --- the synthesised bed -------------------------------------------------

  private startSynth() {
    this.ensure();
    if (!this.ctx || !this.bus) return;
    if (this.away) {
      this.resumeSynth = true;
      void this.ctx.suspend().catch(() => {});
    } else if (this.ctx.state === "suspended") void this.ctx.resume().catch(() => {});
    this.bus.gain.setTargetAtTime(this.gain(), this.ctx.currentTime, 0.6);
    if (this.timer !== null) return;
    this.nextTime = this.ctx.currentTime + 0.08;
    this.timer = window.setInterval(() => this.schedule(), LOOKAHEAD_MS);
  }

  private ensure() {
    if (this.ctx) return;
    const AC =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    try {
      this.ctx = new AC();
      this.bus = this.ctx.createGain();
      this.bus.gain.value = 0;

      // A short synthetic tail. Sewers are all hard surfaces — the reverb is
      // what makes a handful of oscillators read as a space rather than beeps.
      const len = Math.floor(this.ctx.sampleRate * 1.9);
      const ir = this.ctx.createBuffer(2, len, this.ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch);
        for (let i = 0; i < len; i++) {
          const t = i / len;
          d[i] = (Math.random() * 2 - 1) * Math.pow(1 - t, 2.6) * 0.6;
        }
      }
      const nlen = Math.floor(this.ctx.sampleRate * 0.5);
      this.noise = this.ctx.createBuffer(1, nlen, this.ctx.sampleRate);
      const nd = this.noise.getChannelData(0);
      for (let i = 0; i < nlen; i++) nd[i] = Math.random() * 2 - 1;

      this.wet = this.ctx.createConvolver();
      this.wet.buffer = ir;
      const wetGain = this.ctx.createGain();
      wetGain.gain.value = 0.32;
      this.wet.connect(wetGain).connect(this.bus);

      this.bus.connect(this.ctx.destination);
    } catch {
      this.ctx = null;
    }
  }

  /** Queue every step that falls inside the lookahead horizon. */
  private schedule() {
    const ctx = this.ctx;
    if (!ctx || !this.playing) return;
    if (this.away || ctx.state !== "running") return;
    const stepSeconds = 60 / (this.track === "yards" ? 132 : 144) / 4;
    // A busy frame or a background tab must never replay a backlog of drums.
    this.nextTime = Math.max(this.nextTime, ctx.currentTime);
    while (this.nextTime < ctx.currentTime + HORIZON) {
      this.emit(this.step, this.nextTime, stepSeconds);
      this.step = (this.step + 1) % 128;
      this.nextTime += stepSeconds;
    }
  }

  private emit(step: number, t: number, span: number) {
    const yards = this.track === "yards";
    const bar = Math.floor(step / 16);
    const beat = step % 16;
    const root = (yards ? YARDS : SEWER)[bar];
    const fill = bar === 7 && beat >= 12;
    const kick = beat === 0 || beat === 6 || beat === 8 || beat === (bar % 2 ? 11 : 14);
    if (kick && !fill) this.sub(t, 53, 0.88, 0.28);
    if (beat === 4 || beat === 12 || (fill && beat >= 14)) {
      this.sub(t, 174, 0.29, 0.115);
      this.percussion(t, 0.42, 1150, 0.18);
    }
    if (beat % 2 === 0 || fill || (beat === 15 && bar % 2)) {
      this.percussion(t, beat % 4 === 2 ? 0.16 : 0.08, 5500, beat === 10 ? 0.15 : 0.065);
    }

    // Syncopated octave bass between the kicks. The triangle adds harmonics
    // above the low end so the riff still carries on phone speakers.
    if (!fill && [0, 3, 6, 7, 10, 12, 14].includes(beat)) {
      const note = root + (beat === 7 ? 12 : beat === 14 ? 7 : 0);
      this.sub(t, hz(note), kick ? 0.26 : 0.46, span * 3);
      this.pluck(t, hz(note + 12), span * 3, 0.23);
    }
    if (beat === 0) this.pad(t, root + 24, span * 15);
    if (bar >= 2 && !fill && [2, 5, 8, 10, 13].includes(beat)) {
      const note = root + 36 + RIFF[(Math.floor(beat / 2) + bar) % 8];
      if (yards) this.wood(t, hz(note), span * 3);
      else this.pluck(t, hz(note), span * 2, 0.12);
    }
    if (!yards && beat === 15 && bar % 2) this.tick(t, 0.045);
  }

  private sub(t: number, f: number, gain: number, dur: number) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = "sine";
    o.frequency.setValueAtTime(f * (gain > 0.7 ? 3.6 : 1.08), t);
    o.frequency.exponentialRampToValueAtTime(f, t + 0.045);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.bus!);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  private pad(t: number, rootSemi: number, dur: number) {
    const ctx = this.ctx!;
    const filt = ctx.createBiquadFilter();
    filt.type = "lowpass";
    filt.frequency.setValueAtTime(320, t);
    filt.frequency.linearRampToValueAtTime(900, t + dur * 0.45);
    filt.frequency.linearRampToValueAtTime(360, t + dur);
    filt.Q.value = 3;

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.linearRampToValueAtTime(0.037, t + dur * 0.3);
    g.gain.linearRampToValueAtTime(0.0001, t + dur);
    filt.connect(g);
    g.connect(this.bus!);
    if (this.wet) g.connect(this.wet);

    // Minor triad, each voice slightly detuned so it drifts instead of sitting still.
    for (const [semi, detune] of [
      [0, -6],
      [3, 4],
      [7, -3],
      [12, 7],
    ] as const) {
      const o = ctx.createOscillator();
      o.type = "sawtooth";
      o.frequency.value = hz(rootSemi + semi);
      o.detune.value = detune;
      o.connect(filt);
      o.start(t);
      o.stop(t + dur + 0.1);
    }
  }

  /**
   * A wooden mallet. Two sines a fifth apart with a hard attack and a fast
   * decay, which is most of what a marimba is — and completely unlike the
   * filtered triangle the sewer plucks.
   */
  private wood(t: number, f: number, dur: number) {
    const ctx = this.ctx!;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(0.075, t + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    g.connect(this.bus!);
    if (this.wet) g.connect(this.wet);

    for (const [mul, level] of [
      [1, 1],
      [3.01, 0.28],
      [5.97, 0.09],
    ] as const) {
      const o = ctx.createOscillator();
      const og = ctx.createGain();
      og.gain.value = level;
      o.type = "sine";
      o.frequency.value = f * mul;
      o.connect(og).connect(g);
      o.start(t);
      o.stop(t + dur + 0.05);
    }
  }

  private percussion(t: number, gain: number, cutoff: number, duration: number) {
    const ctx = this.ctx!;
    if (!this.noise) return;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    src.loop = true;
    const hp = ctx.createBiquadFilter();
    hp.type = "highpass";
    hp.frequency.value = cutoff;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    src.connect(hp).connect(g);
    g.connect(this.bus!);
    src.start(t, Math.random() * 0.25);
    src.stop(t + duration);
  }

  private tick(t: number, gain: number) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    const bp = ctx.createBiquadFilter();
    bp.type = "bandpass";
    bp.frequency.value = 2400 + Math.random() * 1800;
    bp.Q.value = 9;
    o.type = "square";
    o.frequency.setValueAtTime(1800 + Math.random() * 900, t);
    o.frequency.exponentialRampToValueAtTime(700, t + 0.05);
    g.gain.setValueAtTime(gain, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
    o.connect(bp).connect(g);
    g.connect(this.bus!);
    if (this.wet) g.connect(this.wet);
    o.start(t);
    o.stop(t + 0.12);
  }

  private pluck(t: number, f: number, dur: number, gain: number) {
    const ctx = this.ctx!;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    const lp = ctx.createBiquadFilter();
    lp.type = "lowpass";
    lp.frequency.setValueAtTime(2600, t);
    lp.frequency.exponentialRampToValueAtTime(600, t + dur);
    o.type = "triangle";
    o.frequency.value = f;
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(gain, t + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(lp).connect(g);
    g.connect(this.bus!);
    if (this.wet) g.connect(this.wet);
    o.start(t);
    o.stop(t + dur + 0.05);
  }
}

export const music = new Music();
onBackground((hidden) => music.background(hidden));
