// Load test for the room server: many headless players in Free Play rooms at
// once, plus players on the stakes screen asking for the room list.
//
//   cd server && npx wrangler dev --port 8787 --var FREE_ROOMS:on     (the room server, locally;
//     Free Play rooms exist only there since 2026-10-09)
//   node scripts/load-test.mjs --players 200 --seconds 60
//   node scripts/load-test.mjs --players 0 --browsers 300 --seconds 30
//
// Each player signs in with a fresh wallet, takes the seat the directory
// gives it (40 to a room), reports a moving position STATE_HZ times a second
// and fires a shot a second, as a game does. Each "browser" asks for the room
// list every 3 s, as the stakes screen does. Every 5 s it prints how many are
// seated, the room updates each player gets a second (the room sends 15), the
// ping, and how long the room list takes.
//
// Against the deployed server only with care: every message is billed, and
// the free plan's daily allowance is about 100,000 requests (ROOM_URL=...).

import { createPrivateKey, sign as edSign } from "node:crypto";
import { Keypair } from "@solana/web3.js";

const args = process.argv.slice(2);
const opt = (k, d) => {
  const i = args.indexOf(k);
  return i >= 0 ? Number(args[i + 1]) : d;
};
const ROOM_URL = (process.env.ROOM_URL || "http://localhost:8787").replace(/\/$/, "");
const PLAYERS = opt("--players", 80);
const BROWSERS = opt("--browsers", 0);
const SECONDS = opt("--seconds", 60);
/** Players start this many milliseconds apart, so the rooms fill as they would. */
const RAMP_MS = opt("--ramp", 50);
/** --spread: rats run in eight lanes across the map instead of one spot, as a real match spreads out. */
const SPREAD = args.includes("--spread");
const STATE_HZ = 15;

const stats = {
  seated: 0,
  refused: 0,
  closed: 0,
  errors: 0,
  stateMsgs: 0,
  bytesIn: 0,
  rtts: [],
  listMs: [],
  listFails: 0,
  listBytes: 0,
  rooms: new Set(),
};

const pct = (a, p) => (a.length ? [...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * p))] : NaN);

function signer() {
  const kp = Keypair.generate();
  const pkcs8 = Buffer.concat([Buffer.from("302e020100300506032b657004220420", "hex"), Buffer.from(kp.secretKey.slice(0, 32))]);
  const key = createPrivateKey({ key: pkcs8, format: "der", type: "pkcs8" });
  return { wallet: kp.publicKey.toBase58(), sign: (text) => edSign(null, Buffer.from(text), key).toString("base64") };
}

async function player(n) {
  const me = signer();
  let roomId;
  try {
    const r = await fetch(ROOM_URL + "/rooms/join", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ mode: "free" }) });
    ({ roomId } = await r.json());
  } catch {
    stats.errors++;
    return;
  }
  if (!roomId) {
    stats.errors++;
    return;
  }
  stats.rooms.add(roomId);
  const ws = new WebSocket(ROOM_URL.replace(/^http/, "ws") + `/rooms/${roomId}/ws`);
  let slot = -1;
  let shot = 0;
  const timers = [];
  // The room's one-time challenge arrives as the connection opens; the hello
  // signs it, as the game does.
  ws.addEventListener("message", function hello(ev) {
    const m = JSON.parse(String(ev.data));
    if (m.type !== "challenge") return;
    ws.removeEventListener("message", hello);
    const issued = Date.now();
    ws.send(
      JSON.stringify({
        type: "hello",
        v: 1,
        sim: 5,
        wallet: me.wallet,
        sig: me.sign(`ratpool room ${roomId} ${issued} ${m.nonce}`),
        issued,
        nonce: m.nonce,
        name: `Load${n}`,
        traits: { gender: "male", bodyFrame: "fit", furColor: "#777", eyeColor: "#222" },
        arsenal: [0],
        weapon: 0,
        gear: [],
      }),
    );
  });
  ws.addEventListener("message", (ev) => {
    let m;
    stats.bytesIn += ev.data.length;
    try {
      m = JSON.parse(ev.data);
    } catch {
      return;
    }
    if (m.type === "state") {
      stats.stateMsgs++;
      return;
    }
    if (m.type === "welcome") {
      slot = m.you;
      stats.seated++;
      const t0 = Date.now();
      // A rat running back and forth, and a pistol shot a second.
      timers.push(
        setInterval(() => {
          if (ws.readyState !== 1) return;
          const t = (Date.now() - t0) / 1000;
          const x = (SPREAD ? 600 + (n % 8) * 520 : 600) + Math.sin(t + n) * 300;
          ws.send(JSON.stringify({ type: "state", f: [{ s: slot, x, y: 900, vx: Math.cos(t + n) * 300, vy: 0, f: 1, ax: 1, ay: 0, w: 0, c: 0, t: 0, d: 0, r: 0, g: 1 }] }));
        }, 1000 / STATE_HZ),
        setInterval(() => {
          if (ws.readyState !== 1) return;
          ws.send(JSON.stringify({ type: "ev", e: { k: "fire", s: slot, w: 0, x: 600, y: 880, a: [0], px: 600, py: 880, id: ++shot } }));
        }, 1000),
        setInterval(() => {
          if (ws.readyState === 1) ws.send(JSON.stringify({ type: "ping", t: Date.now() }));
        }, 5000),
      );
      return;
    }
    if (m.type === "pong") stats.rtts.push(Date.now() - m.t);
    if (m.type === "error" && m.fatal) stats.refused++;
  });
  ws.addEventListener("close", () => {
    stats.closed++;
    timers.forEach(clearInterval);
  });
  ws.addEventListener("error", () => stats.errors++);
  setTimeout(() => {
    try {
      ws.send(JSON.stringify({ type: "leave" }));
      ws.close();
    } catch {
      /* gone */
    }
  }, SECONDS * 1000);
}

function browser() {
  const ask = async () => {
    const t = Date.now();
    try {
      const r = await fetch(ROOM_URL + "/lobbies");
      const text = await r.text();
      if (!r.ok) throw new Error(String(r.status));
      stats.listMs.push(Date.now() - t);
      stats.listBytes = text.length;
    } catch {
      stats.listFails++;
    }
  };
  setTimeout(() => {
    ask();
    const iv = setInterval(ask, 3000);
    setTimeout(() => clearInterval(iv), SECONDS * 1000);
  }, Math.random() * 3000);
}

const started = Date.now();
let lastState = 0;
let lastBytes = 0;
let lastAt = started;
const report = setInterval(() => {
  const now = Date.now();
  const perPlayer = stats.seated ? (stats.stateMsgs - lastState) / ((now - lastAt) / 1000) / stats.seated : 0;
  const kbps = stats.seated ? ((stats.bytesIn - lastBytes) * 8) / 1000 / ((now - lastAt) / 1000) / stats.seated : 0;
  lastBytes = stats.bytesIn;
  lastState = stats.stateMsgs;
  lastAt = now;
  console.log(
    [
      `${Math.round((now - started) / 1000)}s`,
      `seated ${stats.seated}/${PLAYERS} in ${stats.rooms.size} room(s)`,
      `updates/player/s ${perPlayer.toFixed(1)}`,
      `download/player ${Math.round(kbps)} kbit/s`,
      `ping p50 ${pct(stats.rtts, 0.5)} p95 ${pct(stats.rtts, 0.95)} ms`,
      BROWSERS ? `list p50 ${pct(stats.listMs, 0.5)} p95 ${pct(stats.listMs, 0.95)} ms, ${stats.listBytes} B, ${stats.listFails} failed` : "",
      `refused ${stats.refused} closed ${stats.closed} errors ${stats.errors}`,
    ]
      .filter(Boolean)
      .join(" | "),
  );
  stats.rtts = stats.rtts.slice(-2000);
  stats.listMs = stats.listMs.slice(-2000);
}, 5000);

for (let i = 0; i < BROWSERS; i++) browser();
for (let i = 0; i < PLAYERS; i++) {
  void player(i);
  if (RAMP_MS) await new Promise((r) => setTimeout(r, RAMP_MS));
}
setTimeout(() => {
  clearInterval(report);
  console.log("done");
  process.exit(0);
}, SECONDS * 1000 + 3000);
