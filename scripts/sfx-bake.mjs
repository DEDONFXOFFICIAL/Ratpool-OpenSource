// Bake the sourced weapon recordings into small, shippable clips.
//
// The game's gunfire was synthesised — four oscillators and a noise burst per
// shot, which is a good model and still audibly a model. Real recordings carry
// the things the model cannot: the room, the mechanism, the asymmetry between
// one shot and the next. The owner asked for the real thing, so these are real
// firearm recordings, all under licences that permit commercial use (see
// public/assets/audio/weapons/CREDITS.md — three of them require attribution and
// that file is what discharges it).
//
// Two problems stand between a downloaded recording and something you can put
// in a browser game:
//
//   1. Format. The sources are WAV, MP3 and OGG. Node decodes none of them.
//   2. Size. A 44.1kHz stereo gunshot is 800KB, and the game needs a dozen.
//
// Both are solved the same way: Chrome decodes anything, and an OfflineAudioContext
// resamples, so this drives a headless Chrome to turn every source into mono
// 22.05kHz float PCM and Node writes it back as a 16-bit WAV. A shot lands
// around 15KB — small enough to ship uncompressed, which means no codec support
// to worry about on any device.
//
//   node scripts/sfx-bake.mjs [--src <dir>]   →  public/assets/audio/weapons/*.wav

import { chromium } from "playwright";
import { createServer } from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const OUT = path.join(ROOT, "public/assets/audio/weapons");

const srcArg = process.argv.indexOf("--src");
const SRC =
  srcArg > -1
    ? process.argv[srcArg + 1]
    : path.join(ROOT, ".sfx-src");

/** Output rate. A gunshot's useful content sits well under 11kHz; 22.05 keeps
 *  the crack intact and halves the file. */
const RATE = 22050;

/**
 * What gets baked, and from what.
 *
 * `rate` is a playback-rate multiplier applied before resampling, so it shifts
 * pitch and length together the way speeding up a tape does — which is how an
 * SMG is made from a pistol recording: same mechanism, smaller and faster.
 * `head`/`tail` trim in seconds of the *source*; `dur` caps the result.
 */
const CLIPS = [
  // --- firing ---
  { key: "w_pistol", src: "pistol22.wav", head: 0.02, dur: 0.55, gain: 1.0 },
  { key: "w_smg", src: "pistol22.wav", head: 0.02, dur: 0.3, rate: 1.35, gain: 0.9 },
  { key: "w_rifle", src: "sks.wav", head: 0.0, dur: 0.7, gain: 1.0 },
  { key: "w_shotgun", src: "shotty.wav", head: 0.0, dur: 0.8, gain: 1.0 },
  { key: "w_sniper", src: "mosin.wav", head: 0.0, dur: 1.0, gain: 1.0 },
  // The launcher is a deep muzzle blast rather than a crack: black powder,
  // pitched down, is much closer to a tube going off than any of the rifles.
  { key: "w_rocket", src: "blackpowder.wav", head: 0.0, dur: 1.0, rate: 0.72, gain: 1.0 },

  // --- everything else the fight needs ---
  { key: "w_explode", src: "explosion.ogg", head: 0.0, dur: 1.4, gain: 1.0 },
  { key: "w_reload", src: "gunreload1.wav", head: 0.0, dur: 1.1, gain: 0.85 },
  { key: "w_rack", src: "rack.mp3", head: 0.0, dur: 0.6, gain: 0.85 },
  { key: "w_melee", src: "sword.wav", head: 0.0, dur: 0.5, gain: 0.9 },
  { key: "w_hit", src: "hit_02.ogg", head: 0.0, dur: 0.35, gain: 0.9 },
  { key: "w_flesh", src: "hit_04.ogg", head: 0.0, dur: 0.4, gain: 0.9 },
];

// ---------------------------------------------------------------- WAV writer

/** 16-bit mono PCM WAV. The only container every browser has always read. */
function writeWav(file, samples, rate) {
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    data.writeInt16LE(Math.round(v * 32767), i * 2);
  }
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write("WAVE", 8);
  head.write("fmt ", 12);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20); // PCM
  head.writeUInt16LE(1, 22); // mono
  head.writeUInt32LE(rate, 24);
  head.writeUInt32LE(rate * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([head, data]));
  return 44 + data.length;
}

// -------------------------------------------------------- serve the sources

// file:// is blocked from fetch(), so the sources go over a throwaway server.
const server = createServer((req, res) => {
  if (req.url === "/") {
    // A real page, so the tab has an origin fetch() will talk to. An about:blank
    // tab is opaque-origin and every fetch from it fails outright.
    res.writeHead(200, { "content-type": "text/html" }).end("<title>sfx</title>");
    return;
  }
  const name = decodeURIComponent(req.url.slice(1));
  const file = path.join(SRC, path.basename(name));
  if (!fs.existsSync(file)) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, { "content-type": "application/octet-stream" });
  fs.createReadStream(file).pipe(res);
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}/`;

fs.mkdirSync(OUT, { recursive: true });

const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage();
  await page.goto(base);

  for (const c of CLIPS) {
    if (!fs.existsSync(path.join(SRC, c.src))) {
      console.log(`  MISSING source: ${c.src}`);
      continue;
    }
    const pcm = await page.evaluate(async ({ url, c, RATE }) => {
      const buf = await (await fetch(url)).arrayBuffer();
      const decoded = await new AudioContext().decodeAudioData(buf);

      // Rendering through an OfflineAudioContext at the target rate does the
      // resampling, the pitch shift and the mixdown in one pass, with the
      // browser's own (good) resampler rather than a hand-rolled one.
      const rate = c.rate ?? 1;
      const head = c.head ?? 0;
      const want = Math.min(c.dur, decoded.duration / rate - head / rate);
      const frames = Math.max(1, Math.ceil(want * RATE));
      const off = new OfflineAudioContext(1, frames, RATE);
      const src = off.createBufferSource();
      src.buffer = decoded;
      src.playbackRate.value = rate;
      const g = off.createGain();
      g.gain.value = c.gain ?? 1;
      src.connect(g).connect(off.destination);
      src.start(0, head);
      const out = await off.startRendering();
      return Array.from(out.getChannelData(0));
    }, { url: base + encodeURIComponent(c.src), c, RATE });

    const s = Float32Array.from(pcm);

    // Trim the silence the recordist left in front of the shot, then peak
    // normalise. Untrimmed, every gun fires a few tens of milliseconds after
    // the trigger, which reads as input lag rather than as a recording.
    let start = 0;
    while (start < s.length && Math.abs(s[start]) < 0.006) start++;
    let end = s.length;
    while (end > start + 1 && Math.abs(s[end - 1]) < 0.004) end--;
    const cut = s.subarray(Math.max(0, start - 2), end);

    let peak = 0;
    for (const v of cut) peak = Math.max(peak, Math.abs(v));
    const norm = peak > 0 ? 0.97 / peak : 1;

    // A hard cut at the end of a decaying tail clicks. Fade the last 12ms.
    const fade = Math.min(cut.length, Math.round(RATE * 0.012));
    const final = new Float32Array(cut.length);
    for (let i = 0; i < cut.length; i++) {
      const f = i >= cut.length - fade ? (cut.length - i) / fade : 1;
      final[i] = cut[i] * norm * f;
    }

    const bytes = writeWav(path.join(OUT, `${c.key}.wav`), final, RATE);
    console.log(
      `  ${c.key.padEnd(11)} ${c.src.padEnd(18)} ${(final.length / RATE).toFixed(2)}s  ${(bytes / 1024).toFixed(1)}KB`,
    );
  }
} finally {
  await browser.close();
  server.close();
}
console.log(`→ ${path.relative(ROOT, OUT)}`);
