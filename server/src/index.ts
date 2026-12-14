import { checkPaid } from "./readiness";
import { api, type Env } from "./api";
import { STREAK_WINDOW_MS } from "../../src/arena/shared";
import { MAX_PLAYERS, MIN_PLAYERS } from "../../src/state/types";

export { Room } from "./room";
export { Lobby } from "./lobby";

/**
 * The room server's front door. Three things come through it:
 *
 *   GET  /lobbies           the directory, for the stakes screen
 *   POST /rooms/join        { mode, tier? } → { roomId }   (mode "free": 410 unless FREE_ROOMS=on)
 *   GET  /rooms/:id/ws      the WebSocket into that room
 *   POST /invite            { code, screen }  the website hands an invite on
 *   POST /invite/claim      { screen } → { code }  the app, opened first time
 *
 * Everything else is the rooms' business (server/src/room.ts). This is a
 * Cloudflare Worker with two Durable Object classes behind it; a push to
 * main deploys it (.github/workflows/rooms.yml).
 */

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, OPTIONS",
  "access-control-allow-headers": "content-type",
};

/** Invite codes as the site and the game write them (src/chain/db.ts INVITE_CODE_RE). */
const INVITE_RE = /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/;
/** A phone's screen as "<short>x<long>@<pixel ratio>", the same in its browser and in the app. */
const SCREEN_RE = /^\d{2,5}x\d{2,5}@\d{1,2}(\.\d{1,2})?$/;

/** The network a request came from, hashed: the address itself is never kept. */
async function networkKey(ip: string, env: Env): Promise<string> {
  const data = new TextEncoder().encode(ip + "|" + (env.ROOM_SIGNING_KEY ?? "ratpool"));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(digest.slice(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * The room list as this Worker instance last read it. Every player on the
 * stakes screen asks every 3 s, and the directory is one object for the whole
 * server: answered from here for two seconds, it is asked about once per
 * instance instead of once per player (load test, 2026-10-07). The clock in
 * the answer is always this moment's.
 */
const LIST_TTL_MS = 2000;
/** Past fresh but within this, the copy is still served while one request refreshes it. */
const LIST_STALE_MS = 10_000;
let listCache: { at: number; rooms: string } | null = null;
/** When a request began refreshing the copy (0: none is). Plain state, not a shared promise: one request's I/O cannot be awaited from another. */
let refreshingSince = 0;

/**
 * A request's body if it is no more than `max` bytes, else null: read in
 * pieces and given up on past the limit, so a large one is never held whole.
 */
async function smallBody(req: Request, max: number): Promise<string | null> {
  const said = Number(req.headers.get("content-length"));
  if (Number.isFinite(said) && said > max) return null;
  if (!req.body) return "";
  const reader = req.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      return null;
    }
    parts.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    all.set(p, at);
    at += p.byteLength;
  }
  return new TextDecoder().decode(all);
}

/** Invite handoffs this minute, per address, in this instance (/invite). */
const inviteSeen = new Map<string, { minute: number; n: number }>();
/** Freeze reports this minute, per address, in this instance (/stall). */
const stallSeen = new Map<string, { minute: number; n: number }>();

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json", ...CORS } });

export default {
  async fetch(req: Request, env: Env): Promise<Response> {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS });

    if (url.pathname === "/" || url.pathname === "/health") {
      if (url.searchParams.get("api") === "1" || url.searchParams.get("paid") === "1") {
        try {
          const status = await checkPaid(env);
          return json(status, status.ok ? 200 : 503);
        } catch {
          return json({ ok: false, paidReady: false, service: "ratpool-rooms", error: "Paid readiness unavailable" }, 503);
        }
      }
      return json({ ok: true, service: "ratpool-rooms", scope: "liveness", economyVersion: 7,
        settlementDomain: "ratpool-settle-v6", minPlayers: Number(env.MIN_POOL_PLAYERS) || MIN_PLAYERS,
        maxPlayers: MAX_PLAYERS, streakWindowMs: STREAK_WINDOW_MS });
    }

    const lobby = () => env.LOBBY.get(env.LOBBY.idFromName("main"));

    // A freeze in Free Play, which is played on the device with no room:
    // counted beside the rooms' stall reports, watch only (owner, 2026-10-08:
    // a freeze late in a Free Play match). Nothing in it names the phone or
    // the player; the directory counts at most a few a minute.
    if (url.pathname === "/stall" && req.method === "POST") {
      // A report is a few dozen bytes and a beacon always says its length:
      // anything else is not read at all (review 2026-10-09).
      const length = Number(req.headers.get("content-length"));
      if (!(length > 0 && length <= 512)) return new Response(null, { status: 204, headers: CORS });
      const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? Math.round(v) : null);
      let report: Record<string, number | null> | null = null;
      try {
        const m: unknown = JSON.parse(await req.text());
        if (m && typeof m === "object") {
          const r = m as { ms?: unknown; rats?: unknown; left?: unknown; at?: unknown; away?: unknown; heap?: unknown };
          const ms = num(r.ms);
          // at, away and heap from app 0.4.7.5 on (src/net/room.ts reportLocalStall).
          if (ms !== null && ms >= 1000 && ms <= 600_000) {
            report = { ms, rats: num(r.rats), left: num(r.left), at: num(r.at), away: num(r.away), heap: num(r.heap) };
          }
        }
      } catch {
        /* not a report */
      }
      // A few a minute per network, counted here before the one directory
      // every player uses is asked at all (security review, 2026-10-14). A
      // phone reports one freeze at a time.
      const ip = req.headers.get("cf-connecting-ip") ?? "unknown";
      const minute = Math.floor(Date.now() / 60_000);
      const seen = stallSeen.get(ip);
      const count = seen && seen.minute === minute ? seen.n + 1 : 1;
      if (stallSeen.size > 5000) stallSeen.clear();
      stallSeen.set(ip, { minute, n: count });
      if (report && count <= 4) {
        await lobby()
          .fetch("https://lobby/free-stall", { method: "POST", body: JSON.stringify(report) })
          .catch(() => null);
      }
      return new Response(null, { status: 204, headers: CORS });
    }

    // Totals only, no rooms or players: how the shot ledger is doing.
    if (url.pathname === "/combat-stats") {
      const r = await lobby().fetch("https://lobby/combat");
      return new Response(await r.text(), { status: r.status, headers: { "content-type": "application/json", ...CORS } });
    }

    if (url.pathname === "/lobbies") {
      const now = Date.now();
      const age = listCache ? now - listCache.at : Infinity;
      // Fresh: answered from the copy. Stale: one request at a time refreshes
      // it while the rest are answered from the copy (review 2026-10-07: every
      // request at the moment it went stale used to ask the directory).
      if (age > LIST_TTL_MS && (age > LIST_STALE_MS || now - refreshingSince > 5000)) {
        // This request's own mark: an older refresh ending late must not clear it.
        const mine = now;
        refreshingSince = mine;
        try {
          const r = await lobby().fetch("https://lobby/list");
          if (r.ok) {
            const { rooms } = (await r.json()) as { rooms: unknown[] };
            listCache = { at: Date.now(), rooms: JSON.stringify(rooms) };
          } else if (age > LIST_STALE_MS) {
            return new Response(await r.text(), { status: r.status, headers: { "content-type": "application/json", ...CORS } });
          }
        } catch {
          if (age > LIST_STALE_MS) return json({ error: "directory unavailable" }, 503);
        } finally {
          if (refreshingSince === mine) refreshingSince = 0;
        }
      }
      return new Response(`{"rooms":${listCache!.rooms},"now":${Date.now()}}`, { headers: { "content-type": "application/json", ...CORS } });
    }

    if (url.pathname === "/rooms/join" && req.method === "POST") {
      // Which network asks, so the directory can share its seat promises out
      // fairly (lobby.ts PROMISES_PER_NETWORK). Hashed with the room key.
      const ip = req.headers.get("cf-connecting-ip");
      // A join is a few dozen bytes. Whatever else came with it was read whole
      // and handed to the one directory every player uses (security review,
      // 2026-10-13): now at most 512 bytes are read, and only the mode and
      // tier go on.
      const text = await smallBody(req, 512);
      if (text === null) return json({ error: "too large" }, 413);
      let asked: { mode?: unknown; tier?: unknown } = {};
      try {
        asked = (JSON.parse(text) as typeof asked) ?? {};
      } catch {
        /* the directory answers an empty ask */
      }
      const r = await lobby().fetch("https://lobby/join", {
        method: "POST",
        body: JSON.stringify({ mode: asked.mode, tier: asked.tier }),
        headers: { "x-network": ip ? await networkKey(ip, env) : "unknown" },
      });
      return new Response(await r.text(), { status: r.status, headers: { "content-type": "application/json", ...CORS } });
    }

    // An invite handed from the website to the app about to be installed
    // (owner, 2026-09-30: a friend who follows an invite link and downloads
    // the app should find the code already filled in). The site records the
    // code against the network it came from and the phone's screen; the app,
    // opened for the first time on the same network and screen, asks for it.
    // Only an unambiguous match is answered (Lobby, /invite-claim). The site
    // also puts the code on the clipboard, which the app tries first.
    if ((url.pathname === "/invite" || url.pathname === "/invite/claim") && req.method === "POST") {
      const ip = req.headers.get("cf-connecting-ip");
      if (!ip) return json({ code: null });
      // A few a minute per address, counted here before the directory is
      // asked (security review, round two).
      const minute = Math.floor(Date.now() / 60_000);
      const seen = inviteSeen.get(ip);
      const asked = seen && seen.minute === minute ? seen.n + 1 : 1;
      if (inviteSeen.size > 5000) inviteSeen.clear();
      inviteSeen.set(ip, { minute, n: asked });
      if (asked > 10) return json({ error: "too many" }, 429);
      const text = await smallBody(req, 300);
      if (text === null) return json({ error: "too large" }, 413);
      let b: { code?: unknown; screen?: unknown } = {};
      try {
        b = JSON.parse(text);
      } catch {
        return json({ error: "not json" }, 400);
      }
      const screen = typeof b.screen === "string" && SCREEN_RE.test(b.screen) ? b.screen : null;
      if (!screen) return json({ error: "screen" }, 400);
      const who = await networkKey(ip, env);
      if (url.pathname === "/invite") {
        const code = typeof b.code === "string" ? b.code.toUpperCase() : "";
        if (!INVITE_RE.test(code)) return json({ error: "code" }, 400);
        await lobby().fetch("https://lobby/invite", { method: "POST", body: JSON.stringify({ who, code, screen }) });
        return json({ ok: true });
      }
      const r = await lobby().fetch("https://lobby/invite-claim", { method: "POST", body: JSON.stringify({ who, screen }) });
      return new Response(await r.text(), { status: r.status, headers: { "content-type": "application/json", ...CORS } });
    }

    const m = /^\/rooms\/([a-z0-9-]+)\/(ws|info)$/.exec(url.pathname);
    if (m) {
      const roomId = m[1];
      if (!/^(free|t\d)-\d+$/.test(roomId)) return json({ error: "no such room" }, 404);
      // Free Play rooms only on a load-test server (lobby.ts /join).
      if (roomId.startsWith("free-") && env.FREE_ROOMS !== "on") return json({ error: "no such room" }, 404);
      // Only a room the directory has handed out. Any well-formed id used to
      // open a room, and a pool room opens a match on chain at the platform's
      // expense the moment someone signs in to it (security review, 2026-09-29).
      // Info too: asking after a made-up id set that room up and listed it in
      // the directory, where players were sent to a room they could not
      // enter (security audit R07).
      const issued = await lobby()
        .fetch(`https://lobby/issued?id=${roomId}`)
        .then((r) => r.ok)
        .catch(() => false);
      if (!issued) return json({ error: "no such room" }, 404);
      const room = env.ROOM.get(env.ROOM.idFromName(roomId));
      const headers = new Headers(req.headers);
      headers.set("x-room-id", roomId);
      // Which network, as a keyed hash (never the address), always set here
      // so a caller cannot name its own: the room shares unsigned sockets and
      // unstaked seats out per network (security review, 2026-10-14).
      const ip = req.headers.get("cf-connecting-ip");
      headers.set("x-network", ip ? await networkKey(ip, env) : "unknown");
      const r = await room.fetch(new Request(req.url, { method: req.method, headers, body: req.body }));
      if (m[2] === "info") {
        return new Response(await r.text(), { status: r.status, headers: { "content-type": "application/json", ...CORS } });
      }
      return r;
    }

    return json({ error: "not found" }, 404);
  },

  /**
   * Every ten minutes (wrangler.toml): the site gives back any stake a match
   * still holds past the point it can be paid out. The rooms do that
   * themselves; this is for the one that could not, restarted or lost
   * mid-job (api/match/abandon.ts, sweep).
   */
  async scheduled(_controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(
      api(env, "/api/match/abandon", { sweep: true }).then(
        (r) => console.log("[sweep]", JSON.stringify(r)),
        (e: Error) => console.error("[sweep] failed:", e.message),
      ),
    );
  },
};
