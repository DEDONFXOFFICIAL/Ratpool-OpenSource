// A rat with no body: a headless client for the room server.
//
// Signs in with a keypair, takes a seat, reports a position, and prints what
// the room says. Enough to watch a room fill from the outside, to be the
// second player when there is only one of you, or to check a server change
// before a browser sees it.
//
//   node scripts/room-client.mjs                     free room, tester key, 30 s
//   node scripts/room-client.mjs --pool t1           a pool room
//   node scripts/room-client.mjs --key keys/x.json   another wallet
//   ROOM_URL=http://localhost:8787 (default) or the deployed worker
//
// It stands still at a spawn point and never shoots. It does claim to be
// standing in the zone when told the zone, which earns it points, which is
// how the scoreboard can be seen to move.

import fs from "node:fs";
import { createPrivateKey, randomBytes, sign as edSign } from "node:crypto";
import { Connection, Keypair, Transaction } from "@solana/web3.js";

const args = process.argv.slice(2);
const opt = (k, d) => {
  const i = args.indexOf(k);
  return i >= 0 ? args[i + 1] : d;
};
const ROOM_URL = (process.env.ROOM_URL || "http://localhost:8787").replace(/\/$/, "");
const KEY = opt("--key", "keys/tester.keypair.json");
const POOL = opt("--pool", null);
const SECONDS = Number(opt("--seconds", "30"));
const NAME = opt("--name", "HeadlessRat");
// A pool room needs a stake: the site's functions build the sponsored join,
// this process signs it, and the faucet fills the wallet first if it must.
const API = (process.env.SERVER_URL || "http://localhost:4185").replace(/[/]$/, "");
const RPC = process.env.SOLANA_RPC || "https://api.devnet.solana.com";
const connection = new Connection(RPC, "confirmed");
const post = async (path, body) => {
  const r = await fetch(API + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => null);
  if (!r.ok) throw new Error(d?.error ?? `${r.status} from ${path}`);
  return d;
};
let stakedInto = null;
let admit = null; // the room's ticket for this seat (escrow v2: the sponsor co-signs a join only with it)
async function stake(matchId) {
  if (!POOL || !matchId || stakedInto === matchId) return;
  stakedInto = matchId;
  try {
    const { balance } = await post("/api/faucet", { wallet, proof: proof("faucet", "-") }).catch((e) => ({ balance: `not topped up (${e.message})` }));
    console.log(`  faucet: balance ${balance}`);
    const ticket = admit && admit.match === matchId ? { admitExp: admit.exp, admitSig: admit.sig } : {};
    const r = await post("/api/match/sponsor", { id: matchId, player: wallet, action: "join", ...ticket });
    const tx = Transaction.from(Buffer.from(r.tx, "base64"));
    tx.partialSign(player);
    const sig = await connection.sendRawTransaction(tx.serialize(), { preflightCommitment: "confirmed" });
    await connection.confirmTransaction({ signature: sig, blockhash: r.blockhash, lastValidBlockHeight: r.lastValidBlockHeight }, "confirmed");
    console.log(`  staked into ${matchId}: ${sig.slice(0, 16)}…`);
    ws.send(JSON.stringify({ type: "staked" }));
  } catch (e) {
    console.log("  stake failed: " + e.message);
    stakedInto = null;
  }
}

const player = Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(KEY, "utf8"))));
const pkcs8 = Buffer.concat([
  Buffer.from("302e020100300506032b657004220420", "hex"),
  Buffer.from(player.secretKey.slice(0, 32)),
]);
const edKey = createPrivateKey({ key: pkcs8, format: "der", type: "pkcs8" });
const wallet = player.publicKey.toBase58();
// A request in this wallet's name, signed by it (src/chain/walletRequest.ts).
const proof = (action, detail) => {
  const message = ["RatPool request", `wallet: ${wallet}`, `action: ${action}`, `detail: ${detail}`, `issued: ${new Date().toISOString()}`, `nonce: ${randomBytes(16).toString("hex")}`].join("\n");
  return { message, signature: edSign(null, Buffer.from(message), edKey).toString("base64") };
};

const joinRes = await fetch(ROOM_URL + "/rooms/join", {
  method: "POST",
  headers: { "content-type": "application/json" },
  body: JSON.stringify(POOL ? { mode: "pool", tier: POOL } : { mode: "free" }),
});
const { roomId } = await joinRes.json();
console.log(`room ${roomId} as ${wallet.slice(0, 6)}…`);

const ws = new WebSocket(ROOM_URL.replace(/^http/, "ws") + `/rooms/${roomId}/ws`);
let me = -1;
let zone = null;
let arena = null;
const issued = Date.now();
const sig = edSign(null, Buffer.from(`ratpool room ${roomId} ${issued}`), edKey).toString("base64");

ws.addEventListener("open", () => {
  ws.send(
    JSON.stringify({
      type: "hello",
      poolVersion: 7,
      v: 1,
      wallet,
      sig,
      issued,
      name: NAME,
      traits: traits(),
      arsenal: [0],
      weapon: 0,
      gear: [],
    }),
  );
});

ws.addEventListener("message", (ev) => {
  const m = JSON.parse(ev.data);
  if (m.type === "state") return; // too chatty to print
  if (m.type === "welcome") {
    me = m.you;
    zone = m.zone;
    if (m.admit) admit = m.admit;
    console.log(`welcome: seat ${me}, phase ${m.phase}, host ${m.host}, ${m.seats.filter((s) => !s.bot).length} human(s), matchId ${m.room.matchId}`);
    if (m.phase === "filling") void stake(m.room.matchId);
    return;
  }
  if (m.type === "zone") zone = { idx: m.idx, endsAt: m.endsAt };
  if (m.type === "scores") {
    const mine = m.scores[me];
    console.log(`scores: me ${mine?.score ?? "?"} pts, ${Object.keys(m.scores).length} seats`);
    return;
  }
  console.log(m.type + ": " + JSON.stringify(m).slice(0, 160));
  if (m.type === "phase" && m.phase === "live") console.log("  live!");
  if (m.type === "end") console.log("  the match ended");
});

// Stand in the zone, if there is one, or at the origin.
setInterval(() => {
  if (me < 0 || ws.readyState !== 1) return;
  if (!arena) {
    // The Yards' zones; enough to stand in one. See src/arena/arenas.ts.
    arena = POOL ? [{ x: 700, y: 900 }] : [{ x: 700, y: 900 }];
  }
  const z = zone ? zoneRect(zone.idx) : null;
  const x = z ? z.x : 300;
  const y = z ? z.y : 900;
  ws.send(JSON.stringify({ type: "state", f: [{ s: me, x, y, vx: 0, vy: 0, f: 1, ax: 1, ay: 0, w: 0, c: 0, t: 0, d: 0, r: 0, g: 1 }] }));
}, 1000 / 15);

function traits() {
  return traits.cache ?? { gender: "male", bodyFrame: "fit", furColor: "#777", eyeColor: "#222" };
}

function zoneRect(idx) {
  // Read the arena definitions on first use so the headless rat stands where
  // the server counts it: the zones are data, importable without Phaser.
  return zoneRect.cache?.[idx] ?? null;
}
try {
  const { ARENA_SEWER, ARENA_YARDS } = await import("../src/arena/arenas.ts");
  zoneRect.cache = (POOL ? ARENA_SEWER : ARENA_YARDS).zones;
  const { defaultTraits } = await import("../src/state/traits.ts");
  traits.cache = defaultTraits();
} catch {
  /* an older Node without type stripping: the rat stands at the origin */
}

setTimeout(() => {
  ws.send(JSON.stringify({ type: "leave" }));
  setTimeout(() => process.exit(0), 300);
}, SECONDS * 1000);
