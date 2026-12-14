import type {
  ClientMessage,
  FighterEvent,
  FighterState,
  LobbyListing,
  RankingRow,
  RoomMode,
  RoomPhase,
  Scores,
  SeatInfo,
  ServerMessage,
} from "./protocol";
import { PROTOCOL_VERSION, SIM_VERSION, roomSignInMessage, type HitKind } from "./protocol";

/** What caused a hit: the shot's number, what landed, and the weapon (-1 for a grenade). */
export interface HitSource {
  e: number;
  k: HitKind;
  w: number;
}
import { ROOM_SERVER_URL } from "./config";
import type { CharacterTraits } from "@/state/types";
import { defaultTraits } from "@/state/traits";

/**
 * Another rat's look, with any name every plain object answers to
 * ("__proto__", "constructor"...) put back to the default: clothes are looked
 * up by name, and such a name crashed the game drawing that rat (security
 * review, 2026-10-13). The room drops them too; this holds for any room.
 */
function cleanSeat(s: SeatInfo): SeatInfo {
  const builtIn = (v: unknown) => typeof v === "string" && Object.prototype.hasOwnProperty.call(Object.prototype, v);
  const base = defaultTraits() as unknown as Record<string, unknown>;
  const traits = { ...(s.traits as unknown as Record<string, unknown>) };
  for (const k of Object.keys(traits)) if (builtIn(traits[k])) traits[k] = base[k];
  return { ...s, traits: traits as unknown as CharacterTraits, gear: (s.gear ?? []).filter((g) => !builtIn(g)) };
}

/**
 * The browser's end of a room.
 *
 * One of these per room the player is in. It owns the socket, keeps the
 * room's state as the server last told it (seats, phase, scores, the zone,
 * the clock), and hands the arena a small API: send what my rats are doing,
 * tell me what everyone else's are. The scene never touches the socket.
 *
 * The clock: the server's `now` arrives with every welcome and every quick
 * pong; the offset between it and this machine's clock is kept, so a
 * server timestamp — the start, the end, the zone's expiry — can be turned
 * into local time and vice versa. Nothing in the game reads the server's
 * clock directly.
 *
 * Reconnects itself if the socket drops while the room is still wanted,
 * signing in again with the same wallet; the server hands the same seat
 * back, score and all.
 */

export interface RoomIdentity {
  wallet: string;
  signMessage: (message: Uint8Array) => Promise<Uint8Array>;
  /** The sign-in service's identity token: proof of the Google sign-in behind the wallet (pools need it). */
  identityToken?: () => Promise<string | null>;
  name: string;
  traits: CharacterTraits;
  arsenal: number[];
  weapon: number;
  gear: string[];
}

export type RoomEvent =
  | { type: "welcome" }
  | { type: "seat"; seat: SeatInfo }
  | { type: "gone"; slot: number; seat: SeatInfo | null }
  | { type: "host"; slot: number }
  | { type: "phase"; phase: RoomPhase }
  | { type: "state"; from: number; f: FighterState[] }
  | { type: "ev"; e: FighterEvent; at?: number }
  | { type: "hp"; s: number; hp: number; a: number; dot: boolean }
  | Extract<ServerMessage, { type: "kill" }>
  | { type: "scores"; scores: Scores }
  | { type: "zone"; idx: number; endsAt: number }
  | { type: "end"; draw?: "pending" | "refunded"; ranking: RankingRow[]; pool: number; fee: number; matchId: string | null; signature: string | null }
  | { type: "error"; msg: string; fatal: boolean }
  /** The room let this player go (see requestLeave). */
  | { type: "left" }
  | { type: "closed"; reason: string };

type Listener = (e: RoomEvent) => void;

export class RoomClient {
  readonly roomId: string;
  you = -1;
  /** This game staked into this room's match (markStaked): it is not walked out of it at the lock (store.tsx joinRoom). */
  stakedHere = false;
  mode: RoomMode = "free";
  tier: string | null = null;
  matchId: string | null = null;
  /** This seat's admission ticket for the match, which the stake carries to the sponsor. */
  admit: { match: string; exp: number; sig: string } | null = null;
  seatCount = 40;
  seats = new Map<number, SeatInfo>();
  /** This room took us in once: later connections are ways back in, retried on their own. */
  private wasIn = false;
  host = -1;
  phase: RoomPhase = "filling";
  startsAt: number | null = null;
  endsAt: number | null = null;
  fillEndsAt: number | null = null;
  staked = 0;
  collected = 0;
  zone: { idx: number; endsAt: number } | null = null;
  scores: Scores = {};
  seed = 0;
  /** Where the room had this player's rat when it last welcomed us (live matches), and when (performance.now()). */
  selfAt: { x: number; y: number } | null = null;
  selfAtTime = 0;
  /**
   * Each seat's latest reported state. The arena places its rats from these
   * when it opens: a rejoin's welcome (and the room's states for rats whose
   * games send nothing now) arrive before the arena is there to hear them
   * (review, 2026-10-12).
   */
  readonly lastStates = new Map<number, FighterState>();
  /** The last board the server sent. */
  /** The room's last word. `signature` is the settle transaction; null if the payout did not go through. */
  ending: { draw?: "pending" | "refunded"; ranking: RankingRow[]; pool: number; fee: number; matchId: string | null; signature: string | null } | null = null;
  /** Server clock minus ours, in ms. */
  offset = 0;
  /** Server time minus performance.now(), set with offset (serverNowMono). */
  private monoOffset = 0;
  connected = false;
  /** The room is no longer wanted: no reconnects, no events. */
  closed = false;

  private ws: WebSocket | null = null;
  private listeners = new Set<Listener>();
  private retry = 0;
  private pinger: number | null = null;
  /** The quickest round trip seen since this socket opened. See "pong". */
  private bestRtt = Infinity;

  constructor(
    roomId: string,
    private identity: RoomIdentity,
  ) {
    this.roomId = roomId;
  }

  on(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(e: RoomEvent) {
    for (const fn of this.listeners) {
      try {
        fn(e);
      } catch (err) {
        console.warn("[room] listener threw", err);
      }
    }
  }

  /** Server time now, by our clock. */
  serverNow(): number {
    return Date.now() + this.offset;
  }

  /**
   * Server time now, carried on this device's monotonic clock: a wall-clock
   * correction between two pongs cannot move it, so a deadline read by it
   * is not crossed early (tester session, 2026-10-18).
   */
  serverNowMono(): number {
    return performance.now() + this.monoOffset;
  }

  /** A server timestamp as a local Date.now() value. */
  toLocal(serverMs: number): number {
    return serverMs - this.offset;
  }

  /** Everyone but me, as the seats stand. */
  others(): SeatInfo[] {
    return [...this.seats.values()].filter((s) => s.slot !== this.you);
  }

  /** The seats I simulate: mine, and the bots' if I am the host. */
  owns(slot: number): boolean {
    if (slot === this.you) return true;
    const s = this.seats.get(slot);
    return !!s && s.bot && this.host === this.you;
  }

  async connect(): Promise<void> {
    if (this.closed || !ROOM_SERVER_URL) return;
    const url = ROOM_SERVER_URL.replace(/^http/, "ws") + `/rooms/${this.roomId}/ws`;
    await new Promise<void>((resolve, reject) => {
      const ws = new WebSocket(url);
      this.ws = ws;
      let settled = false;
      // The hello signs the challenge the room sends as the connection opens,
      // so a captured sign-in is good for no other connection. Every room
      // server sends one since 2026-10-09; one that never did would close the
      // connection itself after 30 s ("no hello"), and the reconnect below
      // tries again. (0.4.7.2 fell back to an unchallenged hello after six
      // seconds, which the room refuses once ROOM_SIGNIN is "challenge".)
      let helloSent = false;
      const sendHello = async (nonce: string) => {
        if (helloSent) return;
        helloSent = true;
        const issued = Date.now();
        const sig = await this.identity.signMessage(new TextEncoder().encode(roomSignInMessage(this.roomId, issued, nonce)));
        // At most four seconds: a slow sign-in service must not hold a player
        // out of their match (a way back into their own seat needs no token).
        const idt = this.identity.identityToken
          ? await Promise.race([this.identity.identityToken().catch(() => null), new Promise<null>((z) => window.setTimeout(() => z(null), 4000))])
          : null;
        if (this.closed || ws.readyState !== WebSocket.OPEN) return;
        const hello: ClientMessage = {
          type: "hello",
          v: PROTOCOL_VERSION,
          poolVersion: 7,
          sim: SIM_VERSION,
          wallet: this.identity.wallet,
          sig: btoa(String.fromCharCode(...sig)),
          issued,
          nonce,
          name: this.identity.name,
          traits: this.identity.traits,
          arsenal: this.identity.arsenal,
          weapon: this.identity.weapon,
          gear: this.identity.gear,
          ...(idt ? { idt } : {}),
        };
        ws.send(JSON.stringify(hello));
      };
      // A wallet that cannot sign ends this connection for good (code 4000,
      // a final close below), as a failed signature always did: retrying
      // would only ask it again every few seconds.
      const unsigned = (e: unknown) => {
        if (!settled) {
          settled = true;
          reject(e instanceof Error ? e : new Error("The wallet could not sign in to the room"));
        }
        try {
          ws.close(4000, "The wallet could not sign in");
        } catch {
          /* gone */
        }
      };
      ws.onmessage = (ev) => {
        let msg: ServerMessage;
        try {
          msg = JSON.parse(String(ev.data)) as ServerMessage;
        } catch {
          return;
        }
        if (msg.type === "challenge") {
          void sendHello(msg.nonce).catch(unsigned);
          return;
        }
        if (msg.type === "welcome" && !settled) {
          settled = true;
          this.retry = 0;
          this.wasIn = true;
          resolve();
        }
        if (msg.type === "error" && msg.fatal && !settled) {
          settled = true;
          reject(new Error(msg.msg));
        }
        this.handle(msg);
      };
      ws.onerror = () => {
        if (!settled) {
          settled = true;
          reject(new Error("Could not reach the room server"));
        }
      };
      ws.onclose = (ev) => {
        this.connected = false;
        if (this.ws === ws) this.ws = null;
        this.stopPing();
        if (!settled) {
          settled = true;
          reject(new Error(ev.reason || "The room closed the connection"));
          // A way back in turned back before the room took it (busy, or a
          // drop mid-sign-in) is tried again, as a dropped connection is:
          // stopping here left a paid player out for the rest of the match
          // (security review, 2026-10-14). Only the first connection's
          // failure is the caller's to show.
          if (this.wasIn && !this.closed && ev.code !== 1000 && ev.code < 4000) {
            const wait = Math.min(8000, 500 * 2 ** this.retry++);
            window.setTimeout(() => void this.connect().catch(() => {}), wait);
          }
          return;
        }
        if (this.closed) return;
        // A server-side close with a reason is final: the room is over, or
        // it turned us away. Anything else is the network, and worth a retry.
        if (ev.code === 1000 || ev.code >= 4000) {
          this.closed = true;
          this.emit({ type: "closed", reason: ev.reason || "room closed" });
          return;
        }
        const wait = Math.min(8000, 500 * 2 ** this.retry++);
        window.setTimeout(() => void this.connect().catch(() => {}), wait);
      };
    });
    this.connected = true;
    this.startPing();
  }

  private startPing() {
    this.stopPing();
    // One now, so the clock is measured in the first second, not the fifth.
    this.send({ type: "ping", t: Date.now() });
    this.pinger = window.setInterval(() => this.send({ type: "ping", t: Date.now() }), 5000);
  }

  private stopPing() {
    if (this.pinger !== null) window.clearInterval(this.pinger);
    this.pinger = null;
  }

  private handle(msg: ServerMessage) {
    switch (msg.type) {
      case "welcome":
        this.you = msg.you;
        this.mode = msg.room.mode;
        this.tier = msg.room.tier;
        this.matchId = msg.room.matchId;
        // A fresh ticket replaces the old; a welcome without one keeps it.
        if (msg.admit) this.admit = msg.admit;
        this.seatCount = msg.room.seats;
        this.seats = new Map(msg.seats.map((s) => [s.slot, cleanSeat(s)]));
        this.host = msg.host;
        this.phase = msg.phase;
        this.offset = msg.now - Date.now();
        this.monoOffset = msg.now - performance.now();
        this.bestRtt = Infinity;
        this.startsAt = msg.startsAt;
        this.endsAt = msg.endsAt;
        this.fillEndsAt = msg.fillEndsAt;
        this.staked = msg.staked;
        this.collected = msg.collected ?? 0;
        this.zone = msg.zone;
        this.scores = msg.scores;
        this.seed = msg.seed;
        this.selfAt = msg.at && Number.isFinite(msg.at.x) && Number.isFinite(msg.at.y) ? { x: msg.at.x, y: msg.at.y } : null;
        this.selfAtTime = performance.now();
        this.emit({ type: "welcome" });
        return;
      case "seat": {
        const seat = cleanSeat(msg.seat);
        this.seats.set(seat.slot, seat);
        this.emit({ type: "seat", seat });
        return;
      }
      case "gone": {
        const seat = msg.seat ? cleanSeat(msg.seat) : msg.seat;
        if (seat) this.seats.set(msg.slot, seat);
        else this.seats.delete(msg.slot);
        this.emit({ type: "gone", slot: msg.slot, seat });
        return;
      }
      case "host":
        this.host = msg.slot;
        this.emit({ type: "host", slot: msg.slot });
        return;
      case "phase":
        this.phase = msg.phase;
        this.startsAt = msg.startsAt;
        this.endsAt = msg.endsAt;
        this.fillEndsAt = msg.fillEndsAt;
        this.staked = msg.staked;
        this.collected = msg.collected ?? 0;
        this.emit({ type: "phase", phase: msg.phase });
        return;
      case "state":
        for (const st of msg.f) this.lastStates.set(st.s, st);
        this.emit({ type: "state", from: msg.from, f: msg.f });
        return;
      case "ev":
        this.emit({ type: "ev", e: msg.e, at: msg.at });
        return;
      case "hp":
        this.emit({ type: "hp", s: msg.s, hp: msg.hp, a: msg.a, dot: msg.dot });
        return;
      case "kill":
        this.emit(msg);
        return;
      case "scores":
        // Not the clock: a tick that sat in a stalled connection would set it
        // seconds slow, and every deadline and every shot's age with it.
        this.scores = msg.scores;
        this.emit({ type: "scores", scores: msg.scores });
        return;
      case "zone":
        this.zone = { idx: msg.idx, endsAt: msg.endsAt };
        this.emit({ type: "zone", idx: msg.idx, endsAt: msg.endsAt });
        return;
      case "end":
        this.phase = "ended";
        this.ending = { draw: msg.draw, ranking: msg.ranking, pool: msg.pool, fee: msg.fee, matchId: msg.matchId, signature: msg.signature ?? null };
        this.emit({ type: "end", ...this.ending });
        return;
      case "pong": {
        // Half the round trip is the best guess for the one-way delay, and the
        // guess is only as good as the trip was quick: a pong that waited out
        // a stall would put the clock seconds out. So only a trip about as
        // quick as the best one so far moves it.
        const now = Date.now();
        const rtt = now - msg.t;
        if (rtt < 0 || rtt > 1500 || rtt > this.bestRtt + 40) return;
        this.bestRtt = Math.min(this.bestRtt, rtt);
        this.offset = msg.now + rtt / 2 - now;
        this.monoOffset = msg.now + rtt / 2 - performance.now();
        return;
      }
      case "error":
        this.emit({ type: "error", msg: msg.msg, fatal: !!msg.fatal });
        return;
      case "left":
        this.emit({ type: "left" });
        return;
      default:
        return;
    }
  }

  private send(msg: ClientMessage) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify(msg));
    } catch {
      /* closing */
    }
  }

  sendState(f: FighterState[]) {
    if (f.length) this.send({ type: "state", f });
  }

  sendEvent(e: FighterEvent) {
    this.send({ type: "ev", e });
  }

  /** A hit this game saw, naming the shot that caused it (see FighterEvent `id`). */
  sendHit(v: number, a: number, d: number, dot = false, src?: HitSource) {
    this.send({ type: "hit", v, a, d, dot, ...(src ? { e: src.e, k: src.k, w: src.w } : {}) });
  }

  /** Tell the room the stake is approved on chain; it checks. */
  markStaked() {
    this.stakedHere = true;
    this.send({ type: "staked" });
  }

  /** This game's frame rate in the match, for the room's counts (never acted on). */
  sendPerf(fps: number, rs: number) {
    this.send({ type: "perf", fps, rs });
  }

  /** The game stood still with the screen showing, for the room's counts (never acted on). */
  sendStall(ms: number, rats: number, left: number) {
    this.send({ type: "stall", ms, rats, left });
  }

  /** The game's graphics were lost, restored, reloaded or plain, for the room's counts (never acted on). */
  sendGraphics(ev: "lost" | "restored" | "reloaded" | "canvas") {
    this.send({ type: "gl", ev });
  }

  /**
   * Ask to leave a pool room that is still filling, and wait for the answer.
   * The room lets a staked player go only once the stake is off the chain,
   * so this comes after unstaking; it resolves true when the room says
   * "left", or with the room's reason when it will not (owner, 2026-09-29:
   * leaving must really take you out, not just take you back to the menu).
   */
  requestLeave(timeoutMs = 15_000): Promise<true | string> {
    return new Promise((resolve) => {
      if (this.closed) return resolve(true);
      if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return resolve("Reconnecting to the room. Try again in a moment.");
      const done = (r: true | string) => {
        window.clearTimeout(timer);
        off();
        resolve(r);
      };
      const timer = window.setTimeout(() => done("No answer from the room. Try again."), timeoutMs);
      const off = this.on((e) => {
        if (e.type === "left") done(true);
        else if (e.type === "error" && !e.fatal) done(e.msg);
        else if (e.type === "closed") done(true);
      });
      this.send({ type: "leave" });
    });
  }

  /** Done with this room. No reconnect, no more events. */
  leave() {
    if (this.closed) return;
    this.closed = true;
    this.stopPing();
    this.send({ type: "leave" });
    try {
      this.ws?.close(1000, "left");
    } catch {
      /* gone */
    }
    this.ws = null;
    this.listeners.clear();
  }
}

// ---------------------------------------------------------------- the directory

export async function fetchLobbies(): Promise<LobbyListing | null> {
  if (!ROOM_SERVER_URL) return null;
  try {
    const res = await fetch(ROOM_SERVER_URL + "/lobbies");
    if (!res.ok) return null;
    return (await res.json()) as LobbyListing;
  } catch {
    return null;
  }
}

/** Ask the directory for a room to go to. */
export async function requestRoom(mode: RoomMode, tier?: string): Promise<string> {
  if (!ROOM_SERVER_URL) throw new Error("There is no room server on this build");
  const res = await fetch(ROOM_SERVER_URL + "/rooms/join", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(mode === "pool" ? { mode, tier } : { mode }),
  });
  const data = (await res.json().catch(() => null)) as { roomId?: string; error?: string } | null;
  if (!res.ok || !data?.roomId) throw new Error(data?.error ?? "The room server did not answer");
  return data.roomId;
}

/**
 * The same report from a match played on the device (Free Play, the
 * tutorial), which has no room: one small beacon to the room server's
 * counts (server/src/index.ts /stall), naming nothing but the numbers.
 */
export function reportLocalStall(
  ms: number,
  rats: number,
  left: number,
  more: { at: number; away: boolean; heap: number | null },
) {
  if (!ROOM_SERVER_URL || typeof navigator.sendBeacon !== "function") return;
  try {
    // `at`: seconds into the fight; `away`: the app lost focus meanwhile (a
    // call, the notification shade); `heap`: the game's memory in MB. What
    // tells a phone that stopped us from a game that stopped itself.
    const body = { ms, rats, left, at: more.at, away: more.away ? 1 : 0, heap: more.heap };
    navigator.sendBeacon(`${ROOM_SERVER_URL}/stall`, JSON.stringify(body));
  } catch {
    /* counts only */
  }
}
