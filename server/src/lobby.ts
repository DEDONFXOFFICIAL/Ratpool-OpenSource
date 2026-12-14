import type { RoomMode, RoomPhase } from "../../src/net/protocol";
import type { Env } from "./api";
import { FREE_WEAPONS } from "../../src/economy/prices";

/**
 * The directory: which rooms exist, how full they are, and which one a
 * newcomer should go to.
 *
 * One of these for the whole server. Rooms tell it about themselves on
 * every change (Room.publish); the stakes screen reads the list; a player
 * asking for a seat is pointed at a room with space or given a new one.
 * The rooms are the truth — a stale entry here costs at worst a bounce to
 * a full room, which the room refuses and the client retries.
 */

interface Entry {
  id: string;
  mode: RoomMode;
  tier: string | null;
  phase: RoomPhase;
  humans: number;
  /** The room's count of first seatings (RoomSummary.seated). */
  seated?: number;
  seats: number;
  fillEndsAt: number | null;
  endsAt: number | null;
  /** A pool room that filled up once: nobody new is sent to it. */
  full?: boolean;
  /** A pool room short of its minimum, whose minute starts again rather than locking. */
  short?: boolean;
  seen: number;
}

/** Free Play freeze reports counted a minute at most (/free-stall). */
const FREE_STALLS_PER_MIN = 30;

/** Seats handed out but not yet reported by their room, per room: when each was, and to which network. */
type Promises = Map<string, { t: number; who: string }[]>;

/**
 * Seats one network can hold in one room at a time. /join asks for nothing,
 * so a script calling it forty times every half-minute held every seat of
 * every pool, and each real player was sent to an empty room of their own
 * that never reached its minimum (full audit, 2026-10-09). A home or a
 * phone network with several players on it fills past this the way every
 * room filled before seats were promised: the room says it is full and the
 * game asks again.
 */
const PROMISES_PER_NETWORK = 3;

/** Each room's row in storage: ROOM_KEY + its id. */
const ROOM_KEY = "room:";

/** An entry nobody has refreshed in this long is a room that went away. */
const STALE_MS = 10 * 60_000;

/**
 * A seat handed out by /join counts as taken for as long as a sign-in may
 * take (the room's own limit, room.ts accept), or until the room reports a
 * new player seated (a reconnect is not one). Without it, a burst of joins
 * all went to the same room before it had reported anyone, and the ones past
 * forty bounced off "The room is full." Kept in memory only: a directory
 * that restarts inside those 30 seconds forgets them, which at worst sends
 * one burst to a full room and its players retry.
 */
const PROMISE_MS = 30_000;

/** How long the directory remembers which pool a wallet last staked into: past any pool's fill. */
const STAKED_TTL_MS = 30 * 60_000;

/** An invite download remembered this long: enough to install and open the app. */
const INVITE_TTL_MS = 3 * 60 * 60_000;
/** One invite handed on from the website, per network (index.ts, /invite). */
interface InviteSeen {
  code: string;
  screen: string;
  at: number;
}

export class Lobby implements DurableObject {
  private rooms = new Map<string, Entry>();
  private promised: Promises = new Map();
  /** This minute's Free Play freeze reports (/free-stall). */
  private freeStalls = { from: 0, n: 0 };
  /** Seats promised to `id` that its room has not reported yet. */
  private pending(id: string, now = Date.now()): number {
    const live = (this.promised.get(id) ?? []).filter((p) => now - p.t < PROMISE_MS);
    if (live.length) this.promised.set(id, live);
    else this.promised.delete(id);
    return live.length;
  }

  /** Whether `who` holds its whole share of promises in `id`: its next player there goes uncounted. */
  private shareUsed(id: string, who: string, now: number): boolean {
    if (this.env.FREE_ROOMS === "on") return false;
    return (this.promised.get(id) ?? []).filter((p) => now - p.t < PROMISE_MS && p.who === who).length >= PROMISES_PER_NETWORK;
  }

  /**
   * `arrived` new players seated in `id`: each fills the seat promised to its
   * own network. Clearing the oldest promise instead let someone holding
   * promises and never coming keep a room looking fuller than it was for half
   * a minute at a time, and an arrival with no promise of its own cleared
   * somebody else's (second review of the 9 October change, 2026-10-19). A
   * room too old to name its arrivals clears the oldest, as before.
   */
  private fill(id: string, arrived: number, arrivals: unknown) {
    const live = this.promised.get(id) ?? [];
    if (!Array.isArray(arrivals)) {
      this.promised.set(id, live.slice(arrived));
      return;
    }
    for (const who of arrivals.slice(-arrived)) {
      const i = live.findIndex((p) => p.who === who);
      if (i >= 0) live.splice(i, 1);
    }
    this.promised.set(id, live);
  }

  /** Promise a seat in `id` to `who`, unless their network holds its share there already. */
  private promise(id: string, who: string, now: number) {
    const live = (this.promised.get(id) ?? []).filter((p) => now - p.t < PROMISE_MS);
    // A local load test (FREE_ROOMS=on, never live) is every player on one network.
    const share = this.env.FREE_ROOMS === "on" ? Infinity : PROMISES_PER_NETWORK;
    if (live.filter((p) => p.who === who).length < share) live.push({ t: now, who });
    this.promised.set(id, live);
  }
  private counters: Record<string, number> = {};
  /** The shot ledger's running totals across matches (room.ts reportCombat). */
  private combat: { matches: number; checked: number; legacy: number; flagged: number; reasons: Record<string, number> } = {
    matches: 0,
    checked: 0,
    legacy: 0,
    flagged: 0,
    reasons: {},
  };
  private loaded = false;
  /** The room list as last written out; cleared on any change. */
  private listText: string | null = null;
  /**
   * The pool each wallet last staked into, and when (room.ts, checkStake).
   * Memory only: forgetting it on a restart costs only the old behaviour,
   * where the earlier pool drops the wallet at its lock.
   */
  private stakedIn = new Map<string, { room: string; at: number }>();
  /** Where the last sweep of expired invite handoffs stopped (/invite). */
  private invitesSweptTo: string | undefined;

  constructor(
    private state: DurableObjectState,
    private env: Env,
  ) {}

  private async load() {
    if (this.loaded) return;
    this.loaded = true;
    const counters = await this.state.storage.get<Record<string, number>>("counters");
    const combat = await this.state.storage.get<Lobby["combat"]>("combat");
    if (combat) this.combat = combat;
    if (counters) this.counters = counters;
    for (const [, v] of await this.state.storage.list<Entry>({ prefix: ROOM_KEY })) this.rooms.set(v.id, v);
    // The whole list used to be one value, rewritten on every change; it
    // becomes a row per room, once.
    const legacy = await this.state.storage.get<Record<string, Entry>>("rooms");
    if (legacy) {
      for (const [k, v] of Object.entries(legacy)) if (!this.rooms.has(k)) this.rooms.set(k, v);
      const rows: Record<string, Entry> = {};
      for (const [k, v] of this.rooms) rows[ROOM_KEY + k] = v;
      const keys = Object.keys(rows);
      for (let i = 0; i < keys.length; i += 128) {
        await this.state.storage.put(Object.fromEntries(keys.slice(i, i + 128).map((k) => [k, rows[k]])));
      }
      await this.state.storage.delete("rooms");
    }
  }

  /**
   * One room's row, written alone: rewriting the whole list on every change
   * grew with the number of rooms, and every room changes as players come
   * and go (load test, 2026-10-07).
   */
  private async saveRoom(e: Entry) {
    this.listText = null;
    await this.state.storage.put(ROOM_KEY + e.id, e);
  }

  private async dropRoom(id: string) {
    this.listText = null;
    this.rooms.delete(id);
    await this.state.storage.delete(ROOM_KEY + id);
  }

  private prune() {
    const now = Date.now();
    const gone: string[] = [];
    for (const [k, v] of this.rooms) {
      if (now - v.seen > STALE_MS) {
        this.rooms.delete(k);
        gone.push(ROOM_KEY + k);
      }
    }
    // Seat promises: gone with their room, and expired ones dropped.
    for (const id of [...this.promised.keys()]) {
      if (!this.rooms.has(id)) this.promised.delete(id);
      else this.pending(id, now);
    }
    if (gone.length) {
      this.listText = null;
      for (let i = 0; i < gone.length; i += 128) void this.state.storage.delete(gone.slice(i, i + 128));
    }
  }

  async fetch(req: Request): Promise<Response> {
    await this.load();
    const url = new URL(req.url);
    const json = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });

    if (url.pathname === "/room" && req.method === "POST") {
      const s = (await req.json()) as Entry & { closed?: boolean; arrivals?: unknown };
      if (s.closed) {
        this.promised.delete(s.id);
        await this.dropRoom(s.id);
      } else {
        // Each player the room reports seating for the first time fills a
        // seat promised to it; a reconnect does not, and a room that
        // restarted (its count back near zero) fills none.
        const before = this.rooms.get(s.id);
        const arrived =
          typeof s.seated === "number" ? s.seated - (before?.seated ?? 0) : (s.humans ?? 0) - (before?.humans ?? 0);
        if (arrived > 0) this.fill(s.id, arrived, s.arrivals);
        // The networks are the room's to report and the directory's to use,
        // never to keep or to list.
        const { arrivals: _arrivals, ...rest } = s;
        const e = { ...rest, seen: Date.now() };
        this.rooms.set(e.id, e);
        await this.saveRoom(e);
      }
      return json({ ok: true });
    }

    // Did this directory hand this room out? Room ids are numbered per kind,
    // so every id up to the kind's counter has been, and none past it.
    if (url.pathname === "/issued") {
      const m = /^(free|t\d)-(\d+)$/.exec(url.searchParams.get("id") ?? "");
      const n = m ? Number(m[2]) : 0;
      // Exactly as issued: "t1-01" read as room 1, but opened an object of
      // its own under that name, unlisted, one more for every added zero
      // (review, 2026-10-12).
      const ok = !!m && m[2] === String(n) && n >= 1 && n <= (this.counters[m[1]] ?? 0);
      return json({ ok }, ok ? 200 : 404);
    }

    // The shot ledger's totals: how many hits named their shot, how many came
    // from older builds, and what would have been refused and why.
    // Invites handed from the website to the app (index.ts): kept per network,
    // five at most, for a few hours. A claim is answered only when exactly one
    // code was seen from this network on a phone with this screen; two
    // candidates, or none, and the app simply leaves the field for the player.
    if ((url.pathname === "/invite" || url.pathname === "/invite-claim") && req.method === "POST") {
      const b = (await req.json().catch(() => ({}))) as { who?: unknown; code?: unknown; screen?: unknown };
      if (typeof b.who !== "string" || typeof b.screen !== "string") return json({ error: "bad request" }, 400);
      const key = "inv:" + b.who;
      const now = Date.now();
      const seen = ((await this.state.storage.get<InviteSeen[]>(key)) ?? []).filter((s) => now - s.at < INVITE_TTL_MS);
      if (url.pathname === "/invite") {
        if (typeof b.code !== "string") return json({ error: "bad request" }, 400);
        // Kept, never pushed out: five posts of one code used to push every
        // other invite on the network out, so the next newcomer there found
        // that code filled in (security review, 2026-10-13). The same code
        // again only refreshes its entry; past eight, new ones wait for old
        // ones to expire, and a newcomer simply types the code.
        const same = seen.findIndex((s) => s.code === b.code && s.screen === b.screen);
        // A refresh is written at most every five minutes (round two).
        if (same >= 0 && now - seen[same].at < 5 * 60_000) return json({ ok: true });
        if (same >= 0) seen[same].at = now;
        else if (seen.length < 8) seen.push({ code: b.code, screen: b.screen, at: now });
        else return json({ ok: true });
        await this.state.storage.put(key, seen);
        // Now and then, forget networks whose invites have all expired: a
        // batch at a time, going round, so the cost stays the same however
        // many networks there are (it read every one, each time: security
        // review, 2026-10-19).
        if (Math.random() < 0.02) {
          const batch = await this.state.storage.list<InviteSeen[]>({
            prefix: "inv:",
            limit: 256,
            ...(this.invitesSweptTo ? { startAfter: this.invitesSweptTo } : {}),
          });
          const keys = [...batch.keys()];
          this.invitesSweptTo = keys.length === 256 ? keys[keys.length - 1] : undefined;
          const gone = [...batch].filter(([, list]) => !list.some((s) => now - s.at < INVITE_TTL_MS)).map(([k]) => k);
          if (gone.length) await this.state.storage.delete(gone.slice(0, 128));
        }
        return json({ ok: true });
      }
      const codes = new Set(seen.filter((s) => s.screen === b.screen).map((s) => s.code));
      return json({ code: codes.size === 1 ? [...codes][0] : null });
    }

    // A wallet's stake landed in a pool (room.ts, checkStake). A different
    // pool it staked into before, still filling, lets it go: its approval
    // there was just replaced on chain (owner, 2026-10-07: one wallet, one
    // pool). Internal: index.ts does not route here.
    if (url.pathname === "/pool-staked" && req.method === "POST") {
      const b = (await req.json().catch(() => ({}))) as { wallet?: unknown; room?: unknown };
      if (typeof b.wallet !== "string" || b.wallet.length > 64 || typeof b.room !== "string" || !/^t\d-\d+$/.test(b.room)) {
        return json({ error: "bad request" }, 400);
      }
      const now = Date.now();
      const prev = this.stakedIn.get(b.wallet);
      this.stakedIn.set(b.wallet, { room: b.room, at: now });
      if (this.stakedIn.size > 20_000) {
        for (const [w, v] of this.stakedIn) if (now - v.at > STAKED_TTL_MS) this.stakedIn.delete(w);
      }
      if (prev && prev.room !== b.room && now - prev.at < STAKED_TTL_MS) {
        const room = this.env.ROOM.get(this.env.ROOM.idFromName(prev.room));
        void room
          .fetch("https://room/release", { method: "POST", headers: { "x-room-id": prev.room }, body: JSON.stringify({ wallet: b.wallet, to: b.room }) })
          .catch(() => {});
      }
      return json({ ok: true });
    }

    // The weapons each wallet was last confirmed to own (room.ts,
    // ownedWeapons): what a room falls back on when the purchase records
    // cannot be read. Internal: index.ts does not route here.
    if (url.pathname === "/owned" && req.method === "POST") {
      const b = (await req.json().catch(() => ({}))) as { wallet?: unknown; weapons?: unknown };
      if (typeof b.wallet !== "string" || b.wallet.length > 64) return json({ error: "wallet" }, 400);
      const key = "owned:" + b.wallet;
      if (Array.isArray(b.weapons)) {
        // Kept only for a wallet that owns something beyond the free weapons,
        // which a room assumes anyway: every sign-in from a fresh wallet used
        // to leave an entry here for good (security review, 2026-10-14).
        const weapons = b.weapons.filter((w) => Number.isInteger(w)).slice(0, 32) as number[];
        if (weapons.some((w) => !FREE_WEAPONS.includes(w))) await this.state.storage.put(key, weapons);
        else await this.state.storage.delete(key);
        return json({ ok: true });
      }
      return json({ weapons: (await this.state.storage.get<number[]>(key)) ?? null });
    }

    if (url.pathname === "/combat" && req.method === "POST") {
      const c = (await req.json().catch(() => null)) as { now?: boolean; checked?: number; legacy?: number; flagged?: number; reasons?: Record<string, number> } | null;
      if (c) {
        // A count sent the moment it happens (a sign-in), not a match's totals.
        if (!c.now) this.combat.matches++;
        this.combat.checked += Number(c.checked) || 0;
        this.combat.legacy += Number(c.legacy) || 0;
        this.combat.flagged += Number(c.flagged) || 0;
        for (const [k, n] of Object.entries(c.reasons ?? {})) this.combat.reasons[k] = (this.combat.reasons[k] ?? 0) + (Number(n) || 0);
        await this.state.storage.put("combat", this.combat);
      }
      return json({ ok: true });
    }
    if (url.pathname === "/combat") return json(this.combat);

    // Free Play freezes (index.ts /stall), banded like the rooms' and added to
    // the same counts; at most FREE_STALLS_PER_MIN a minute, so a flood of
    // made-up reports costs nothing and distorts little.
    if (url.pathname === "/free-stall" && req.method === "POST") {
      const now = Date.now();
      if (now - this.freeStalls.from > 60_000) this.freeStalls = { from: now, n: 0 };
      const m = (await req.json().catch(() => null)) as Record<string, number | null> | null;
      const ms = Number(m?.ms);
      if (++this.freeStalls.n <= FREE_STALLS_PER_MIN && Number.isFinite(ms)) {
        const band = ms < 2000 ? "1 to 2 s" : ms < 5000 ? "2 to 5 s" : "5 s and up";
        // From app 0.4.7.5: whether the phone took the focus away meanwhile,
        // and whether it was the opening seconds, counted apart so the totals
        // alone tell where the stops come from.
        const at = m?.at;
        const where = m?.away === 1 ? ", focus lost" : typeof at === "number" && at < 15 ? ", first 15 s" : typeof at === "number" ? ", mid-match" : "";
        const why = `Free Play stood still ${band}${where} (watch only)`;
        this.combat.reasons[why] = (this.combat.reasons[why] ?? 0) + 1;
        await this.state.storage.put("combat", this.combat);
        console.log(JSON.stringify({ t: now, ev: "stall", mode: "free", ms, rats: m?.rats ?? null, left: m?.left ?? null, at: at ?? null, away: m?.away ?? null, heap: m?.heap ?? null }));
      }
      return json({ ok: true });
    }

    if (url.pathname === "/list") {
      this.prune();
      this.listText ??= JSON.stringify([...this.rooms.values()].map(({ seen: _seen, ...r }) => r));
      return new Response(`{"rooms":${this.listText},"now":${Date.now()}}`, { headers: { "content-type": "application/json" } });
    }

    if (url.pathname === "/join" && req.method === "POST") {
      this.prune();
      const body = (await req.json().catch(() => ({}))) as { mode?: RoomMode; tier?: string };
      // The network asking, as index.ts names it (a keyed hash, never the address).
      const who = req.headers.get("x-network") ?? "unknown";
      // Pools only. Free Play is played on the device against bots since app
      // 0.4.7.1 (owner, 2026-10-08: a match that earns nothing should cost no
      // server time), so no Free Play room is handed out and an old build
      // asking for one is told to update. Only a local server started for the
      // load test (scripts/load-test.mjs) opens them: FREE_ROOMS=on.
      if (body.mode !== "pool" && this.env.FREE_ROOMS !== "on") {
        return json({ error: "Free Play is in the app now: update RatPool." }, 410);
      }
      const mode: RoomMode = body.mode === "pool" ? "pool" : "free";
      const tier = mode === "pool" ? String(body.tier ?? "t1") : null;
      if (mode === "pool" && !/^t\d$/.test(tier!)) return json({ error: "unknown tier" }, 400);

      // A pool room about to lock is not a room to send anyone to: they would
      // stake into a window that closes before the check comes back. One short
      // of its minimum will not lock, its minute starts again, so it is the
      // room to send them to however little of the minute is left.
      const now = Date.now();
      const open = [...this.rooms.values()].filter((r) =>
        mode === "free"
          ? // only a room still taking players, with time left to reach it
            r.mode === "free" &&
            r.phase === "filling" &&
            r.humans + this.pending(r.id, now) < r.seats &&
            (!r.fillEndsAt || r.fillEndsAt - now > 5_000)
          : r.mode === "pool" &&
            r.tier === tier &&
            r.phase === "filling" &&
            !r.full &&
            r.humans + this.pending(r.id, now) < r.seats &&
            (!r.fillEndsAt || r.short || r.fillEndsAt - now > 20_000),
      );
      // The fullest room with space, so players meet rather than spread out.
      open.sort((a, b) => b.humans + this.pending(b.id, now) - (a.humans + this.pending(a.id, now)));
      // A network past its share in a room is still sent there, uncounted,
      // so players behind one address stay together; but not into a room
      // that many seats from full, where several uncounted at once ran past
      // forty and the last was refused (same review). The game asks once
      // more on a refusal (store.tsx joinRoom).
      let id = open.find(
        (r) => !(this.shareUsed(r.id, who, now) && r.humans + this.pending(r.id, now) >= r.seats - PROMISES_PER_NETWORK),
      )?.id;
      if (!id) {
        const key = mode === "free" ? "free" : tier!;
        this.counters[key] = (this.counters[key] ?? 0) + 1;
        id = `${key}-${this.counters[key]}`;
        const e: Entry = {
          id,
          mode,
          tier,
          phase: "filling",
          humans: 0,
          seats: 40,
          fillEndsAt: null,
          endsAt: null,
          seen: Date.now(),
        };
        this.rooms.set(id, e);
        // Promised before the writes below, which let other joins in.
        this.promise(id, who, now);
        await this.state.storage.put("counters", this.counters);
        await this.saveRoom(e);
      } else {
        this.promise(id, who, now);
      }
      return json({ roomId: id });
    }

    return json({ error: "not found" }, 404);
  }
}
