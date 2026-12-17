import type {
  ClientMessage,
  FighterEvent,
  FighterState,
  RankingRow,
  RoomMode,
  RoomPhase,
  Scores,
  SeatInfo,
  ServerMessage,
} from "../../src/net/protocol";
import { PROTOCOL_VERSION, SIM_VERSION } from "../../src/net/protocol";
import { legacyMatchSecondsFor } from "../../src/state/poolClock";
import { aimedAtDecoy, FIELD_MS, placeDecoys, recordAim, REVIEW_AT, type AimReview, type DecoyField } from "../../src/arena/aimReview";
import { ARENA_SEWER, ARENA_YARDS } from "../../src/arena/arenas";
import {
  COUNTDOWN_SECONDS,
  creditKill,
  comparePool,
  type PlacementOrder,
  type KillStreak,
  MATCH_SECONDS,
  matchSecondsFor,
  MAX_FIGHTERS,
  PLAYER_HP,
  WEAPONS,
  GAS_DURATION_MS,
  GAS_RADIUS,
  GRENADE_DAMAGE,
  GRENADE_FUSE_MS,
  GRENADE_RADIUS,
  isMelee,
  meleeDamageOf,
  ZONE_LIFETIME_MS,
  ZONE_POINTS_PER_SEC,
} from "../../src/arena/shared";
import { paidPlaces, scoreless } from "../../src/state/payout";
import { MAX_PLAYERS, MIN_PLAYERS } from "../../src/state/types";
import { botSpec } from "../../src/arena/roster";
import { FREE_WEAPONS } from "../../src/economy/prices";
import { defaultTraits } from "../../src/state/traits";
import type { CharacterTraits } from "../../src/state/types";
import { api, ApiError, signAsRoom, signSettlement, type Env } from "./api";
import { verifyRoomSignIn } from "./auth";
import { signedInWithGoogle } from "./google";

/**
 * One room: the seats, the clock, the score, and the truth.
 *
 * A Durable Object, so there is exactly one of it per room id and every
 * browser in the room is talking to the same memory. The browsers simulate
 * the rats and say what they saw (net/protocol.ts explains the split); this
 * object decides what counts. It holds health and score, applies the hits
 * it is told about within limits it checks, awards the zone, runs the clock,
 * chooses who hosts the bots, and at the end ranks the room — and for a pool
 * room, opens the on-chain match, collects the stakes and settles the pot
 * through the money functions, signed so nothing else can.
 *
 * Two kinds of room. Free Play (`free-N`) always has forty seats; a player
 * takes the first bot's seat and gives it back on leaving, so more players
 * means fewer bots and never a wait. A pool room (`t1-N`) seats players
 * only, fills for a minute, starts when enough have staked, and is over
 * when it has been settled.
 */

/**
 * A name every plain object answers to ("__proto__", "constructor",
 * "toString"...). The games look a rat's clothes up by name, and an outfit
 * called "__proto__" found the object's own machinery and crashed every other
 * game drawing that rat, in the lobby and the arena (security review,
 * 2026-10-13). No real item is called one.
 */
function builtIn(v: string): boolean {
  return Object.prototype.hasOwnProperty.call(Object.prototype, v);
}

/**
 * A rat's look, with every field present. A client that sends half a set of
 * traits — a test client, an old build — would otherwise crash every other
 * browser in the room when they tried to draw it.
 */
function cleanTraits(t: unknown): CharacterTraits {
  const base = defaultTraits();
  if (!t || typeof t !== "object") return base;
  base.headwear = "none";
  base.neckwear = "none";
  const src = t as Record<string, unknown>;
  for (const k of Object.keys(base) as (keyof CharacterTraits)[]) {
    const v = src[k];
    if (typeof v === "string" && v.length <= 32 && !builtIn(v)) (base as unknown as Record<string, string>)[k] = v;
  }
  // Face items show only on a rat whose owner chose them in the drawn builder
  // (traits.ts, faceArt); an older save's leftover values stay hidden for
  // everyone, as they are on its own screen.
  if (src.faceArt === 1) base.faceArt = 1;
  else delete base.faceArt;
  return base;
}

/** How long a freshly respawned rat cannot be hurt. Kept in step with the scene. */
const SPAWN_PROTECT_MS = 1600;
/** Protection on first arriving in a room (see where a seat is taken). */
const JOIN_PROTECT_MS = 3000;
/** How long a dead rat lies before its owner may stand it up. */
const RESPAWN_MS = 2200;
/** How long past its respawn the room waits for a connected game to stand its rat up before doing it itself. */
const LATE_RESPAWN_MS = 3000;
/** The most damage one round can do — a rocket, direct. Anything claiming more is not a round. */
const MAX_HIT = 130;
/**
 * The most damage an attacker may land per second before claims are dropped.
 * 520 was a gas cloud on three rats (150) plus three cutlass kills in a second
 * at one swing every 0.4 s (300), with room to spare (2026-10-07). The
 * bazooka now fires 2.4 a second (owner, 2026-10-18): three rockets, each 70
 * direct and 90 of blast on the rat hit and up to 90 on each rat beside it,
 * pass that in a second. 1200 holds three rockets into a crowd; every hit is
 * still held to its own shot (too strong, pellets, the ledger). Blasts count
 * apart (MAX_BLAST_DPS). One rocket a second since 2026-10-21 (SIM_VERSION 6);
 * the ceiling stays where 2.4 put it, for the apps not yet updated.
 */
const MAX_DPS = 1200;
/**
 * Blast damage an attacker may land per second: 2.4 rockets a second, 90 of
 * blast each on up to about nine rats bunched in a zone, and a grenade. One
 * rocket a second since 2026-10-21, kept at 2.4's for apps not yet updated.
 */
const MAX_BLAST_DPS = 2000;
/**
 * A pool room's window to fill, started again for as long as players wait.
 *
 * The owner's rule (2026-09-25): the lobby's clock is the lobby's, not any
 * player's. It starts when the room opens, everyone who joins sees what is
 * left of it, and the room starts when it is full or when the full minute is
 * up with enough staked, never earlier. (It used to cut the wait to 15
 * seconds as soon as the minimum had staked, which closed pools on players
 * still on their way.)
 *
 * Short of the minimum when the minute is up, the minute starts again while
 * anyone is still in the room (owner, 2026-09-30).
 */
const FILL_MS = 60_000;
/**
 * How long a pool seat may wait for its stake, from the wallet's first seat
 * in the match: past this, an unstaked seat makes way for a newcomer and goes
 * at the end of the minute. Seats cost nothing to take, so without it free
 * wallets could hold a pool's seats and keep paying players out (review
 * 2026-10-08). Long enough for a slow stake on devnet.
 */
const UNSTAKED_GRACE_MS = 90_000;
/**
 * Stake checks per seat, in all: each is a signed call to the site. An honest
 * game needs a handful (its own, the retries, a Check again or two); a seat
 * sending "staked" on a loop no longer keeps itself counted as checking.
 */
const MAX_STAKE_CHECKS = 20;
/** Past this, an unstaked seat goes even with a check under way. */
const UNSTAKED_HARD_MS = UNSTAKED_GRACE_MS + 60_000;
/** Sign-ins being checked at once, per room: each asks the site. */
const MAX_GREETINGS = 24;
/** A wallet's weapons, as last read, are trusted this long. */
const OWNED_CACHE_MS = 60_000;
/** An admission ticket's life (the site allows ADMIT_MS in api/_lib.ts), and when to make a new one. */
const ADMIT_MS = 5 * 60_000;
const ADMIT_REFRESH_MS = 3 * 60_000;
/** How long a join signed on a ticket's last second can still land on chain (blockhash life, with room). */
const JOIN_LANDS_MS = 3 * 60_000;

/**
 * A payout the room owes, written down before the first attempt and kept
 * until the chain has paid it (owner, 2026-09-30: "make sure payouts never
 * fail, especially after the match is concluded"). The settle call used to be
 * made once: a slow devnet, a rate-limited RPC or a function cut off mid-way
 * left the pool unpaid until its refund deadline. Now the room keeps asking,
 * by alarm, which outlives the room closing and the object being put away.
 * Asking twice is safe: settle reads the chain first and answers a match
 * that is already paid with the payout that happened.
 */
interface PayJob {
  draw?: boolean;
  winnerCount?: number;
  /** The on-chain match. */
  id: string;
  /** The finishing order, as wallets, frozen at the whistle. */
  ranking: string[];
  /** When the match ended. */
  since: number;
  /** When the match started on chain (its collected_at, unix seconds): a signed ranking names it. */
  startedAt?: number;
  tries: number;
  /** When to try next. */
  next: number;
  /** The chain has paid; only the database record is still owed. */
  paid: boolean;
  /** The payout's transaction, once known: sent back so the site can read it directly. */
  sig?: string;
  /** Where the site's last search of the match's history for its payout stopped: the next goes on from there. */
  searchFrom?: string;
}
interface SettleReply {
  pool: number;
  fee: number;
  amounts: Record<string, number>;
  signature: string;
  recorded?: boolean;
  recovered?: boolean;
}
const PAY_KEY = "pay";
/** 10 s, 20 s, 40 s … then every five minutes, for as long as it takes. */
const payDelay = (tries: number) => Math.min(5 * 60_000, 10_000 * 2 ** Math.max(0, tries - 1));
/** Slow down long-running record retries while preserving the paid job. */
const RECORD_RETRY_SLOW_AFTER_MS = 24 * 60 * 60_000;
const RECORD_RETRY_SLOW_MS = 60 * 60_000;
/** How long a Free Play room sits on its board before the next round. */
const BOARD_MS = 15_000;
/** A pickup stays gone this long after it is taken. Matches the scene. */
const PICKUP_RESPAWN_MS = 8000;
/**
 * A player whose game has reported nothing for this long is not running it:
 * a locked phone, an app in the background, a hidden tab, someone sat on the
 * results screen with the room still open. Games report STATE_HZ times a second.
 */
const HOST_QUIET_MS = 2500;
/** Games report 15 times a second, so this gap is a stall or a pause. */
const STALL_MS = 1500;
/** Combat arriving just after a stall was queued during it. */
const CATCH_UP_MS = 500;
/** Keep a Free Play rat through a brief lost connection. */
const RECONNECT_GRACE_MS = 10000;
/**
 * Faster than any rat moves (the scene caps a body at 760 across and 1000
 * down, about 1260 together), with slack for a report that arrives late or a
 * game running at a few frames a second. A position further than this from
 * the last one the room accepted is a teleport, and is not accepted.
 */
const MAX_SPEED = 1300;
const MOVE_SLACK = 160;
/**
 * The farthest a hit may land from its shooter, as the room last saw them.
 * The honest worst case is a grenade: thrown up to THROW_REACH (1700) and
 * bursting GRENADE_RADIUS (110) wide, while its thrower runs on through the
 * 1.6 s fuse (about 650 at flight speed): about 2500; a rocket is about 2250
 * (1500 + its 150 blast, and 1.5 s of running while it flies). With both
 * rats' last positions late on a poor connection (about 400 more), about
 * 2900. 3400 leaves 500 of room on top; it was 4400, which let a modified
 * game claim hits from far further than any weapon throws (security review,
 * 2026-10-13). Gas is exempt (onHit): a cloud stays where it was thrown.
 */
const MAX_REACH = 3400;
/** Gas bites a few times a second (GAS_DPS 50); one bite is never near this. */
const MAX_DOT_HIT = 25;
/** How near a rat must be, as the room last saw it, to take a pickup. */
const PICKUP_REACH = 170;
/** Where a rat may stand up again: this close to one of the arena's spawn points. */
const SPAWN_REACH = 90;
/** Short at the deadline with a stake still being checked: how long the answer is waited for. */
const CHECK_GRACE_MS = 4000;
/** Nothing the game sends is this big. */
const MAX_MESSAGE_CHARS = 16_384;
/**
 * Messages a second from one socket. The host of a Free Play room relays
 * forty bots' shots, so the soft limit is high; past it messages are dropped,
 * and past the hard one the socket is closed.
 */
const MSG_SOFT_LIMIT = 500;
/** Frames a second a socket may send before it has signed in (a reconnecting game sends ~30). */
const PRE_HELLO_PER_SEC = 150;
const MSG_HARD_LIMIT = 1500;
/**
 * Sockets open and not yet signed in, at most, per room; before signing in
 * only a hello is read at all. Every frame used to be read before anyone was
 * known (security review, 2026-10-13). At the cap the socket that has waited
 * longest without a hello is closed for the newcomer, however young: a game
 * says hello as soon as it has signed the challenge, so sockets opened and
 * left idle, however fast they are replaced, cannot keep players out
 * (security review, 2026-10-14; round two).
 */
const MAX_UNSIGNED = 1000;
/** Unstaked seats from one network at once in a filling pool: the directory promises three. */
const MAX_UNSTAKED_PER_NETWORK = 6;
/** Switches and reloads relayed per rat per second, and as many in a burst. */
const MINOR_EVENTS_PER_SEC = 10;
/**
 * Shots, throws and swings relayed per rat per second in a pool, and as many
 * in a burst. The fastest gun fires 10 a second; past this, a flood of shots
 * drew thousands of bullets a second in every other game, enough to stall a
 * weak phone (security review, 2026-10-13). Dropped, and counted.
 */
const SHOTS_RELAYED_PER_SEC = 40;

/**
 * How often the room sends everyone the rats' latest positions, together.
 * Relayed one report at a time, forty players meant 40 x 39 x 15 = 23,400
 * sends a second from one room, and a measured room fell over there (a round
 * trip of six seconds, 2026-09-29). Bundled, it is one message per player per
 * flush: 1,200 a second at forty, for 17 ms of added delay on average.
 */
const STATE_FLUSH_MS = 33;
// Small pools have few states to batch. Avoid making a duel wait two extra
// display frames for an opponent's movement. Hits already bypass this queue.
const SMALL_POOL_FLUSH_MS = 8;
/**
 * A rat well outside a player's view reaches that player at most this
 * often, instead of every flush. It is off their screen (the map's dots move
 * fine at five a second), and in a full room most rats are: this is most of
 * a phone's data in a pool (owner, 2026-10-09: mobile data). Shots, throws
 * and every other event still go to everyone at once.
 */
const FAR_EVERY_MS = 100;
/**
 * "Well outside": from where the player's camera looks, past the most any
 * screen shows either side of it (VIEW_HALF), plus how far a rat runs between
 * two of its updates here.
 */
const FAR_X = 1700;
const FAR_Y = 900;
/**
 * The most a screen shows either side of its centre at the HUD's minimum
 * zoom (ArenaScene VIEW_AREA, HUD ZOOM_MIN; Stage.tsx lets a window take any
 * shape): about 1,125 across in a 32:9 window, 600 down in a square one.
 * Only a window wider than about 4:1 sees past this, and there a rat at
 * the very edge moves five times a second.
 */
const VIEW_HALF_X = 1200;
const VIEW_HALF_Y = 600;
/** How far the camera may look past the arena's edges (ArenaScene CAM_OVERSCAN_*). */
const CAM_OVERSCAN = { x: 300, top: 160, bottom: 200 };

/**
 * The shot ledger (2026-09-30, before real money). Every shot, throw and swing
 * a game sends carries its own number, and every hit names the one that
 * caused it. The room keeps each rat's recent ones and checks a hit against
 * its shot: it existed, it is the right kind, it is still in the air, the
 * weapon can do that much, the target was within its range and not behind a
 * wall, each pellet lands once and a blast or a blade once per rat, and
 * nothing fires faster than its weapon.
 *
 * COMBAT_CHECKS: "shadow" (the default) counts and logs what it would refuse
 * and lets the hit stand, so real play can show there are no false alarms
 * before "enforce" refuses them; "off" skips it. Hits from builds before
 * SIM_VERSION 4 name no shot and are counted as such.
 */
type CombatMode = "off" | "shadow" | "enforce";
interface ShotRecord {
  kind: "fire" | "nade" | "melee";
  /** The weapon, or -1 for a grenade. */
  w: number;
  at: number;
  /** Where it left from (a shot's sweep origin, a throw's hand, a swing's rat). */
  x: number;
  y: number;
  /** A shot's muzzle and each pellet's direction, its path (rewindHit). */
  mx?: number;
  my?: number;
  a?: number[];
  pellets: number;
  used: number;
  /** What has already been hit by it, as "<kind>:<slot>". */
  hit: string[];
  /** A swing that came sooner than the blade allows. */
  tooFast?: boolean;
}
/**
 * Two melee rules the room enforces whatever COMBAT_CHECKS says (owner,
 * 2026-09-30): one rat per slash, and no slash sooner than the blade's own
 * pace. Neither can catch an honest game, and enforcing them here makes them
 * hold for players whose app predates them.
 */
// Each of these is impossible for an honest game, never a matter of skill or
// lag: "more hits than pellets" never fired once in 149,790 checked hits of
// tester play (2026-10-06).
//
// The rest never came up once in 185,200 checked hits of tester play (the
// live counts, 2026-10-13): more damage than the weapon does, a hit of
// another kind than the shot it names, one blast or swing landing twice on a
// rat, a rocket striking two, a weapon the room checked the player does not
// own, a shot with no number. Checked before anything that is only watched,
// so a claim cannot pass by also being late or far.
const ALWAYS_ENFORCED = new Set([
  "blade hit a second rat",
  "blade swung too fast",
  "hit without a shot",
  "more hits than pellets",
  "bullet too strong",
  "rocket too strong",
  "blast too strong",
  "grenade too strong",
  "gas too strong",
  "blade too strong",
  "a bullet from no gun",
  "a rocket from no launcher",
  "a blast from nothing",
  "gas from no grenade",
  "a blade from no swing",
  "a hit of no kind",
  "rocket hit twice",
  "blast hit twice",
  "blade hit twice",
  "a weapon it does not own",
  "a switch to a weapon it does not own",
  "a shot without a number",
]);
/**
 * The fastest any blade swings, per second, from the weapon table, and never
 * under one swing every 0.4 s: this room went out before the game that swings
 * that fast, so no new swing is refused during the change-over (2026-10-07).
 */
const SWING_RATE = Math.max(1 / 0.4, ...WEAPONS.filter((w) => w.kind === "MELEE").map((w) => w.fireRate));
/** How long a shot is remembered, and how many per rat at most. */
const SHOT_MEMORY_MS = 16_000;
/** 256: a grenade's gas still burning after a full 80-round SMG magazine and a reload (2026-10-07). */
const SHOT_MEMORY_MAX = 256;
/** Slack on top of a flight time for the network, and on top of a range for movement since. */
const LATE_SLACK_MS = 1500;
/** The longest after its shot that any hit can land: a grenade's gas, last bite. */
const LONGEST_SHOT_MS = GRENADE_FUSE_MS + GAS_DURATION_MS + 2 * LATE_SLACK_MS;
const RANGE_SLACK = 400;
/** The farthest a thrown grenade gets from the hand before it goes off. */
const THROW_REACH = 1700;

/**
 * Where each rat has been lately, as the room accepted its reports
 * (Seat.trail). A shooter's game sees every other rat late: the target's own
 * send, the room's batching, the shooter's download and its smoothing's
 * delay, about 0.2 to 0.5 s on phones, and its rounds hit that picture. Hits
 * are judged against where the target was over the last REWIND_MS, along the
 * round's own path; judged against where it was when the hit arrived, honest
 * hits read as through walls (2,887 by 18 October).
 */
const TRAIL_MS = 1500;
/**
 * Reports closer together than this share one place in the trail, spread to
 * cover each: a burst of reports (a game may send hundreds a second) must not
 * push the rat's last second out of it. TRAIL_MAX of them outlast TRAIL_MS.
 */
const TRAIL_BUCKET_MS = 25;
const TRAIL_MAX = 64;
const REWIND_MS = 1000;
/**
 * The ground between two reports is drawn crossed (puppetTrail plays a gap
 * through) unless they are further apart than this, when the game starts the
 * rat afresh at the new one (puppetTrail RESTART_MS). A respawn starts the
 * trail again, so no crossing joins two lives.
 */
const TRAIL_JOIN_MS = 1500;
/** That ground in steps of a report's spacing (20 a second), each timed as the rat crossed it. */
const TRAIL_STEP_MS = 50;
/**
 * Past a report, a game draws a rat running on at its reported speed for up
 * to this long while the next is late on its own connection, whatever the
 * room heard (puppetTrail RUN_ON_MS): a round can land there too.
 */
const RUN_ON_S = 0.2;
/**
 * A rat's box for a round, around its reported x,y: the 28-wide body with the
 * head above it, standing (ArenaScene BODY_*, HEAD_REACH; the 44x60 sprite
 * is centred on x,y).
 */
const RAT_BOX = { l: -14, r: 14, t: -40, b: 26 };
/** On every side of that box: rounding of positions and angles. */
const BOX_SLACK = 12;
/** A round's longest flight in the game (ArenaScene spawnShots), and a rocket's (it bursts at 4 s). */
const BULLET_LIFE_S = 1.8;
const ROCKET_LIFE_S = 4;
/** How far from the rat's reported place a shot's sweep may start (its body's centre), and the muzzle from that. */
const SHOT_FROM_REACH = 90;
const MUZZLE_REACH = 140;
/**
 * On top of a shot's reach when deciding who it is relayed to (relayEvent):
 * how far a player can run while a round is in the air (MAX_SPEED for the
 * longest gun's flight), and a window wider than the usual view.
 */
const SHOT_RELAY_SLACK = 800;
/** What REWIND_LIMIT_MS refuses: a hit on too late a picture of its target, and a path that never met it (rewindHit). */
const TOO_LATE_A_PICTURE = "hit where the rat was too long before";
const MISSED = { b: "bullet nowhere near the rat", r: "rocket nowhere near the rat", s: "blast nowhere near the rat" } as const;
const LIMITED = new Set<string>([TOO_LATE_A_PICTURE, ...Object.values(MISSED)]);
/**
 * A blade must touch (owner, 2026-11-03: "he didn't strike me, just getting
 * into my environment, I died ... it's supposed to be in contact with me").
 * The cutlass reaches 93 px from rat to rat in the game (meleeReach + 24 in
 * ArenaScene); this adds room for the swinger's own step while it swung. It
 * was 320 px at any time in the last second, about three rat lengths.
 */
const BLADE_REACH = 130;
/** How late the swinger's picture of its target may be, as REWIND_LIMIT_MS is for a round. */
const BLADE_WINDOW_MS = 500;
/** Refused in a pool whatever COMBAT_CHECKS says. */
const BLADE_MISSED = "blade did not reach the rat";
/**
 * First strike wins (owner, 2026-11-03: "anyone that strikes first should
 * not be able to strike the other again within that split second"). A blade
 * hit whose target swung at its attacker first, by the room's clock, waits
 * until this long after that swing for its hit: if it lands, the attacker is
 * dead and the later strike is dropped. A swing's hit comes about a tenth of a
 * second after it (ArenaScene: 85% of a 110 ms swing; 55% of 170 ms before
 * app 0.4.8.5).
 */
const STRIKE_WAIT_MS = 250;
/** rewindHit: how long ago the target stood where the path met it in the open; or only behind a wall (how long ago then); or never. */
type Rewind = number | { wall: number } | "missed" | null;

/** The part of a segment inside a box, after clipToBox: from clipU0 to clipU1 (0 to 1). */
let clipU0 = 0;
let clipU1 = 1;
/**
 * Clip a segment to a box (Liang-Barsky): false when none of it is inside,
 * else the inside part left in clipU0..clipU1. Without allocating: it runs
 * for every platform on every checked hit.
 */
function clipToBox(x0: number, y0: number, dx: number, dy: number, l: number, r: number, t: number, b: number): boolean {
  let u0 = 0, u1 = 1;
  for (let k = 0; k < 4; k++) {
    const p = k === 0 ? -dx : k === 1 ? dx : k === 2 ? -dy : dy;
    const q = k === 0 ? x0 - l : k === 1 ? r - x0 : k === 2 ? y0 - t : b - y0;
    if (p === 0) {
      if (q < 0) return false;
      continue;
    }
    const u = q / p;
    if (p < 0) {
      if (u > u1) return false;
      if (u > u0) u0 = u;
    } else {
      if (u < u0) return false;
      if (u < u1) u1 = u;
    }
  }
  clipU0 = u0;
  clipU1 = u1;
  return true;
}

/**
 * Where along a segment (0 to 1) it first enters a box, or -1 if it never
 * does; 0 when it starts inside (as ArenaScene's segBox).
 */
function enters(x0: number, y0: number, dx: number, dy: number, l: number, r: number, t: number, b: number): number {
  return clipToBox(x0, y0, dx, dy, l, r, t, b) ? clipU0 : -1;
}

/** A wallet, as much of it as a log line needs to find the player. */
const short = (wallet?: string) => (wallet ? wallet.slice(0, 8) : undefined);
const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const weaponIndex = (v: unknown): number | null =>
  Number.isInteger(v) && (v as number) >= 0 && (v as number) < WEAPONS.length ? (v as number) : null;

/** What a player brings into a room, with nothing in it the game does not have. */
function cleanArsenal(a: unknown): number[] {
  const ok = Array.isArray(a) ? a.map(weaponIndex).filter((n): n is number => n !== null) : [];
  const unique = [...new Set(ok)];
  return unique.length ? unique : [0];
}
function cleanName(n: unknown): string {
  return typeof n === "string" ? n.trim().slice(0, 24) : "";
}

interface Seat extends SeatInfo, PlacementOrder {
  /** When each far rat's state last went to this player (flushStates). */
  farSentAt?: Map<number, number>;
  ws: WebSocket | null;
  joinedAt: number;
  /**
   * What the room notices about this player over a match, counted and never
   * acted on (owner, 2026-10-01: skill and lag are never flagged; scripts
   * are what to find, across a whole match, not one packet). See watchMove.
   */
  watch?: { start: number; dist: number; prev: { x: number; y: number } | null; over: number; windows: number };
  /** The match this seat last reported its frame rate for (case "perf"). */
  perfAt?: number | null;
  /** A stake check in flight for this seat, one waiting its turn, when the last one began, and how many came back "not yet" (checkStake). */
  stakeChecking?: boolean;
  stakeQueued?: boolean;
  /** Stake checks this seat has had in all (MAX_STAKE_CHECKS). */
  stakeChecks?: number;
  stakeCheckedAt?: number;
  stakeTries?: number;
  /** Stall reports this match (case "stall"), and the match they were for. */
  stallCount?: number;
  stallMatch?: number | null;
  /** Graphics reports this match (case "gl"), and the match they were for. */
  glCount?: number;
  glMatch?: number | null;
  /** The seat's admission ticket for the pool's match (admitFor). */
  admit?: { match: string; exp: number; sig: string };
  /** When this player's game last reported its rats; unset until it does. */
  heardAt?: number;
  /** When this socket last sent any message, and when its queued combat clears. */
  msgAt?: number;
  catchUpUntil?: number;
  /** When a Free Play player's reconnect grace began. */
  droppedAt?: number;
  /** When the room last accepted a reported position for this rat. */
  movedAt?: number;
  /** Last accepted client position used for paid-pool zone scoring. */
  zonePositionAt?: number;
  /**
   * The rounds this rat's clips and reserves hold, as the room counts them
   * from its shots, reloads, crates and respawns (countRound). Unset: full.
   */
  ammo?: { mag: number[]; res: number[]; last: number; held?: number };
  /**
   * Where this rat has been, and its reported speed there, oldest first,
   * since it last stood up (TRAIL_MS); x0..x1, y0..y1 spread over every
   * report one place took (TRAIL_BUCKET_MS).
   */
  trail?: { t: number; x: number; y: number; vx?: number; vy?: number; x0?: number; x1?: number; y0?: number; y1?: number }[];
  /** The player asked to go (Quit), rather than losing the connection. */
  leaving?: boolean;
  /** When this seat last had something refused into the log (see log()). */
  rejectLoggedAt?: number;
  /** This rat's recent shots, throws and swings, by their number. See the shot ledger. */
  shots?: Map<number, ShotRecord>;
  /** Tokens for the fire-rate check, per kind of action. */
  buckets?: Record<string, { t: number; n: number }>;
  /** The highest shot number this rat has fired, and the last numbers dropped while its game caught up after a stall (whyNoShot). */
  shotTop?: number;
  voided?: number[];
  /** The last numbers of shots and throws the room dropped because it held the rat dead (whyNoShot). */
  diedWith?: number[];
  /** The room checked which weapons this player owns (seatFor); unset when it could not tell. */
  armsKnown?: boolean;
  /** When this player last came back on a new connection. */
  backAt?: number;
  /** The network this seat signed in from, as the Worker names it (a keyed hash). */
  network?: string;
  /** The sign-in account that took this seat, from its identity token (google.ts): one seat each. Never sent or logged. */
  account?: string;
  /** The SIM_VERSION this player's game runs (0: a build from before it was sent). */
  sim?: number;
  hp: number;
  score: number;
  kills: number;
  streak?: KillStreak;
  aimReview?: AimReview;
  deaths: number;
  dead: boolean;
  respawnAt: number;
  /** Stood up by the room (the tick) before its own game asked: that game's spawn is still taken once. */
  revivedByRoom?: boolean;
  invulnUntil: number;
  x: number;
  y: number;
  last: FighterState | null;
  /** Damage this attacker has landed in the current second, for the cap. */
  dmgSec: number;
  dmgSecAt: number;
  /** Blast damage landed this second (MAX_BLAST_DPS). */
  blastSec?: number;
  /** Pool rooms: the stake is approved on chain (checked), then collected. */
  staked: boolean;
  collected: boolean;
}

/**
 * What a pool room writes down, so it can pick itself up again.
 *
 * A Durable Object with no sockets open is put away, and its memory with
 * it — timers included. A pool room everyone has left still has a fill
 * window to judge, a clock to run out, a pot to settle; those deadlines are
 * alarms (which do survive), and this is the state the alarm handler
 * restores before it acts. Free Play rooms are not written down: with
 * nobody in one there is nothing to finish.
 */
interface Persisted {
  dynamic?: boolean;
  mode: RoomMode;
  tier: string | null;
  phase: RoomPhase;
  seats: Omit<Seat, "ws">[];
  host: number;
  startsAt: number | null;
  endsAt: number | null;
  fillEndsAt: number | null;
  /** The first window ran out short (Room.overtime). Absent in rooms saved before it. */
  overtime?: boolean;
  matchId: string | null;
  /** Wallets that left while it filled, and when: their seats are still handed back after a restart (review 2026-10-06, R18). */
  departed?: [string, number][];
  seed: number;
  zoneIdx: number;
  zoneEndsAt: number;
  /** The room filled up once: it takes nobody new, even if a seat frees. */
  full?: boolean;
  /** When the match started on chain (collected_at), for the signed ranking. */
  startedOnChain?: number | null;
  winnerCount?: number;
}

interface RoomSummary {
  id: string;
  mode: RoomMode;
  tier: string | null;
  phase: RoomPhase;
  humans: number;
  /** First seatings so far (reconnects not counted); restarts from 0 if the room restarts. */
  seated?: number;
  /**
   * The networks of the latest first seatings, oldest first (index.ts
   * networkKey: a keyed hash, never an address), so the directory clears the
   * seat it promised each arrival's own network. The directory keeps and
   * lists none of them.
   */
  arrivals?: string[];
  seats: number;
  fillEndsAt: number | null;
  endsAt: number | null;
  closed?: boolean;
  /** The on-chain match, for a pool room that has opened one. */
  matchId?: string | null;
  /** A pool room that filled up: the directory sends nobody else to it. */
  full?: boolean;
  /** A pool room short of its minimum: its minute will start again, not lock. */
  short?: boolean;
}

export type HealthObservation =
  | { type: "start"; at: number; count: number }
  | { type: "damage"; at: number; slot: number; attacker: number; milli: number; gas: boolean }
  | { type: "heal" | "respawn"; at: number; slot: number }
  | { type: "finish"; at: number };

export class Room implements DurableObject {
  // An isolated test subclass can observe accepted transitions. No network or
  // wallet access on the game loop. Production has no observer installed.
  protected healthObserver?: (event: HealthObservation) => void;
  private id = "";
  private mode: RoomMode = "free";
  private tier: string | null = null;
  private seatCount = MAX_FIGHTERS;
  private decoys?: DecoyField;
  private seats: Seat[] = [];
  private phase: RoomPhase = "filling";
  private startsAt: number | null = null;
  private endsAt: number | null = null;
  private fillEndsAt: number | null = null;
  private host = -1;
  private seed = 0;
  private zoneIdx = 0;
  private zoneEndsAt = 0;
  private zones: { x: number; y: number; w: number; h: number }[] = [];
  private matchId: string | null = null;
  private opening: Promise<string> | null = null;
  private starting = false;
  /** The first window ran out short: the pool now starts as soon as it has its stakes (checkStake). */
  private overtime = false;
  private ending = false;
  /**
   * The room reached its seat count while filling. It stops taking players
   * there and then and keeps its countdown; a seat that frees afterwards is
   * not offered to anyone new (owner, 2026-09-29).
   */
  private full = false;
  /** The final whistle, set for the exact deadline. See scheduleEnd. */
  private endTimer: number | null = null;
  /** What the shot ledger saw in this room, for the directory's totals. */
  private combat = { checked: 0, legacy: 0, flagged: 0, reasons: {} as Record<string, number> };
  /** The latest reported state of each rat since the last flush, by slot. See STATE_FLUSH_MS. */
  private pendingStates = new Map<number, FighterState>();
  private flushTimer: number | null = null;
  private pickupsTaken = new Map<number, number>();
  private timer: number | null = null;
  private ready = false;
  private minPlayers = MIN_PLAYERS;
  /** Wallets that left this pool while it filled, and when (their on-chain seats are evicted). */
  private departed = new Map<string, number>();
  /** When the match started on chain (collected_at, unix seconds), as the site read it after the start. */
  private startedOnChain: number | null = null;
  private collectionProgress = 0;
  private winnerCount = 7;
  private dynamic = true;
  /** When each wallet first took a seat in this match (UNSTAKED_GRACE_MS); memory only. */
  private firstSeated = new Map<string, number>();
  /** Sign-ins being checked now (MAX_GREETINGS). */
  private greetings = 0;
  /** Kill times of each pair, attacker > victim, in the last two minutes (watchRepeatKill). */
  private repeatKills = new Map<string, number[]>();
  /** Wallets whose weapons were last answered from the directory's copy, not the site (seatFor). */
  private ownedStale = new Set<string>();
  /** Sockets open and not yet signed in (MAX_UNSIGNED): when each opened, whether it has said hello, and how to close it. */
  private unsigned = new Set<{ at: number; hello: () => boolean; close: () => void }>();
  /** When this room last picked itself up from storage, its shot ledgers lost. */
  private restoredAt = 0;
  /** Players seated here for the first time (not reconnects): the directory's seat promises (lobby.ts). */
  private seated = 0;
  /** Their networks, the latest forty (RoomSummary.arrivals). */
  private arrivals: string[] = [];
  /** Weapon lookups in flight, and their recent answers, per wallet. */
  private owning = new Map<string, Promise<number[] | null>>();
  private ownedCache = new Map<string, { at: number; weapons: number[] }>();
  /** When each wallet's weapons were last asked about, answered or not. */
  private ownedAsked = new Map<string, number>();
  /** Who the match is being opened for, while it is. */
  private openingFor: Seat | null = null;
  /** On-chain seats being handed back, by wallet: a returning player waits for theirs. */
  private evicting = new Map<string, Promise<unknown>>();

  /** Hand back the on-chain seats of wallets that left (escrow v2 evict). */
  private evictOnChain(wallets: string[]) {
    if (!this.matchId || !wallets.length) return;
    const started = Date.now();
    const pr = api(this.env, "/api/match/abandon", { id: this.matchId, evict: wallets }).then(
      () => {
        // Final for anyone whose last ticket had expired before this began:
        // tickets are made only while seated, so none can join again. The
        // list stays as long as a stale ticket can, not as long as the room.
        let pruned = false;
        for (const w of wallets) {
          const left = this.departed.get(w);
          if (left !== undefined && left + ADMIT_MS + JOIN_LANDS_MS < started) pruned = this.departed.delete(w) || pruned;
        }
        if (pruned) void this.persist();
      },
      () => {},
    );
    // Chained per wallet, so a returning player waits for every hand-back
    // in flight, not only the latest.
    for (const w of wallets) this.evicting.set(w, Promise.all([this.evicting.get(w), pr]));
    for (const w of wallets) {
      const mine = this.evicting.get(w);
      void mine?.then(() => {
        if (this.evicting.get(w) === mine) this.evicting.delete(w);
      });
    }
  }
  private matchMs = MATCH_SECONDS * 1000;
  /** Set when MATCH_SECONDS_OVERRIDE (a test knob) fixes every room's length. */
  private matchMsFixed = false;

  /** Once a room is over it stays over, even if something asks for it again. */
  private dead = false;

  constructor(
    private state: DurableObjectState,
    private env: Env,
  ) {
    this.minPlayers = Math.max(MIN_PLAYERS, Number(env.MIN_POOL_PLAYERS ?? MIN_PLAYERS) || MIN_PLAYERS);
    const override = Number(env.MATCH_SECONDS_OVERRIDE);
    if (Number.isFinite(override) && override > 0) {
      this.matchMs = override * 1000;
      this.matchMsFixed = true;
    }
  }

  /** Confirmed v7 seats set the duration at countdown. Preserve pre-v7 clocks. */
  private lengthForTier() {
    if (!this.matchMsFixed && this.mode === "pool") {
      this.matchMs = (this.dynamic ? MATCH_SECONDS : legacyMatchSecondsFor(this.tier)) * 1000;
    }
  }

  // ---------------------------------------------------------------- setup

  private async setup(id: string) {
    if (this.ready) return;
    this.ready = true;
    this.id = id || ((await this.state.storage.get<string>("id")) ?? "");
    if (id) void this.state.storage.put("id", id);
    // A pool room that has been closed is not opened again by a stray
    // request for it — an /info or a late join would otherwise start a fresh
    // fill window on a room the directory had already let go of.
    if (await this.state.storage.get<boolean>("closed")) {
      this.dead = true;
      this.phase = "cancelled";
      return;
    }
    const saved = await this.state.storage.get<Persisted>("room");
    if (saved) {
      this.mode = saved.mode;
      this.dynamic = saved.dynamic === true;
      if (!this.dynamic && saved.mode === "pool") this.minPlayers = 25;
      this.tier = saved.tier;
      this.lengthForTier();
      this.phase = saved.phase;
      this.seatCount = MAX_PLAYERS;
      this.zones = ARENA_SEWER.zones;
      // Everyone who was connected is not, now; they re-attach on hello.
      // Looks cleaned again: one saved before the room checked them would
      // otherwise come back as it was (security review, 2026-10-13).
      this.seats = saved.seats.map((s) => ({
        ...s,
        traits: cleanTraits(s.traits),
        gear: (s.gear ?? []).filter((g) => typeof g === "string" && !builtIn(g)),
        ws: null,
        connected: s.bot ? true : false,
        last: null,
      }));
      this.restoredAt = Date.now();
      this.host = -1;
      this.startsAt = saved.startsAt;
      this.endsAt = saved.endsAt;
      this.fillEndsAt = saved.fillEndsAt;
      this.overtime = saved.overtime === true;
      this.matchId = saved.matchId;
      this.startedOnChain = typeof saved.startedOnChain === "number" ? saved.startedOnChain : null;
      this.winnerCount = saved.winnerCount ?? 7;
      this.departed = new Map(Array.isArray(saved.departed) ? saved.departed : []);
      this.seed = saved.seed;
      this.zoneIdx = saved.zoneIdx;
      this.zoneEndsAt = saved.zoneEndsAt;
      this.full = !!saved.full;
      this.startTimer();
      this.scheduleAlarm();
      this.scheduleEnd();
      // Restarted after its end (paying out, see end()): closed as end()
      // would have, while the alarm finishes the payout.
      if (this.mode === "pool" && this.phase === "ended") setTimeout(() => this.close(), 30_000);
      return;
    }
    const m = /^(free|t\d)-\d+$/.exec(id);
    if (m && m[1] === "free") {
      this.mode = "free";
      this.tier = null;
      this.seatCount = MAX_FIGHTERS;
      this.zones = ARENA_YARDS.zones;
      for (let i = 0; i < this.seatCount; i++) this.seats.push(this.botSeat(i));
    } else {
      this.mode = "pool";
      this.tier = m ? m[1] : "t1";
      this.lengthForTier();
      this.seatCount = MAX_PLAYERS;
      this.zones = ARENA_SEWER.zones;
      this.fillEndsAt = Date.now() + FILL_MS;
    }
    this.seed = Math.floor(Math.random() * 2 ** 31);
    this.zoneIdx = Math.floor(Math.random() * this.zones.length);
    this.zoneEndsAt = Date.now() + ZONE_LIFETIME_MS;
    this.startTimer();
    this.scheduleAlarm();
    void this.persist();
    void this.publish();
  }

  /**
   * Write the room down (pool rooms only). Cheap; called on every change and
   * every few seconds live. `checkpoint`: the periodic one, written without
   * holding back the room's messages until it lands (a confirmed write does:
   * every five seconds the whole room's traffic paused, then came in a
   * burst; review, 2026-10-19). Changes that matter (seats, stakes, the
   * start, the end) still write confirmed.
   */
  private async persist(checkpoint = false) {
    if (this.mode !== "pool" || this.dead) return;
    const data: Persisted = {
      mode: this.mode,
      tier: this.tier,
      phase: this.phase,
      seats: this.seats.map(({ ws: _ws, shots: _shots, buckets: _buckets, trail: _trail, ammo: _ammo, stakeChecking: _checking, stakeQueued: _queued, ...rest }) => rest),
      host: this.host,
      startsAt: this.startsAt,
      endsAt: this.endsAt,
      fillEndsAt: this.fillEndsAt,
      overtime: this.overtime,
      matchId: this.matchId,
      startedOnChain: this.startedOnChain,
      winnerCount: this.winnerCount,
      dynamic: this.dynamic,
      departed: [...this.departed.entries()],
      seed: this.seed,
      zoneIdx: this.zoneIdx,
      zoneEndsAt: this.zoneEndsAt,
      full: this.full,
    };
    try {
      await this.state.storage.put("room", data, checkpoint ? { allowUnconfirmed: true } : undefined);
    } catch {
      /* storage hiccup: the next change writes again */
    }
  }

  /**
   * The next moment this room must act even if nobody is connected: the
   * fill judgement, the start, the end. Alarms survive the object being
   * put away; setInterval does not.
   */
  private scheduleAlarm() {
    if (this.mode !== "pool" || this.dead) return;
    const at =
      this.phase === "filling"
        ? this.fillEndsAt
        : this.phase === "locked"
          ? // Collecting. If the object is put away mid-way, pick it up again.
            Date.now() + 15_000
        : this.phase === "countdown"
          ? this.startsAt
          : this.phase === "live"
            ? this.endsAt
            : null;
    if (at) void this.state.storage.setAlarm(at + 500);
  }

  private botSeat(slot: number): Seat {
    const b = botSpec(slot);
    return {
      slot,
      name: b.name,
      traits: b.traits,
      arsenal: b.arsenal,
      weapon: b.weapon,
      gear: [],
      bot: true,
      connected: true,
      ws: null,
      joinedAt: 0,
      ...this.freshBody(),
      x: 0,
      y: 0,
      last: null,
      dmgSec: 0,
      dmgSecAt: 0,
      staked: false,
      collected: false,
    };
  }

  private freshBody() {
    return {
      hp: PLAYER_HP,
      firstKill: undefined, firstDeath: undefined, firstPoint: undefined,
      score: 0,
      kills: 0,
      deaths: 0,
      dead: false,
      respawnAt: 0,
      invulnUntil: 0,
    };
  }

  private startTimer() {
    if (this.timer !== null) return;
    this.timer = setInterval(() => this.tick(), 1000) as unknown as number;
  }

  private stopTimer() {
    if (this.timer === null) return;
    clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * The final whistle, at the exact deadline. The once-a-second tick could
   * be most of a second late, and the board kept moving in that time (owner,
   * 2026-09-28: "the match kept going after the timer hit zero").
   */
  private scheduleEnd() {
    if (this.endTimer !== null) clearTimeout(this.endTimer);
    this.endTimer = null;
    if (!this.endsAt || (this.phase !== "countdown" && this.phase !== "live")) return;
    this.endTimer = setTimeout(() => {
      this.endTimer = null;
      if (this.phase === "live") void this.end();
    }, Math.max(0, this.endsAt - Date.now())) as unknown as number;
  }

  /**
   * One line per thing worth reconstructing later, as JSON, into the Worker's
   * logs: who joined, left, dropped, was refused, what locked, who killed
   * whom, how it ended. Wallets are cut short; nothing else personal goes in.
   */
  private log(ev: string, fields: Record<string, unknown> = {}) {
    try {
      console.log(
        JSON.stringify({ t: Date.now(), room: this.id, mode: this.mode, tier: this.tier, match: this.matchId, phase: this.phase, ev, ...fields }),
      );
    } catch {
      /* a log line is never worth an exception */
    }
  }

  /** A refusal, logged at most once every few seconds per seat so a bad client cannot flood the log. */
  private reject(seat: Seat | undefined, what: string, fields: Record<string, unknown> = {}) {
    const now = Date.now();
    if (seat && now - (seat.rejectLoggedAt ?? 0) < 5000) return;
    if (seat) seat.rejectLoggedAt = now;
    this.log("reject", { what, slot: seat?.slot, wallet: short(seat?.wallet), ...fields });
  }

  // ---------------------------------------------------------------- http

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    // Asked after, or knocked on without a socket, a room nobody has opened
    // stays shut: opening one starts its clock, its alarm, a write and a
    // listing, and these cost an anonymous caller nothing to repeat
    // (security review, 2026-10-19). Nothing in the game asks /info.
    if (url.pathname.endsWith("/ws") && req.headers.get("upgrade") !== "websocket") return new Response("expected websocket", { status: 426 });
    if (url.pathname.endsWith("/info") && !this.ready && !(await this.state.storage.get("room")) && !(await this.state.storage.get("closed"))) {
      return new Response(JSON.stringify({ error: "not opened" }), { status: 404, headers: { "content-type": "application/json" } });
    }
    await this.setup(req.headers.get("x-room-id") ?? url.searchParams.get("room") ?? "free-1");

    if (url.pathname.endsWith("/ws")) {
      if (this.dead) return new Response("room closed", { status: 410 });
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
      this.accept(server, req.headers.get("x-network") ?? "unknown");
      return new Response(null, { status: 101, webSocket: client });
    }
    if (url.pathname.endsWith("/info")) {
      return new Response(JSON.stringify(this.summary()), { headers: { "content-type": "application/json" } });
    }
    // From the directory only (lobby.ts, /pool-staked): index.ts routes
    // nothing but /ws and /info here from outside.
    if (url.pathname === "/release" && req.method === "POST") {
      const b = (await req.json().catch(() => ({}))) as { wallet?: unknown; to?: unknown };
      if (typeof b.wallet === "string" && typeof b.to === "string") void this.release(b.wallet, b.to);
      return new Response(JSON.stringify({ ok: true }), { headers: { "content-type": "application/json" } });
    }
    return new Response("not found", { status: 404 });
  }

  private accept(ws: WebSocket, network = "unknown") {
    ws.accept();
    if (this.unsigned.size >= MAX_UNSIGNED) {
      let idlest: { at: number; close: () => void } | null = null;
      for (const u of this.unsigned) if (!u.hello() && (!idlest || u.at < idlest.at)) idlest = u;
      if (idlest) idlest.close();
      else {
        try {
          ws.close(1013, "The room is busy. Try again in a moment.");
        } catch {
          /* gone */
        }
        return;
      }
    }
    let helloSeen = false;
    // Closed as "try again later" (1013), which the game retries: a slow
    // phone on its way back in must not lose its seat for good.
    const entry = { at: Date.now(), hello: () => helloSeen, close: () => shut(1013, "no hello") };
    this.unsigned.add(entry);
    const signedOrGone = () => void this.unsigned.delete(entry);
    // This connection's one-time challenge, signed into its hello by current
    // builds: a sign-in captured from another connection does not carry it.
    const nonce = crypto.randomUUID();
    this.send(ws, { type: "challenge", nonce });
    let seat: Seat | null = null;
    // One sign-in at a time: a second hello while the first was still being
    // checked would have taken a second seat.
    let greeting_ = false;
    // Messages in the current second, for the flood limits.
    let second = 0;
    let count = 0;
    // Gone while the sign-in was still being checked: the seat it produces is
    // dropped as soon as it exists (review 2026-10-07: interrupted joins left
    // seats held by closed sockets).
    let closed = false;
    const shut = (code: number, why: string) => {
      closed = true;
      signedOrGone();
      try {
        ws.close(code, why);
      } catch {
        /* gone */
      }
    };
    // Signed in within this, or gone; it runs on while the sign-in is checked
    // (a slow sign-in waits on the site and the chain, so it is generous).
    const greeting = setTimeout(() => {
      if (!seat) shut(1013, "no hello");
    }, 30_000);
    ws.addEventListener("message", (ev) => {
      // Every frame counts toward the flood limits, whatever it holds, and
      // anything that is not the game's text closes the socket.
      const sec = Math.floor(Date.now() / 1000);
      if (sec !== second) {
        second = sec;
        count = 0;
      }
      if (++count > MSG_HARD_LIMIT) {
        this.reject(seat ?? undefined, "message flood; socket closed");
        shut(4004, "too many messages");
        return;
      }
      if (typeof ev.data !== "string" || ev.data.length > MAX_MESSAGE_CHARS) {
        shut(4005, "not a game message");
        return;
      }
      if (count > MSG_SOFT_LIMIT) return;
      // Before signing in, a game sends at most its positions and shots while
      // its sign-in is checked: a few dozen a second. Past PRE_HELLO_PER_SEC
      // the socket is told to try again, so an unsigned socket cannot spend
      // the room's message allowance at the full flood limit (security
      // review, 2026-10-19).
      if (!seat && count > PRE_HELLO_PER_SEC) {
        shut(1013, "too many messages before signing in");
        return;
      }
      // Before signing in only a hello is read. A reconnecting game keeps
      // sending its rat's position meanwhile (src/net/room.ts sends on any
      // open socket), so the rest is passed over unread, never held against it.
      if (!seat && !ev.data.startsWith('{"type":"hello"')) return;
      let msg: ClientMessage;
      try {
        msg = JSON.parse(ev.data) as ClientMessage;
      } catch {
        return;
      }
      if (!msg || typeof msg !== "object") return;
      if (!seat) {
        if (msg.type !== "hello" || greeting_) return;
        helloSeen = true;
        // Each sign-in asks the site about its wallet: only so many at once.
        if (this.greetings >= MAX_GREETINGS) {
          // "Try again later" (1013), which the game retries: a final refusal
          // here ended a paid player's way back in (security review, 2026-10-14).
          shut(1013, "The room is busy. Try again in a moment.");
          return;
        }
        greeting_ = true;
        this.greetings++;
        this.hello(ws, msg, () => !closed, nonce, network).then(
          (s) => {
            this.greetings--;
            greeting_ = false;
            if (closed) {
              if (s && s.ws === ws) this.dropped(s);
              return;
            }
            seat = s;
            if (s) {
              clearTimeout(greeting);
              signedOrGone();
            } else shut(4001, "refused");
          },
          () => {
            // A greeting that could not be read (a malformed wallet, say).
            this.greetings--;
            greeting_ = false;
            shut(4001, "refused");
          },
        );
        return;
      }
      if (seat.ws !== ws || this.seats[seat.slot] !== seat) return;
      this.onMessage(seat, msg);
    });
    const drop = () => {
      closed = true;
      clearTimeout(greeting);
      signedOrGone();
      if (seat && seat.ws === ws) this.dropped(seat);
    };
    ws.addEventListener("close", drop);
    ws.addEventListener("error", drop);
  }

  // ---------------------------------------------------------------- seats

  private send(ws: WebSocket | null, msg: ServerMessage) {
    if (!ws) return;
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      /* closing */
    }
  }

  private broadcast(msg: ServerMessage, except?: Seat) {
    const text = JSON.stringify(msg);
    for (const s of this.seats) {
      if (!s.ws || s === except) continue;
      try {
        s.ws.send(text);
      } catch {
        /* closing */
      }
    }
  }

  private info(s: Seat): SeatInfo {
    return {
      slot: s.slot,
      name: s.name,
      traits: s.traits,
      arsenal: s.arsenal,
      weapon: s.weapon,
      gear: s.gear,
      bot: s.bot,
      wallet: s.wallet,
      connected: s.connected,
    };
  }

  private humans() {
    return this.seats.filter((s) => !s.bot);
  }

  private scores(): Scores {
    const out: Scores = {};
    for (const s of this.seats) out[s.slot] = { score: s.score, kills: s.kills, deaths: s.deaths, hp: s.hp,
      firstKill: s.firstKill, firstDeath: s.firstDeath, firstPoint: s.firstPoint };
    return out;
  }

  private send_error(ws: WebSocket, msg: string, fatal = false) {
    this.send(ws, { type: "error", msg, fatal });
  }

  private async hello(
    ws: WebSocket,
    m: Extract<ClientMessage, { type: "hello" }>,
    alive: () => boolean = () => true,
    nonce?: string,
    network = "unknown",
  ): Promise<Seat | null> {
    if (this.mode === "pool" && this.dynamic && m.poolVersion !== 7) {
      this.send_error(ws, "Update RatPool to enter a 2–40 player pool.", true);
      return null;
    }
    if (m.v !== PROTOCOL_VERSION) {
      this.send_error(ws, "This game needs a refresh — the room server is newer.", true);
      return null;
    }
    // A build that signs the connection's challenge must sign this one; a
    // build from before it (no nonce) is accepted until ROOM_SIGNIN is
    // "challenge".
    const challenged = typeof m.nonce === "string";
    if (challenged ? m.nonce !== nonce : this.env.ROOM_SIGNIN === "challenge") {
      this.send_error(ws, challenged ? "The room did not accept the wallet's signature." : "Update RatPool to play.", true);
      return null;
    }
    if (!(await verifyRoomSignIn(this.id, m.wallet, m.sig, m.issued, challenged ? nonce : undefined))) {
      this.send_error(ws, "The room did not accept the wallet's signature.", true);
      return null;
    }
    // Gone while being checked: nothing is seated or replaced for a closed
    // socket (review 2026-10-07: a sign-in abandoned mid-check could take the
    // seat back from the same player's newer connection).
    if (!alive()) return null;
    if (this.phase === "ended" || this.phase === "cancelled") {
      if (this.mode === "pool") {
        this.send_error(ws, "This room is over.", true);
        return null;
      }
    }

    // Back straight after leaving: their old on-chain seat is still being
    // handed back. Waited for before the seat exists, so nothing (a refill
    // refreshing tickets) can hand the new seat a ticket whose join the
    // hand-back would then evict (review 2026-10-06).
    for (let pending = this.evicting.get(m.wallet); pending; pending = this.evicting.get(m.wallet)) await pending;
    // Back again: the same wallet gets its own seat, score and all.
    const mine = () => this.seats.find((s) => !s.bot && s.wallet === m.wallet) ?? null;
    // A newcomer to a pool that has no seat for them is turned away before
    // anything is asked of the site: refused players each used to cost a
    // signed lookup (review 2026-10-07).
    // A full pool first frees a seat that has waited too long for its stake.
    if (this.mode === "pool" && !mine() && this.phase === "filling" && (this.full || this.seats.length >= this.seatCount)) {
      this.freeStaleSeat();
    }
    if (this.mode === "pool" && !mine() && (this.phase !== "filling" || this.full || this.seats.length >= this.seatCount || this.unstakedFull(network))) {
      this.send_error(ws, "The room is full.", true);
      this.log("refused", { wallet: short(m.wallet), why: this.full ? "full" : this.phase });
      return null;
    }
    // Likewise a Free Play round with no seat to give (it has started and no
    // bot is left to stand aside).
    if (this.mode === "free" && !mine() && (this.phase !== "filling" || !this.seats.some((s) => s.bot))) {
      this.send_error(ws, this.phase !== "filling" ? "That round has started." : "The room is full.", true);
      this.log("refused", { wallet: short(m.wallet), why: this.phase });
      return null;
    }
    // A seat in a pool only for a player signed in with Google (owner,
    // 2026-10-14): a wallet made any other way is a script's. Proved by the
    // sign-in service's identity token (google.ts); counted for the stats,
    // and refused once ROOM_GOOGLE is "require". A player back in their own
    // seat was checked when they first took it.
    let account: string | undefined;
    if (this.mode === "pool" && !mine()) {
      const proved: { account?: string } = {};
      const google = await signedInWithGoogle(m.idt, m.wallet, this.env.PRIVY_APP_ID, Date.now(), proved);
      account = proved.account;
      void this.countNow(`google sign-in: ${google}`);
      if (google !== "ok" && google !== "unchecked" && this.env.ROOM_GOOGLE === "require") {
        this.send_error(ws, "Sign in with Google to play pools.", true);
        this.log("refused", { wallet: short(m.wallet), why: "google " + google });
        return null;
      }
      if (!alive()) return null;
    }
    // Only weapons this wallet owns come in with it (2026-09-30). Asked before
    // the seat is looked for, never between: two greetings from one wallet
    // both waiting on it each found no seat and took one (security audit
    // R06). Unknown ownership is the free weapons (seatFor).
    // Never longer than six seconds: unknown ownership is the free weapons
    // (seatFor), and a slow lookup used to outlast the sign-in deadline.
    const owned = mine() ? null : await this.ownedWeapons(m.wallet, cleanArsenal(m.arsenal));
    // A hand-back the refill started while ownership was asked is waited
    // for too, or it could land after this player's new seat (review 2026-10-06).
    for (let pending = this.evicting.get(m.wallet); pending; pending = this.evicting.get(m.wallet)) await pending;
    if (!alive()) return null;
    let seat: Seat | null = mine();
    const reconnect = !!seat;
    if (seat) {
      if (seat.ws && seat.ws !== ws) {
        try {
          seat.ws.close(4002, "signed in elsewhere");
        } catch {
          /* gone */
        }
      }
      seat.ws = ws;
      seat.connected = true;
      seat.droppedAt = undefined;
      seat.msgAt = undefined;
      seat.catchUpUntil = undefined;
      seat.leaving = false;
      seat.name = cleanName(m.name) || seat.name;
      seat.traits = cleanTraits(m.traits);
      seat.sim = Number(m.sim) || 0;
      seat.backAt = Date.now();
      // A game rebuilt on the way back starts its clips full.
      seat.ammo = undefined;
    } else {
      // A filling pool takes only so many seats with nothing staked from one
      // network: wallets cost nothing, and one caller signing in fresh ones
      // took every seat in a pool and kept it from filling (security review,
      // 2026-10-14). The directory promises a network three.
      // One seat for each account: a Google account with several wallets
      // linked took a seat with each, the one-person rule (owner,
      // 2026-10-14) passed by every one of them (security review,
      // 2026-10-19). Asked here, with nothing awaited between it and the
      // seat, so two of its wallets signing in at once cannot both pass.
      if (account && this.accountSeated(account, m.wallet)) {
        this.send_error(ws, "This account already has a seat in this pool.", true);
        this.log("refused", { wallet: short(m.wallet), why: "account seated" });
        return null;
      }
      seat = this.unstakedFull(network) ? null : this.seatFor(m, owned);
      if (seat) {
        seat.network = network;
        seat.account = account;
      }
      if (!seat) {
        this.send_error(ws, this.mode === "free" && this.phase !== "filling" ? "That round has started." : "The room is full.", true);
        this.log("refused", { wallet: short(m.wallet), why: this.full ? "full" : this.phase });
        return null;
      }
      seat.ws = ws;
      if (this.mode === "pool" && !this.firstSeated.has(m.wallet)) this.firstSeated.set(m.wallet, Date.now());
    }
    // Arriving is spawning. Protection used to start only at a respawn, so a
    // player dropped into a running Free Play room was fair game the instant
    // they appeared, and bots already aiming at the spawn killed them inside
    // a second. Longer than a respawn's: the phone is still loading the room.
    // A player back in their own seat keeps whatever protection it had:
    // granted afresh on every reconnect, it let a player reconnect every few
    // seconds and never be hittable (security review, 2026-09-29).
    if (!reconnect) seat.invulnUntil = Date.now() + JOIN_PROTECT_MS;
    if (!reconnect) {
      this.seated++;
      this.arrivals.push(seat.network ?? "unknown");
      if (this.arrivals.length > 40) this.arrivals.shift();
    }
    this.log("join", { slot: seat.slot, wallet: short(m.wallet), reconnect });
    await this.admitFor(seat);

    // The same welcome as everywhere else, the rat's own position included:
    // a copy of it here left that out, and a reload came back without it.
    this.send(ws, { type: "welcome", ...this.welcomeFor(seat) });
    // Rats whose games send nothing now (gone, or put away) were never seen
    // by a game arriving now, which kept them hidden at a guessed spawn while
    // the room had them standing where they were (review, 2026-10-12). Their
    // last state follows the welcome, at the room's position, as any state
    // would; the rest move on their next report anyway.
    // A room restarted mid-match keeps positions but not states (last), so
    // a rat seen before is sent from its position alone (review, 2026-10-13).
    if (this.phase === "live") {
      const known: FighterState[] = this.seats
        .filter((x) => x !== seat && !x.dead && (x.last || x.movedAt))
        .map((x) =>
          x.last
            ? { ...x.last, s: x.slot, x: x.x, y: x.y }
            : { s: x.slot, x: x.x, y: x.y, vx: 0, vy: 0, f: 1, ax: 1, ay: 0, w: x.weapon, c: 0, t: 0, d: 0, r: 0, g: 1 },
        );
      if (known.length) this.send(ws, { type: "state", from: -1, f: known });
    }
    // Older games rebuild the rat on a seat message; reconnects keep their body.
    if (!reconnect) this.broadcast({ type: "seat", seat: this.info(seat) }, seat);
    this.electHost();
    void this.persist();
    void this.publish();

    // A pool room opens its on-chain match the moment someone is in it, so
    // the seat can be staked; the id follows in the next phase message.
    if (this.mode === "pool" && !this.matchId) void this.openMatch(seat);
    // Free Play waits like a pool (owner, 2026-09-28): the first player in opens
    // a minute for others to join, bots take the seats nobody did, and everyone
    // starts together. Nobody is dropped into a round already running.
    if (this.mode === "free" && this.phase === "filling" && !this.fillEndsAt) this.openFill();
    return seat;
  }

  /** A seat for a newcomer: a bot's, in Free Play; a fresh one, in a pool room. */
  /**
   * The weapons a wallet may bring: the free ones and what it has a purchase
   * record for (api/match/status.ts). Asked three times; each answer is kept
   * by the directory, and if the records cannot be read now, the last answer
   * the server had for this wallet stands in. Null only when there has never
   * been one: seatFor() then gives a pool rat the free weapons alone (money
   * is at stake there) and a Free Play rat what its game claims (2026-09-30:
   * this used to take the claim everywhere, so an outage let anyone bring
   * any gun into a pool).
   */
  /**
   * The weapons a wallet owns: one lookup per wallet at a time, and an answer
   * kept for a minute. Every greeting used to ask the site afresh, so one
   * wallet opening many sockets made the room ask many times (review
   * 2026-10-08).
   */
  private ownedWeapons(wallet: string, claimed: number[] = []): Promise<number[] | null> {
    const hit = this.ownedCache.get(wallet);
    const age = hit ? Date.now() - hit.at : Infinity;
    // A weapon the last answer lacks may have been bought since: asked
    // again, but at most every five seconds, so claiming guns one does not
    // own cannot turn the cache back into a lookup per greeting.
    const lacks = !!hit && claimed.some((w) => !hit.weapons.includes(w));
    if (hit && age < OWNED_CACHE_MS && !(lacks && age > 5_000)) return Promise.resolve(hit.weapons);
    const pending = this.owning.get(wallet);
    if (pending) return pending;
    // Asked within five seconds, answered or not: the last answer, or none.
    // A failed lookup used to be retried at once (review 2026-10-08).
    const now = Date.now();
    if (now - (this.ownedAsked.get(wallet) ?? 0) < 5_000) return Promise.resolve(hit?.weapons ?? null);
    if (this.ownedAsked.size > 500) this.ownedAsked.clear();
    this.ownedAsked.set(wallet, now);
    const run = this.lookUpOwnedWeapons(wallet)
      .then((weapons) => {
        if (weapons) {
          if (this.ownedCache.size > 500) this.ownedCache.clear();
          this.ownedCache.set(wallet, { at: Date.now(), weapons });
        }
        return weapons;
      })
      .finally(() => this.owning.delete(wallet));
    this.owning.set(wallet, run);
    return run;
  }

  private async lookUpOwnedWeapons(wallet: string): Promise<number[] | null> {
    const lobby = this.env.LOBBY.get(this.env.LOBBY.idFromName("main"));
    // Six seconds in all, inside the sign-in's time: the site gets the first
    // four and a half, and what was last confirmed always gets its turn. A cap
    // on the whole lookup used to cut it off before that, and a player who had
    // paid fought the round with the free weapons (review 2026-10-08).
    const siteUntil = Date.now() + 4500;
    const within = <T,>(p: Promise<T>, ms: number) =>
      Promise.race([p, new Promise<never>((_, no) => setTimeout(() => no(new Error("slow")), Math.max(1, ms)))]);
    const kept = (body: object) =>
      within(
        lobby.fetch("https://lobby/owned", { method: "POST", body: JSON.stringify(body) }).then((r) => r.json() as Promise<{ weapons?: number[] | null }>),
        1500,
      );
    for (let i = 0; i < 3 && Date.now() < siteUntil; i++) {
      try {
        const r = await within(api<{ weapons: number[] | null }>(this.env, "/api/match/status", { owner: wallet }), siteUntil - Date.now());
        if (Array.isArray(r.weapons)) {
          await kept({ wallet, weapons: r.weapons }).catch(() => {});
          this.ownedStale.delete(wallet);
          return r.weapons;
        }
      } catch {
        /* asked again below */
      }
      if (i < 2 && Date.now() + 400 * (i + 1) < siteUntil) await new Promise((z) => setTimeout(z, 400 * (i + 1)));
    }
    try {
      const r = await kept({ wallet });
      if (Array.isArray(r.weapons)) {
        this.log("arsenal-from-last-known", { wallet: short(wallet) });
        if (this.ownedStale.size > 500) this.ownedStale.clear();
        this.ownedStale.add(wallet);
        return r.weapons;
      }
    } catch {
      /* the directory is a convenience */
    }
    return null;
  }

  /** A filling pool's seats with nothing staked from this network are at MAX_UNSTAKED_PER_NETWORK. */
  private unstakedFull(network: string): boolean {
    if (this.mode !== "pool" || network === "unknown") return false;
    return this.seats.filter((s) => !s.bot && !s.staked && s.network === network).length >= MAX_UNSTAKED_PER_NETWORK;
  }

  private seatFor(m: Extract<ClientMessage, { type: "hello" }>, owned: number[] | null = null): Seat | null {
    // Only weapons the game has, a held weapon from among them, and gear as
    // short labels: a bad index here crashed every other game in the room
    // when it drew the rat (security review, 2026-09-29).
    const claimed = cleanArsenal(m.arsenal);
    const kept = owned
      ? claimed.filter((w) => owned.includes(w))
      : this.mode === "pool"
        ? claimed.filter((w) => FREE_WEAPONS.includes(w))
        : claimed;
    const arsenal = kept.length ? kept : [0];
    if (!owned) this.log("arsenal-unverified", { wallet: short(m.wallet), claimed, kept: arsenal });
    else if (kept.length !== claimed.length) this.log("arsenal-trimmed", { wallet: short(m.wallet), claimed, owned });
    const held = weaponIndex(m.weapon);
    const fields = {
      name: cleanName(m.name) || "Rat",
      traits: cleanTraits(m.traits),
      arsenal,
      // Known only from the site's own answer: the directory's last-known
      // copy, used when the site is slow, can predate a purchase.
      armsKnown: owned !== null && !this.ownedStale.has(m.wallet),
      weapon: held !== null && arsenal.includes(held) ? held : arsenal[0],
      gear: Array.isArray(m.gear) ? m.gear.filter((g): g is string => typeof g === "string" && g.length <= 32 && !builtIn(g)).slice(0, 12) : [],
      sim: Number(m.sim) || 0,
      bot: false,
      wallet: m.wallet,
      connected: true,
      joinedAt: Date.now(),
    };
    if (this.mode === "free") {
      if (this.phase !== "filling") return null; // the round has started: wait for the next one
      const bot = this.seats.find((s) => s.bot);
      if (!bot) return null;
      Object.assign(bot, fields, this.freshBody(), { staked: false, collected: false });
      return bot;
    }
    if (this.phase !== "filling" || this.full || this.seats.length >= this.seatCount) return null;
    // Nobody new once the window is up, the few seconds waited for a stake
    // check included: a pool whose time is up takes nobody (owner,
    // 2026-10-18). A refill opens a new window.
    if (this.mode === "pool" && this.fillEndsAt && Date.now() >= this.fillEndsAt) return null;
    const seat: Seat = {
      slot: this.seats.length,
      ...fields,
      ws: null,
      ...this.freshBody(),
      x: 0,
      y: 0,
      last: null,
      dmgSec: 0,
      dmgSecAt: 0,
      staked: false,
      collected: false,
    };
    this.seats.push(seat);
    if (this.seats.length >= this.seatCount) {
      this.full = true;
      this.log("full", { seats: this.seats.length });
    }
    return seat;
  }

  private dropped(seat: Seat) {
    seat.ws = null;
    this.log("drop", { slot: seat.slot, wallet: short(seat.wallet), quit: !!seat.leaving });
    if (this.mode === "free") {
      if ((this.phase === "countdown" || this.phase === "live") && !seat.leaving) {
        // A lost connection: the seat waits for them (see RECONNECT_GRACE_MS).
        seat.connected = false;
        seat.droppedAt = Date.now();
      } else {
        // Gone for good, a Quit or a room not yet started: the seat goes back
        // to a bot, which the host picks up where the rat stood.
        this.replaceWithBot(seat);
        if (this.humans().filter((s) => s.connected).length === 0) this.idle();
      }
    } else {
      // A staked rat stays in the room, where anyone can kill it, until the
      // clock ends. An unstaked one just leaves.
      if (this.phase === "filling" && !seat.staked) {
        this.removeSeat(seat);
      } else {
        seat.connected = false;
        seat.zonePositionAt = undefined;
        if (this.phase === "filling") this.broadcast({ type: "gone", slot: seat.slot, seat: this.info(seat) });
      }
    }
    this.electHost();
    void this.persist();
    void this.publish();
  }

  /** An unstaked pool seat past its grace, with no stake check under way. */
  private isStale(s: Seat, now = Date.now()) {
    if (this.mode !== "pool" || this.phase !== "filling" || s.bot || s.staked) return false;
    const since = (s.wallet && this.firstSeated.get(s.wallet)) || s.joinedAt;
    const waited = now - since;
    // A check under way earns time, but only so much.
    if (s.stakeChecking || s.stakeQueued) return waited > UNSTAKED_HARD_MS;
    return waited > UNSTAKED_GRACE_MS;
  }

  /** The longest-waiting stale seat makes way, if there is one. */
  private freeStaleSeat() {
    const now = Date.now();
    const stale = this.seats.filter((s) => this.isStale(s, now)).sort((a, b) => a.joinedAt - b.joinedAt)[0];
    if (stale) this.freeSeat(stale);
  }

  private freeSeat(s: Seat) {
    this.log("unstaked-freed", { slot: s.slot, wallet: short(s.wallet) });
    const ws = s.ws;
    this.send_error(ws!, "Your seat was freed because no stake arrived.", true);
    s.ws = null;
    this.removeSeat(s);
    try {
      ws?.close(4007, "no stake");
    } catch {
      /* gone */
    }
    this.full = this.seats.length >= this.seatCount;
    this.broadcast(this.phaseMessage());
    void this.persist();
    void this.publish();
  }

  /** A pool seat leaves a room still filling: gone from the list, everyone after it renumbered. */
  private removeSeat(seat: Seat) {
    // Gone from the room, gone from the match: an on-chain seat its ticket
    // took, or a leave that never landed, is handed back so nobody can keep
    // seats the room no longer has (escrow v2 evict; the site checks the chain).
    if (this.mode === "pool" && this.phase === "filling" && this.matchId && seat.wallet) {
      this.departed.set(seat.wallet, Date.now());
      this.evictOnChain([seat.wallet]);
      void this.persist();
    }
    this.seats = this.seats.filter((s) => s !== seat);
    this.seats.forEach((s, i) => (s.slot = i));
    this.broadcast({ type: "gone", slot: seat.slot, seat: null });
    // Slots moved; everyone learns the new order.
    for (const s of this.seats) this.send(s.ws, { type: "welcome", ...this.welcomeFor(s) });
    // The last one out: the room and its on-chain match go the way of any
    // cancelled room. Closing it outright left the match open on chain with
    // the platform's rent in it (security review, 2026-09-29).
    if (this.seats.length === 0) this.cancel();
  }

  /**
   * This wallet has since staked into another pool (the directory says so),
   * which replaced its approval here on chain: its seat would only fall away
   * at the lock, after holding a place someone else could have taken. It
   * goes now, as if it had left, while this pool can still fill it (owner,
   * 2026-10-07: one wallet, one pool). A pool that has locked keeps it; its
   * collection skips a stake it can no longer take.
   */
  private async release(wallet: string, to: string) {
    if (this.mode !== "pool" || this.phase !== "filling" || to === this.id || !this.matchId) return;
    // Only a staked seat: a seat with no stake here holds nothing to replace,
    // and may be the player coming back, their new stake not landed yet
    // (review 2026-10-08).
    const seat = this.seats.find((s) => !s.bot && s.wallet === wallet);
    if (!seat || !seat.staked) return;
    // Only when the chain agrees the stake here can no longer be taken: the
    // directory hears of stakes in the order its messages arrive, not the
    // order they landed, and a player may have come back here since (review
    // 2026-10-07). Anything short of a clear "no" keeps the seat.
    const matchId = this.matchId;
    let approvedHere: boolean | null | undefined;
    try {
      ({ approvedHere } = await api<{ approvedHere?: boolean | null }>(this.env, "/api/match/status", { id: matchId, approved: wallet }));
    } catch {
      return;
    }
    if (approvedHere !== false) return;
    if (this.matchId !== matchId || this.phase !== "filling" || !this.seats.includes(seat) || !seat.staked) return;
    this.log("moved", { slot: seat.slot, wallet: short(wallet), to });
    const ws = seat.ws;
    this.send_error(ws!, "You joined another pool.", true);
    seat.staked = false;
    // Off the seat before the socket closes, so the close does not count as a drop as well.
    seat.ws = null;
    this.removeSeat(seat);
    try {
      ws?.close(1000, "joined another pool");
    } catch {
      /* gone */
    }
    this.electHost();
    this.broadcast(this.phaseMessage());
    void this.persist();
    void this.publish();
  }

  /** A Free Play seat handed to a bot, which carries on in the same body: same spot, same life, same score. */
  private replaceWithBot(s: Seat) {
    const replacement = this.botSeat(s.slot);
    Object.assign(replacement, {
      x: s.x,
      y: s.y,
      last: s.last,
      movedAt: s.movedAt,
      hp: s.hp,
      dead: s.dead,
      respawnAt: s.respawnAt,
      invulnUntil: s.invulnUntil,
      score: s.score,
      kills: s.kills,
      deaths: s.deaths,
    });
    this.seats[s.slot] = replacement;
    this.broadcast({ type: "gone", slot: s.slot, seat: this.info(replacement) });
  }

  /**
   * The player asked to go. What that means depends on where the room is
   * (owner, 2026-09-29):
   *
   *   filling   a real leave. A staked player is let go only once their stake
   *             is off the chain, or collection would take it anyway and they
   *             would be ranked in a match they never played (the owner's
   *             twenty points, 28 Sep). The answer is "left", or an error
   *             saying why not.
   *   locked    refused: the list is final and the stakes are being taken.
   *   later     a quit. The seat stays on the board to the end.
   *
   * Free Play hands the seat to a bot at once.
   */
  private async leave(seat: Seat) {
    const ws = seat.ws;
    const closeIt = () => {
      try {
        ws?.close(1000, "left");
      } catch {
        /* gone */
      }
    };
    if (this.mode === "free") {
      seat.leaving = true;
      closeIt();
      return;
    }
    if (this.phase === "locked") {
      this.send_error(ws!, "The pool has locked. You're in this match.");
      this.log("leave-refused", { slot: seat.slot, wallet: short(seat.wallet), why: "locked" });
      return;
    }
    if (this.phase !== "filling") {
      closeIt();
      return;
    }
    if (seat.staked) {
      // A staked player may always go before the lock (2026-10-05: players
      // were held here by a revoke that had landed, or that their phone had
      // lost track of). Collection takes only the wallets still seated
      // (judgeFill), so an approval left behind is never spent. The chain is
      // asked only to note whether one was, after the seat is gone: waiting
      // on the answer first let the room lock meanwhile and hold the player
      // in (review 2026-10-06).
      const { slot, wallet } = seat;
      void api<{ players: { wallet: string; status: string }[] }>(this.env, "/api/match/status", { id: this.matchId }).then(
        (r) => {
          if (r.players.some((p) => p.wallet === wallet && p.status === "joined")) this.log("left-approved", { slot, wallet: short(wallet), known: true });
        },
        () => this.log("left-approved", { slot, wallet: short(wallet), known: false }),
      );
      seat.staked = false;
    }
    this.log("leave", { slot: seat.slot, wallet: short(seat.wallet) });
    this.send(seat.ws ?? ws, { type: "left" });
    // Off the seat before the socket closes, so the close does not count as a drop as well.
    seat.ws = null;
    this.removeSeat(seat);
    closeIt();
    this.electHost();
    this.broadcast(this.phaseMessage());
    void this.persist();
    void this.publish();
  }

  private welcomeFor(s: Seat) {
    return {
      you: s.slot,
      room: { id: this.id, mode: this.mode, tier: this.tier, matchId: this.matchId, seats: this.seatCount },
      seats: this.seats.map((x) => this.info(x)),
      host: this.host,
      phase: this.phase,
      now: Date.now(),
      startsAt: this.startsAt,
      endsAt: this.endsAt,
      zone: this.phase === "live" ? { idx: this.zoneIdx, endsAt: this.zoneEndsAt } : null,
      scores: this.scores(),
      staked: this.seats.filter((x) => x.staked).length,
      collected: this.collectionProgress || this.seats.filter((x) => x.collected).length,
      fillEndsAt: this.fillEndsAt,
      seed: this.seed,
      admit: s.admit && s.admit.match === this.matchId ? s.admit : undefined,
      // Where the room has this rat, so a game rebuilt mid-match (a reload,
      // another device) puts it back there: dealt a fresh spawn instead, the
      // room refused its every move as a jump, and its hits with them (41 in
      // one match of the tester session, 2026-10-14).
      at: this.phase === "live" && s.last && !s.dead ? { x: Math.round(s.x), y: Math.round(s.y) } : undefined,
    };
  }

  /**
   * A pool seat's admission ticket: match, wallet and expiry signed with the
   * secret the site shares, which the sponsor checks before it co-signs the
   * seat's join (escrow v2: no on-chain seat the room did not give). Made
   * ahead of the welcome that carries it, and again before it runs low.
   */
  private async admitFor(s: Seat): Promise<boolean> {
    if (this.mode !== "pool" || !this.matchId || !s.wallet) return false;
    const now = Date.now();
    if (s.admit && s.admit.match === this.matchId && s.admit.exp - now > ADMIT_REFRESH_MS) return false;
    const exp = now + ADMIT_MS;
    // The room's own key when it has one, the shared secret otherwise (api.ts signAsRoom).
    const signed = await signAsRoom(this.env, `admit\n${this.matchId}\n${s.wallet}\n${exp}`);
    if (!signed) return false;
    s.admit = { match: this.matchId, exp, sig: signed.sig };
    return true;
  }

  /**
   * The bots' owner: the longest-seated player whose game is running. The
   * bots live in their owner's game, so an owner who is connected but not
   * playing — phone locked, app in the background — froze every bot in the
   * room, and a single kill took first (owner, 2026-09-28). A working owner
   * keeps them; a quiet one hands them on at the next tick.
   */
  private electHost() {
    const now = Date.now();
    const everyone = this.seats.filter((s) => !s.bot && s.ws);
    // An old build runs the bots under old physics; a current game here always gets them.
    const current_ = everyone.filter((s) => (s.sim ?? 0) >= SIM_VERSION);
    const humans = current_.length ? current_ : everyone;
    const running = (s: Seat) => now - (s.heardAt ?? 0) < HOST_QUIET_MS;
    const current = humans.find((s) => s.slot === this.host);
    const anyRunning = humans.some(running);
    if (current && (running(current) || !anyRunning)) return;
    const candidates = (anyRunning ? humans.filter(running) : humans).sort((a, b) => a.joinedAt - b.joinedAt);
    const next = candidates[0]?.slot ?? -1;
    if (next === this.host) return;
    this.host = next;
    for (const b of this.seats) if (b.bot) b.ammo = undefined;
    this.log("host", { slot: next });
    this.broadcast({ type: "host", slot: next });
  }

  /** Nobody home: a Free Play room goes quiet until someone comes. */
  private idle() {
    this.phase = "filling";
    this.startsAt = null;
    this.endsAt = null;
    this.fillEndsAt = null;
    this.host = -1;
    for (let i = 0; i < this.seats.length; i++) this.seats[i] = this.botSeat(i);
    this.pickupsTaken.clear();
    this.stopTimer();
    if (this.endTimer !== null) clearTimeout(this.endTimer);
    this.endTimer = null;
    this.log("idle");
    void this.publish();
  }

  // ---------------------------------------------------------------- messages

  private owns(seat: Seat, slot: number): boolean {
    if (slot === seat.slot) return true;
    const s = this.seats[slot];
    return !!s && s.bot && seat.slot === this.host;
  }

  private onMessage(seat: Seat, msg: ClientMessage) {
    const now = Date.now();
    if (seat.msgAt !== undefined && now - seat.msgAt > STALL_MS) seat.catchUpUntil = now + CATCH_UP_MS;
    seat.msgAt = now;
    if (now < (seat.catchUpUntil ?? 0)) {
      if (msg.type === "hit") return;
      if (msg.type === "ev" && (msg.e?.k === "fire" || msg.e?.k === "nade" || msg.e?.k === "melee")) {
        // Its number kept, so a hit from it landing after the catch-up is
        // counted as the stall's, not as a shot never fired (whyNoShot).
        const id = (msg.e as { id?: unknown }).id;
        if (Number.isInteger(id)) {
          const v = (seat.voided ??= []);
          v.push(id as number);
          if (v.length > 64) v.shift();
        }
        return;
      }
    }
    switch (msg.type) {
      case "ping":
        this.send(seat.ws, { type: "pong", t: msg.t, now: Date.now() });
        return;
      case "state": {
        if (!Array.isArray(msg.f) || msg.f.length > MAX_FIGHTERS + 8) return;
        seat.heardAt = now;
        // Only what the sender owns, only sane numbers, and only where a rat
        // could have got to since the room last saw it. What is relayed is
        // the checked copy, never the sender's own object.
        const mine: FighterState[] = [];
        // One report per rat per packet, the last: each extra copy was
        // measured from the one before it with no time between, and bought a
        // stride's allowance again (security review, 2026-10-13).
        const latest = new Map<unknown, unknown>();
        for (const raw of msg.f) latest.set((raw as { s?: unknown } | null)?.s, raw);
        for (const raw of latest.values()) {
          const f = this.cleanState(raw);
          if (!f || !this.owns(seat, f.s)) continue;
          const s = this.seats[f.s];
          if (!s) continue;
          if (!this.plausibleMove(s, f, now)) {
            this.reject(seat, "position out of reach", { rat: f.s });
            continue;
          }
          this.watchMove(s, f, now);
          s.x = f.x;
          s.y = f.y;
          s.last = f;
          s.movedAt = now;
          s.zonePositionAt = now;
          this.remember(s, now, f.vx, f.vy);
          mine.push(f);
        }
        if (mine.length) {
          for (const f of mine) this.pendingStates.set(f.s, f);
          const delay = this.mode === "pool" && this.seats.length <= 4 ? SMALL_POOL_FLUSH_MS : STATE_FLUSH_MS;
          this.flushTimer ??= setTimeout(() => this.flushStates(), delay) as unknown as number;
        }
        return;
      }
      case "ev":
        this.onEvent(seat, msg.e);
        return;
      case "hit":
        this.onHit(seat, msg);
        return;
      case "staked":
        // The game says it once, and again when the player taps Check again.
        seat.stakeTries = 0;
        void this.checkStake(seat);
        return;
      case "leave":
        void this.leave(seat);
        return;
      case "perf": {
        // How smoothly each phone ran, counted in bands for the stats page,
        // once a match per seat and never acted on (owner, 2026-10-06).
        const fps = Number(msg.fps);
        if (seat.perfAt === this.startsAt || !Number.isFinite(fps) || fps <= 0 || fps > 240) return;
        seat.perfAt = this.startsAt;
        const band = fps < 20 ? "under 20" : fps < 30 ? "20 to 30" : fps < 45 ? "30 to 45" : "45 and up";
        const why = `frame rate ${band} (watch only)`;
        this.combat.reasons[why] = (this.combat.reasons[why] ?? 0) + 1;
        return;
      }
      case "stall": {
        // The game stood still on this phone with its screen showing:
        // counted in bands for the stats page, five a seat a match, never
        // acted on (owner, 2026-10-08: a freeze late in a Free Play match).
        const ms = Number(msg.ms);
        if (!Number.isFinite(ms) || ms < 1000 || ms > 600_000) return;
        seat.stallCount = seat.stallMatch === this.startsAt ? (seat.stallCount ?? 0) + 1 : 1;
        seat.stallMatch = this.startsAt;
        if (seat.stallCount > 5) return;
        const band = ms < 2000 ? "1 to 2 s" : ms < 5000 ? "2 to 5 s" : "5 s and up";
        const why = `stood still ${band} (watch only)`;
        this.combat.reasons[why] = (this.combat.reasons[why] ?? 0) + 1;
        const rats = Number(msg.rats);
        const left = Number(msg.left);
        this.log("stall", {
          slot: seat.slot,
          ms: Math.round(ms),
          rats: Number.isFinite(rats) ? Math.round(rats) : null,
          left: Number.isFinite(left) ? Math.round(left) : null,
          humans: this.humans().length,
        });
        return;
      }
      case "gl": {
        // A phone whose game lost its picture (lost), got it back (restored),
        // reloaded to recover it (reloaded) or is drawing without graphics
        // acceleration (canvas). Counted for the stats page, a few per seat
        // per match, never acted on (owner, 2026-10-07: the screen went white
        // mid-match).
        const ev = msg.ev;
        if (ev !== "lost" && ev !== "restored" && ev !== "reloaded" && ev !== "canvas") return;
        seat.glCount = seat.glMatch === this.startsAt ? (seat.glCount ?? 0) + 1 : 1;
        seat.glMatch = this.startsAt;
        if (seat.glCount > 8) return;
        const why = `graphics ${ev} (watch only)`;
        this.combat.reasons[why] = (this.combat.reasons[why] ?? 0) + 1;
        this.log("graphics", { slot: seat.slot, ev });
        return;
      }
      default:
        return;
    }
  }

  /**
   * Every rat's latest position, to everyone, in one message each: all but
   * the rats that player's own game runs (their own, and the bots when it is
   * the host). Games already take a list of states in one message, so older
   * builds read this unchanged.
   */
  private flushStates() {
    this.flushTimer = null;
    if (!this.pendingStates.size) return;
    const all = [...this.pendingStates.values()];
    this.pendingStates.clear();
    const now = Date.now();
    // Each rat written out once, not once per player it goes to (review,
    // 2026-10-19: at forty, 1,600 writes a flush for 40 rats).
    const text = all.map((f) => JSON.stringify(f));
    for (const s of this.seats) {
      if (!s.ws) continue;
      const sent = (s.farSentAt ??= new Map());
      const { cx, cy } = this.viewOf(s);
      const theirs: string[] = [];
      for (let i = 0; i < all.length; i++) {
        const f = all[i];
        if (this.owns(s, f.s)) continue;
        // Pools only: they have no bots, whose host needs everyone near any
        // of them at full rate. Near this view (or its position not known
        // yet): every flush.
        if (this.mode === "pool" && (Math.abs(f.x - cx) > FAR_X || Math.abs(f.y - cy) > FAR_Y)) {
          if (now - (sent.get(f.s) ?? 0) < FAR_EVERY_MS) continue;
          sent.set(f.s, now);
        }
        theirs.push(text[i]);
      }
      if (!theirs.length) continue;
      try {
        s.ws.send(`{"type":"state","from":-1,"f":[${theirs.join(",")}]}`);
      } catch {
        /* closing */
      }
    }
  }

  /**
   * Where a player's camera looks: on them, except where its bounds stop it
   * near the arena's edges (ArenaScene cam.setBounds), so a rat on their
   * screen is never counted as far.
   */
  private viewOf(s: Seat): { cx: number; cy: number } {
    const world = this.arena().world;
    return {
      cx: Math.min(Math.max(s.x, VIEW_HALF_X - CAM_OVERSCAN.x), world.w + CAM_OVERSCAN.x - VIEW_HALF_X),
      cy: Math.min(Math.max(s.y, VIEW_HALF_Y - CAM_OVERSCAN.top), world.h + CAM_OVERSCAN.bottom - VIEW_HALF_Y),
    };
  }

  /**
   * An event to everyone but its sender. In a pool, a shot goes only to the
   * players whose view its rounds could reach, or whose ears (off screen, a
   * game plays a shot only within its weapon's range: ArenaScene fireSound):
   * at forty rats every phone drew and played every shot of the match
   * (review, 2026-10-19). A rocket flies four seconds and so nearly always
   * goes; throws, swings and everything else always do (a gas cloud lingers
   * where a player may walk into it).
   */
  private relayEvent(e: FighterEvent, from: Seat) {
    const text = JSON.stringify({ type: "ev", e, at: Date.now() });
    let reach = Infinity;
    let fx = 0, fy = 0;
    if (this.mode === "pool" && e.k === "fire") {
      const w = WEAPONS[e.w];
      if (w) reach = (w.splashRadius ? w.bulletSpeed * ROCKET_LIFE_S + w.splashRadius : Math.min(w.range, w.bulletSpeed * BULLET_LIFE_S)) + SHOT_RELAY_SLACK;
      fx = e.x;
      fy = e.y;
    }
    for (const s of this.seats) {
      if (!s.ws || s === from) continue;
      if (reach !== Infinity && s.last) {
        const { cx, cy } = this.viewOf(s);
        if (Math.abs(fx - cx) > VIEW_HALF_X + reach || Math.abs(fy - cy) > VIEW_HALF_Y + reach) continue;
      }
      try {
        s.ws.send(text);
      } catch {
        /* closing */
      }
    }
  }

  /** The arena this room plays on, the same one the games pick. */
  private arena() {
    return this.mode === "free" ? ARENA_YARDS : ARENA_SEWER;
  }

  /** A reported rat, with every field checked and nothing extra carried along. */
  private cleanState(raw: unknown): FighterState | null {
    if (!raw || typeof raw !== "object") return null;
    const f = raw as Record<string, unknown>;
    if (!Number.isInteger(f.s)) return null;
    if (![f.x, f.y, f.vx, f.vy, f.ax, f.ay].every(finite)) return null;
    const vx = f.vx as number, vy = f.vy as number, ax = f.ax as number, ay = f.ay as number;
    if (Math.abs(vx) > 3000 || Math.abs(vy) > 3000 || Math.abs(ax) > 2 || Math.abs(ay) > 2) return null;
    const bit = (v: unknown): 0 | 1 => (v ? 1 : 0);
    return {
      s: f.s as number,
      x: Math.round(f.x as number),
      y: Math.round(f.y as number),
      vx: Math.round(vx),
      vy: Math.round(vy),
      f: (f.f as number) < 0 ? -1 : 1,
      ax: +ax.toFixed(3),
      ay: +ay.toFixed(3),
      w: weaponIndex(f.w) ?? 0,
      c: bit(f.c),
      t: bit(f.t),
      d: bit(f.d),
      r: bit(f.r),
      g: bit(f.g),
      // The sender's clock, for smoothing only (src/arena/puppetTrail.ts).
      ...(Number.isInteger(f.ts) && (f.ts as number) >= 0 && (f.ts as number) < 2 ** 31 ? { ts: f.ts as number } : {}),
    };
  }

  /**
   * Could the rat be here? Inside the world, and no further from where the
   * room last saw it than the fastest rat could have gone since. A rat lying
   * dead, or not yet seen, may be anywhere; it stands up at a spawn point
   * (checked in onEvent) and is measured from there.
   */
  private plausibleMove(s: Seat, f: FighterState, now: number): boolean {
    const world = this.arena().world;
    if (f.x < -200 || f.x > world.w + 200 || f.y < -800 || f.y > world.h + 300) return false;
    if (s.dead || !s.last || !s.movedAt) return true;
    const dt = (now - s.movedAt) / 1000;
    return Math.hypot(f.x - s.x, f.y - s.y) <= MAX_SPEED * dt + MOVE_SLACK;
  }

  /**
   * Distance against time, over three-second windows: how far the rat went
   * against how far the fastest rat could have gone in that time, with one
   * allowance for lag per window rather than one per packet (the per-packet
   * allowance adds up for a client that sends many; review R05). Counted
   * only, for the combat stats and the match log, so the honest players'
   * numbers can be seen before anything is ever refused on them.
   */
  private watchMove(s: Seat, f: FighterState, now: number) {
    const w = (s.watch ??= { start: now, dist: 0, prev: null, over: 0, windows: 0 });
    // Dead, unseen or just respawned: a new window from wherever it stands.
    if (s.dead || !s.last || !s.movedAt || !w.prev) {
      w.start = now;
      w.dist = 0;
      w.prev = { x: f.x, y: f.y };
      return;
    }
    w.dist += Math.hypot(f.x - w.prev.x, f.y - w.prev.y);
    w.prev = { x: f.x, y: f.y };
    const span = now - w.start;
    if (span < 3000) return;
    w.windows++;
    if (w.dist > MAX_SPEED * (span / 1000) + MOVE_SLACK * 2) {
      w.over++;
      const why = "moved further than time allows (watch only)";
      this.combat.reasons[why] = (this.combat.reasons[why] ?? 0) + 1;
    }
    w.start = now;
    w.dist = 0;
  }

  /** An event, checked field by field, rebuilt so nothing the sender added rides along. */
  private cleanEvent(raw: unknown): FighterEvent | null {
    if (!raw || typeof raw !== "object") return null;
    const e = raw as Record<string, unknown>;
    if (!Number.isInteger(e.s)) return null;
    const s = e.s as number;
    switch (e.k) {
      case "fire": {
        const w = weaponIndex(e.w);
        const a = Array.isArray(e.a) && e.a.length >= 1 && e.a.length <= 16 && e.a.every(finite) ? (e.a as number[]) : null;
        if (w === null || !a || !finite(e.x) || !finite(e.y)) return null;
        const px = finite(e.px) ? e.px : e.x;
        const py = finite(e.py) ? e.py : e.y;
        return { k: "fire", s, w, x: e.x, y: e.y, a, px, py, ...(Number.isInteger(e.id) ? { id: e.id as number } : {}) };
      }
      case "nade":
        if (![e.x, e.y, e.vx, e.vy].every(finite)) return null;
        return {
          k: "nade",
          s,
          x: e.x as number,
          y: e.y as number,
          vx: e.vx as number,
          vy: e.vy as number,
          ...(Number.isInteger(e.id) ? { id: e.id as number } : {}),
        };
      case "melee":
        return { k: "melee", s, ...(Number.isInteger(e.id) ? { id: e.id as number } : {}) };
      case "switch": {
        const w = weaponIndex(e.w);
        return w === null ? null : { k: "switch", s, w };
      }
      case "reload":
        return { k: "reload", s };
      case "respawn":
        if (!finite(e.x) || !finite(e.y)) return null;
        return { k: "respawn", s, x: e.x, y: e.y };
      case "pickup": {
        const a = this.arena();
        const count = a.pickups.length + a.weaponSpawns.length;
        if (!Number.isInteger(e.id) || (e.id as number) < 0 || (e.id as number) >= count) return null;
        return { k: "pickup", s, id: e.id as number };
      }
      default:
        return null;
    }
  }

  /** Where pickup `id` lies: the arena's own pickups first, then its weapon crates, as the scene numbers them. */
  private pickupAt(id: number): { x: number; y: number } | null {
    const a = this.arena();
    return a.pickups[id] ?? a.weaponSpawns[id - a.pickups.length] ?? null;
  }

  private onEvent(seat: Seat, raw: FighterEvent) {
    const e = this.cleanEvent(raw);
    if (!e || !this.owns(seat, e.s)) return;
    const s = this.seats[e.s];
    if (!s) return;
    if (s.dead && (e.k === "fire" || e.k === "nade" || e.k === "melee")) {
      // Its number kept: a shot or throw made as the rat died, its game not
      // yet told, still lands (a gas cloud bites for ten seconds), and its
      // hits count as that, not as a shot never fired (review, 2026-10-14).
      const id = (e as { id?: number }).id;
      if (Number.isInteger(id)) {
        const d = (s.diedWith ??= []);
        d.push(id as number);
        if (d.length > 64) d.shift();
      }
      return;
    }
    const now = Date.now();
    // After the whistle nothing that could move the board is taken.
    if (this.phase === "ended" && (e.k === "fire" || e.k === "nade" || e.k === "melee" || e.k === "pickup")) return;
    // A reload or a switch happened in the rat's own game whether or not the
    // room relays it (the throttle below).
    if (e.k === "reload") this.reloadRounds(s);
    else if (e.k === "switch" && s.ammo && (!s.armsKnown || s.arsenal.includes(e.w))) s.ammo.held = e.w;
    if (e.k === "respawn") {
      // Stood up by the room while its game was late (the tick): that game's
      // own spawn is still taken, once, for where the rat now stands, without
      // healing it again. Refused, the room kept it where it fell while its
      // game moved it from a spawn point (review, 2026-10-12).
      const late = !s.dead && s.revivedByRoom === true;
      if ((!s.dead && !late) || now < s.respawnAt - 250) return;
      // A rat stands up at one of the arena's spawn points, as every game
      // picks them (safeSpawn). Anywhere else is a rat placing itself.
      if (!this.arena().spawnPoints.some((p) => Math.hypot(p.x - e.x, p.y - e.y) <= SPAWN_REACH)) {
        this.reject(seat, "respawn away from a spawn point", { rat: e.s });
        return;
      }
      if (late) s.revivedByRoom = false;
      else {
        s.dead = false;
        s.hp = PLAYER_HP;
        s.invulnUntil = now + SPAWN_PROTECT_MS;
        this.healthObserver?.({ type: "respawn", at: now, slot: s.slot });
      }
      s.x = e.x;
      s.y = e.y;
      s.movedAt = now;
      s.zonePositionAt = undefined;
      // A spawn point is a fresh start for the movement watch, not a jump,
      // and for where it has been: a round never lands on its last life.
      if (s.watch) s.watch.prev = null;
      s.trail = [];
      this.remember(s, now, 0, 0);
      s.ammo = undefined;
    } else if (e.k === "pickup") {
      const at = this.pickupAt(e.id);
      // A crate fills the rat's guns in its own game the moment it is
      // claimed, whatever the room then makes of the claim: counted full
      // here too, so a crate the room thought still taken never reads later
      // as rounds from nowhere.
      if (!s.dead && this.pickupKind(e.id) !== "health") s.ammo = undefined;
      // In a pool, only a rat the room has seen, alive: one that never said
      // where it was, or lay dead and so could be anywhere, took pickups from
      // across the map (security review, 2026-10-13).
      if (!at || (this.mode === "pool" && (!s.last || s.dead)) || (s.last && Math.hypot(s.x - at.x, s.y - at.y) > PICKUP_REACH)) {
        this.reject(seat, "pickup out of reach", { rat: e.s, id: e.id });
        return;
      }
      const takenAt = this.pickupsTaken.get(e.id);
      if (takenAt && now - takenAt < PICKUP_RESPAWN_MS) return;
      this.pickupsTaken.set(e.id, now);
      // A crate refills the ammunition of weapons the rat already carries; it
      // never hands out a new one (ArenaScene's pickup filters its candidates
      // by the rat's arsenal). It used to count every candidate as picked up,
      // which let a rat fire a gun it never owned by claiming a crate.
      // The server owns hp, so a health pickup has to be healed here — a
      // top-up applied only on the taker's screen is wiped by the next hp
      // update, which is why healing "did not add up". One pickup fills the bar.
      if (!s.dead && s.hp < PLAYER_HP && this.pickupKind(e.id) === "health") {
        s.hp = PLAYER_HP;
        this.healthObserver?.({ type: "heal", at: now, slot: s.slot });
        this.broadcast({ type: "hp", s: s.slot, hp: s.hp, a: s.slot, dot: false });
      }
    } else if ((e.k === "switch" || e.k === "reload") && this.mode === "pool" && !this.withinRate(s, "minor", MINOR_EVENTS_PER_SEC, MINOR_EVENTS_PER_SEC, now)) {
      // Every relayed event costs every other game in the room: switches and
      // reloads were the one kind left unthrottled (security review, 2026-10-14).
      return;
    } else if (e.k === "switch" && s.weapon === e.w) {
      return;
    } else if (e.k === "switch") {
      // Only to a weapon the room checked this player owns: a switch to any
      // other was taken, and a swing then struck with it (security review,
      // 2026-10-13). When ownership could not be checked, as before.
      if (s.armsKnown && !s.arsenal.includes(e.w)) {
        this.flagCombat(seat, "a switch to a weapon it does not own", { rat: s.slot, w: e.w });
        return;
      }
      s.weapon = e.w;
    } else if (e.k === "fire" || e.k === "nade" || e.k === "melee") {
      if (this.mode === "pool" && !this.withinRate(s, "relay", SHOTS_RELAYED_PER_SEC, SHOTS_RELAYED_PER_SEC, now)) {
        const why = "shots past any weapon's pace (dropped)";
        this.combat.reasons[why] = (this.combat.reasons[why] ?? 0) + 1;
        this.reject(seat, why, { rat: s.slot });
        return;
      }
      // As many directions as the gun has pellets: each is a bullet in every
      // other game, and sixteen were taken from any gun.
      if (e.k === "fire") {
        const w = WEAPONS[e.w];
        const pellets = Math.max(1, w?.splashRadius ? 1 : (w?.pellets ?? 1));
        if (e.a.length > pellets) e.a = e.a.slice(0, pellets);
      }
      if (!this.recordShot(seat, s, e, now)) return;
      if (e.k === "fire") {
        this.countRound(s, e.w);
        if (s === seat && !s.bot && s.last && !s.dead && this.decoys &&
            s.aimReview?.lastField !== this.decoys.since && e.a.length === 1 &&
            aimedAtDecoy(this.decoys, e, e.a[0], WEAPONS[e.w]?.range ?? 0,
              () => this.seats.filter(o => o !== s && !o.dead && !!(o.last || o.movedAt)))) {
          this.observeAim(s, now, "direction");
        }
      }
    }
    this.relayEvent(e, seat);
  }

  private combatMode(): CombatMode {
    const m = this.env.COMBAT_CHECKS;
    return m === "off" || m === "enforce" ? m : "shadow";
  }

  /** A count the stats page shows at once, not with the match's totals at its end (a sign-in). */
  private async countNow(why: string) {
    try {
      const lobby = this.env.LOBBY.get(this.env.LOBBY.idFromName("main"));
      await lobby.fetch("https://lobby/combat", { method: "POST", body: JSON.stringify({ now: true, reasons: { [why]: 1 } }) });
    } catch {
      /* a count, never a gate */
    }
  }

  /** Something the shot ledger would refuse: counted, logged, and refused only when enforcing. */
  private flagCombat(seat: Seat, why: string, fields: Record<string, unknown> = {}): boolean {
    this.combat.flagged++;
    this.combat.reasons[why] = (this.combat.reasons[why] ?? 0) + 1;
    this.reject(seat, "combat: " + why, { mode: this.combatMode(), ...fields });
    // A hit naming a shot never fired, refused once NEVER_FIRED is "refuse"
    // (owner, 2026-10-14): every honest cause of a missing shot is counted
    // apart (whyNoShot), so only a made-up one lands here.
    return (
      this.combatMode() === "enforce" ||
      ALWAYS_ENFORCED.has(why) ||
      (why === "no such shot (never fired)" && this.env.NEVER_FIRED === "refuse") ||
      // With a limit on how late a picture may be, a round's path that never
      // met the target is refused as well: an honest one only misses where
      // the picture was older than any limit, and otherwise a modified game
      // could pass the limit by sending a path that misses.
      (LIMITED.has(why) && this.mode === "pool" && this.rewindLimit() > 0) ||
      (why === BLADE_MISSED && this.mode === "pool")
    );
  }

  /** Nothing fires faster than its weapon: a token bucket per rat and kind of action. */
  private withinRate(rat: Seat, kind: string, perSecond: number, cap: number, now: number): boolean {
    rat.buckets ??= {};
    const b = (rat.buckets[kind] ??= { t: now, n: cap });
    b.n = Math.min(cap, b.n + ((now - b.t) / 1000) * perSecond);
    b.t = now;
    if (b.n < 1) return false;
    b.n -= 1;
    return true;
  }

  /** A shot, throw or swing into the ledger. False when enforcing and it came too fast. */
  private recordShot(seat: Seat, rat: Seat, e: FighterEvent, now: number): boolean {
    if (this.combatMode() === "off") return true;
    if (e.k !== "fire" && e.k !== "nade" && e.k !== "melee") return true;
    const id = e.id;
    // Every build since the ledger numbers its shots (none without in the
    // live counts, 2026-10-13). In a pool an unnumbered one skipped every
    // check here and was relayed all the same (security review, 2026-10-13).
    if (!Number.isInteger(id)) {
      if (this.mode !== "pool") return true;
      this.flagCombat(seat, "a shot without a number", { rat: rat.slot });
      return false;
    }
    const fast =
      e.k === "fire"
        ? !this.withinRate(rat, "fire", (WEAPONS[e.w]?.fireRate ?? 1) * 1.3, 3, now)
        : e.k === "melee"
          ? !this.withinRate(rat, "melee", SWING_RATE * 1.3, 2, now)
          : !this.withinRate(rat, "nade", 1.6, 2, now);
    // A swing too soon is still written down, marked, so the hit it claims is
    // refused below rather than passing as a hit from no shot.
    if (fast && e.k !== "melee" && this.flagCombat(seat, e.k + " too fast", { rat: rat.slot })) return false;
    if (e.k === "fire" && !rat.arsenal.includes(e.w)) {
      // Refused where the room checked what the player owns; only watched
      // where it could not tell.
      const why = rat.armsKnown ? "a weapon it does not own" : "a weapon it does not have";
      if (this.flagCombat(seat, why, { rat: rat.slot, w: e.w })) return false;
    }
    // From where the rat is: a shot's path is judged from where it says it
    // left, so a game placing it beside its target would pass that. Watched
    // first, like the other checks on a shot.
    if (e.k === "fire" && this.heardLately(rat, now)) {
      const from = this.nearTrail(rat, e.px, e.py - 4, SHOT_FROM_REACH, REWIND_MS, now);
      if ((!from || Math.hypot(e.x - e.px, e.y - e.py) > MUZZLE_REACH) && this.flagCombat(seat, "shot from away from the rat", { rat: rat.slot })) {
        return false;
      }
    }
    rat.shots ??= new Map();
    const shots = rat.shots;
    shots.set(id!, {
      kind: e.k,
      w: e.k === "fire" ? e.w : e.k === "melee" ? rat.weapon : -1,
      at: now,
      x: e.k === "fire" ? e.px : e.k === "nade" ? e.x : rat.x,
      y: e.k === "fire" ? e.py : e.k === "nade" ? e.y : rat.y,
      // The gun's own count, whatever the shot claims: a pistol fires one
      // pellet, and a client claiming sixteen got sixteen hits (review
      // 2026-10-06). An honest game never claims more than its gun fires.
      pellets: e.k === "fire" ? Math.min(e.a.length, WEAPONS[e.w]?.pellets ?? 1) : 0,
      ...(e.k === "fire" ? { mx: e.x, my: e.y, a: e.a.slice(0, Math.max(1, Math.min(e.a.length, WEAPONS[e.w]?.pellets ?? 1))) } : {}),
      used: 0,
      hit: [],
      tooFast: e.k === "melee" && fast,
    });
    rat.shotTop = Math.max(rat.shotTop ?? 0, id!);
    for (const [k, r] of shots) {
      if (shots.size <= SHOT_MEMORY_MAX && now - r.at <= SHOT_MEMORY_MS) break;
      shots.delete(k);
    }
    return true;
  }

  /**
   * Does the straight line from one point to another cross a solid part of
   * the arena? As the game's own ray test (ArenaScene rayHit): a line that
   * starts inside a solid is stopped by nothing.
   */
  private blocked(x0: number, y0: number, x1: number, y1: number): boolean {
    for (const p of this.arena().platforms) {
      if (x0 > p.x - p.w / 2 && x0 < p.x + p.w / 2 && y0 > p.y - p.h / 2 && y0 < p.y + p.h / 2) return false;
    }
    const dx = x1 - x0, dy = y1 - y0;
    for (const p of this.arena().platforms) {
      // Clipped to the box, any overlap left is a hit.
      if (clipToBox(x0, y0, dx, dy, p.x - p.w / 2, p.x + p.w / 2, p.y - p.h / 2, p.y + p.h / 2) && clipU1 - clipU0 > 1e-6) return true;
    }
    return false;
  }

  /**
   * One round fired from a rat's gun, counted against its clip (the game's
   * own: ArenaScene tryFire). Past an empty clip is a game firing rounds it
   * does not have, which no honest one does: counted for the stats page,
   * never acted on (owner: scripts are found over whole matches). Everything
   * that fills a clip in the game fills it here at least as soon (a reload
   * when asked, not when done; a crate claimed, refused or not; a respawn;
   * a game rebuilt; a new host for the bots), so lag errs toward full.
   */
  private countRound(s: Seat, w: number) {
    const a = (s.ammo ??= { mag: WEAPONS.map((x) => x.magazine), res: WEAPONS.map((x) => x.reserve), last: w });
    a.last = w;
    if (!WEAPONS[w] || WEAPONS[w].magazine <= 0) return;
    if (a.mag[w] > 0) {
      a.mag[w]--;
      return;
    }
    const why = "fired past an empty clip (watch only)";
    this.combat.reasons[why] = (this.combat.reasons[why] ?? 0) + 1;
  }

  /**
   * A reload, as the game asks for it: the gun in its paws drawn from its
   * reserve; every gun it may be (the last switch it sent, the room's, the
   * last one fired), so a switch the room missed never empties one.
   */
  private reloadRounds(s: Seat) {
    const a = s.ammo;
    if (!a) return;
    for (const w of new Set([a.held ?? s.weapon, s.weapon, a.last])) {
      const def = WEAPONS[w];
      if (!def || def.magazine <= 0) continue;
      const drawn = Math.min(def.magazine - a.mag[w], a.res[w]);
      a.mag[w] += drawn;
      a.res[w] -= drawn;
    }
  }

  /** Does another wallet of this sign-in account hold a seat here? */
  private accountSeated(account: string, wallet: string): boolean {
    return this.seats.some((s) => !s.bot && s.account === account && s.wallet !== wallet);
  }

  /** One more place this rat has been (Seat.trail), the oldest let go. */
  private remember(s: Seat, now: number, vx: number, vy: number) {
    const t = (s.trail ??= []);
    const cap = (n: number) => (Number.isFinite(n) ? Math.max(-MAX_SPEED, Math.min(MAX_SPEED, n)) : 0);
    const last = t[t.length - 1];
    if (last && now - last.t < TRAIL_BUCKET_MS) {
      // Each report it takes in, and where games ran the rat on from it.
      const rx = last.x + (last.vx ?? 0) * RUN_ON_S, ry = last.y + (last.vy ?? 0) * RUN_ON_S;
      last.x0 = Math.min(last.x0 ?? last.x, rx, s.x);
      last.x1 = Math.max(last.x1 ?? last.x, rx, s.x);
      last.y0 = Math.min(last.y0 ?? last.y, ry, s.y);
      last.y1 = Math.max(last.y1 ?? last.y, ry, s.y);
      Object.assign(last, { x: s.x, y: s.y, vx: cap(vx), vy: cap(vy) });
    } else {
      t.push({ t: now, x: s.x, y: s.y, vx: cap(vx), vy: cap(vy), x0: s.x, x1: s.x, y0: s.y, y1: s.y });
    }
    while (t.length > TRAIL_MAX || (t.length > 1 && now - t[0].t > TRAIL_MS)) t.shift();
  }

  /**
   * Where games may have drawn the rat over the last `windowMs`, as boxes
   * handed to `visit` least long ago first, each with how long ago the rat
   * was there: at each report and running on from it (RUN_ON_S), and across
   * the ground between it and the report before (TRAIL_JOIN_MS), in steps
   * timed as it crossed. `visit` returns true to stop. False when the room
   * had nothing to hand over (no trail in the window).
   */
  private stretches(s: Seat, windowMs: number, now: number, visit: (ago: number, l: number, r: number, t: number, b: number) => boolean): boolean {
    const t = s.trail ?? [];
    let any = false;
    const box = (ago: number, x0: number, y0: number, x1: number, y1: number) => {
      any = true;
      return visit(Math.max(0, ago), Math.min(x0, x1), Math.max(x0, x1), Math.min(y0, y1), Math.max(y0, y1));
    };
    for (let i = t.length - 1; i >= 0; i--) {
      const p = t[i];
      if (now - p.t > windowMs) break;
      const rx = p.x + (p.vx ?? 0) * RUN_ON_S, ry = p.y + (p.vy ?? 0) * RUN_ON_S;
      if (box(now - p.t, Math.min(p.x0 ?? p.x, rx), Math.min(p.y0 ?? p.y, ry), Math.max(p.x1 ?? p.x, rx), Math.max(p.y1 ?? p.y, ry))) return true;
      const q = t[i - 1];
      if (!q || p.t - q.t > TRAIL_JOIN_MS) continue;
      const gap = p.t - q.t;
      const n = Math.max(1, Math.ceil(gap / TRAIL_STEP_MS));
      for (let k = n; k >= 1; k--) {
        const at = q.t + (gap * k) / n;
        if (now - at > windowMs) break;
        const fa = (k - 1) / n, fb = k / n;
        if (box(now - at, q.x + (p.x - q.x) * fa, q.y + (p.y - q.y) * fa, q.x + (p.x - q.x) * fb, q.y + (p.y - q.y) * fb)) return true;
      }
    }
    return any;
  }

  /**
   * Moves a rat the room stands up itself to a spawn point, as the games pick
   * one (safeSpawn in ArenaScene): out of every living player's sight if any
   * point is, and the farthest of a few draws from the nearest living rat.
   */
  private standAtSpawn(s: Seat, now: number) {
    const points = this.arena().spawnPoints;
    if (!points.length) return;
    const living = this.seats.filter((o) => o !== s && !o.dead && o.last);
    // A phone's view: RESPAWN_CLEAR_HALF_W and SIGHT_HALF_H in ArenaScene, and the same margin.
    const inSight = (p: { x: number; y: number }) => living.some((o) => !o.bot && Math.abs(p.x - o.x) < 520 && Math.abs(p.y - o.y) < 295);
    const open = points.filter((p) => !inSight(p));
    const from = open.length ? open : points;
    const draw = () => from[Math.floor(Math.random() * from.length)];
    let best = draw();
    let bestDist = -1;
    for (let i = 0; i < 8; i++) {
      const c = i === 0 ? best : draw();
      let nearest = Infinity;
      for (const o of living) nearest = Math.min(nearest, Math.hypot(c.x - o.x, c.y - o.y));
      if (nearest > bestDist) {
        bestDist = nearest;
        best = c;
      }
    }
    s.x = best.x;
    s.y = best.y;
    s.movedAt = now;
    s.zonePositionAt = undefined;
    // A fresh start for the movement watch and for where it has been, as at
    // any spawn (the respawn event).
    if (s.watch) s.watch.prev = null;
    s.trail = [];
    this.remember(s, now, 0, 0);
  }

  /** Has the room had a place for this rat within REWIND_MS? Without one, the checks fall back to its last known place. */
  private heardLately(s: Seat, now: number): boolean {
    const t = s.trail;
    return !!t?.length && now - t[t.length - 1].t <= REWIND_MS;
  }

  /** Was the rat within `reach` of a point over the last `windowMs` (its reported x,y)? */
  private nearTrail(s: Seat, x: number, y: number, reach: number, windowMs: number, now: number): boolean {
    let near = false;
    this.stretches(s, windowMs, now, (_ago, l, r, t, b) => {
      near = Math.hypot(Math.max(l - x, 0, x - r), Math.max(t - y, 0, y - b)) <= reach;
      return near;
    });
    return near;
  }

  /**
   * How long ago, in ms, the target stood where a shot's path met it in the
   * open: the least, over its trail for the last REWIND_MS, with its round's
   * box (RAT_BOX) grown by `grow`. "missed": the path never met it there;
   * { wall }: only behind solid ground (when `walls`), the least long ago.
   * Null when the room has no trail for it (a room just restarted): nothing
   * to judge by.
   *
   * Each path is a line of points: a round's sweep starts at its rat's body
   * and turns at the muzzle (ArenaScene sweepProjectiles).
   */
  private rewindHit(v: Seat, paths: number[][][], grow: number, walls: boolean, now: number): Rewind {
    let wall: number | null = null;
    let open: number | null = null;
    const any = this.stretches(v, REWIND_MS, now, (ago, kl, kr, kt, kb) => {
      const l = kl + RAT_BOX.l - grow, r = kr + RAT_BOX.r + grow, t = kt + RAT_BOX.t - grow, b = kb + RAT_BOX.b + grow;
      for (const path of paths) {
        for (let i = 1; i < path.length; i++) {
          const x0 = path[i - 1][0], y0 = path[i - 1][1], x1 = path[i][0], y1 = path[i][1];
          const u = enters(x0, y0, x1 - x0, y1 - y0, l, r, t, b);
          if (u < 0) continue;
          if (!walls) {
            open = ago;
            return true;
          }
          let shut = this.blocked(x0, y0, x0 + (x1 - x0) * u, y0 + (y1 - y0) * u);
          for (let j = 1; j < i && !shut; j++) shut = this.blocked(path[j - 1][0], path[j - 1][1], path[j][0], path[j][1]);
          if (!shut) {
            open = ago;
            return true;
          }
          wall ??= ago;
          break;
        }
      }
      return false;
    });
    if (!any) return null;
    if (open !== null) return open;
    return wall !== null ? { wall } : "missed";
  }

  /**
   * With REWIND_LIMIT_MS on, in a pool: a hit on a picture of its target
   * later than the limit, in the open or behind a wall, or on a path that
   * never met it. Decided before anything only watched (late, a wall), so
   * none of those is a way round it.
   */
  private lateness(back: Rewind): "late" | "missed" | null {
    const limit = this.mode === "pool" ? this.rewindLimit() : 0;
    if (!limit || back === null) return null;
    if (back === "missed") return "missed";
    return (typeof back === "number" ? back : back.wall) > limit ? "late" : null;
  }

  /** A round's path for each of its pellets, `reach` long from the muzzle. */
  private pathsOf(rec: ShotRecord, reach: number): number[][][] | null {
    if (!rec.a?.length || rec.mx === undefined || rec.my === undefined) return null;
    const mx = rec.mx, my = rec.my;
    return rec.a.map((ang) => [[rec.x, rec.y], [mx, my], [mx + Math.cos(ang) * reach, my + Math.sin(ang) * reach]]);
  }

  /**
   * How late the shooter's picture of its target was, for the stats page, in
   * bands: what a limit on it (REWIND_LIMIT_MS) would cost honest play.
   */
  private countRewind(ms: number) {
    const band = ms < 150 ? "under 150 ms" : ms < 300 ? "150 to 300 ms" : ms < 500 ? "300 to 500 ms" : ms < 700 ? "500 to 700 ms" : "700 ms to 1 s";
    const why = `bullet hit where the rat was ${band} before (watch only)`;
    this.combat.reasons[why] = (this.combat.reasons[why] ?? 0) + 1;
  }

  /**
   * REWIND_LIMIT_MS: a pool's hit by a bullet or a rocket on where its target
   * was longer ago than this is refused (lateness). Unset or 0: watched. With
   * COMBAT_CHECKS "off" nothing is checked, this included.
   */
  private rewindLimit(): number {
    const n = Number(this.env.REWIND_LIMIT_MS);
    return Number.isFinite(n) && n > 0 ? n : 0;
  }

  /**
   * Why a hit names a shot the ledger does not have, counted by cause so the
   * honest ones can be told from a shot never fired before anything is
   * refused on it (security review, 2026-10-13): dropped while its game
   * caught up after a stall, fired just before a reconnect, lost with the
   * room's memory when it restarted.
   */
  private whyNoShot(a: Seat, e: number, now: number): string {
    if (a.voided?.includes(e)) return "no such shot (dropped in a stall)";
    if (a.diedWith?.includes(e)) return "no such shot (fired as it died)";
    if (a.backAt && now - a.backAt < LONGEST_SHOT_MS) return "no such shot (just reconnected)";
    if (this.restoredAt && now - this.restoredAt < LONGEST_SHOT_MS) return "no such shot (room restarted)";
    // Older than the ledger keeps is no honest cause: it keeps every shot
    // longer than any hit can take to land (SHOT_MEMORY_MS > LONGEST_SHOT_MS),
    // so a number below its oldest counts as never fired (security review,
    // round two).
    return "no such shot (never fired)";
  }

  /**
   * A hit against the shot it names. Null when it holds up; otherwise why not.
   * Hits that name no shot come from older builds and are only counted.
   */
  private checkHit(a: Seat, v: Seat, m: Extract<ClientMessage, { type: "hit" }>, d: number, now: number): string | null {
    if (!Number.isInteger(m.e)) {
      // Every build since the ledger names its shot (no unnamed hit in 45,127
      // checked on 1 Oct), so in a pool a hit without one is made up, and
      // leaving the name out must not be a way past the checks (security
      // audit R02). Free Play keeps the allowance.
      if (this.mode === "pool") return "hit without a shot";
      this.combat.legacy++;
      return null;
    }
    this.combat.checked++;
    const rec = a.shots?.get(m.e!);
    if (!rec) return this.whyNoShot(a, m.e!, now);
    const age = now - rec.at;
    const far = (reach: number) => v.last && Math.hypot(v.x - rec.x, v.y - rec.y) > reach;
    const once = (tag: string) => {
      const key = tag + ":" + v.slot;
      if (rec.hit.includes(key)) return false;
      rec.hit.push(key);
      return true;
    };
    const w = WEAPONS[rec.w];
    switch (m.k) {
      case "b": {
        if (rec.kind !== "fire" || !w || w.splashRadius || isMelee(rec.w)) return "a bullet from no gun";
        if (rec.used >= rec.pellets) return "more hits than pellets";
        rec.used++;
        if (d > w.damage + 0.5) return "bullet too strong";
        // Along the round's own path, against where the target was when the
        // shooter's game saw it (Seat.trail).
        const paths = v.last ? this.pathsOf(rec, Math.min(w.range, w.bulletSpeed * BULLET_LIFE_S)) : null;
        const back = paths ? this.rewindHit(v, paths, BOX_SLACK, true, now) : null;
        if (typeof back === "number") this.countRewind(back);
        const late = this.lateness(back);
        if (late) return late === "missed" ? MISSED.b : TOO_LATE_A_PICTURE;
        if (age > (w.range / w.bulletSpeed) * 1000 + LATE_SLACK_MS) return "bullet too late";
        if (back === "missed") return MISSED.b;
        if (back !== null && typeof back === "object") return "bullet through a wall";
        if (back !== null) return null;
        if (far(w.range + RANGE_SLACK)) return "bullet out of range";
        if (v.last && [-14, 0, 14].every((oy) => this.blocked(rec.x, rec.y, v.x, v.y + oy))) return "bullet through a wall";
        return null;
      }
      case "r": {
        if (rec.kind !== "fire" || !w?.splashRadius) return "a rocket from no launcher";
        if (d > w.damage + 0.5) return "rocket too strong";
        // One rat per rocket: it bursts on the first it meets.
        if (rec.hit.some((k) => k.startsWith("r:"))) return "rocket hit twice";
        once("r");
        // It flies until it meets something or bursts at 4 s, not to its
        // listed range: judged by that range, honest hits read as out of it.
        const paths = v.last ? this.pathsOf(rec, w.bulletSpeed * ROCKET_LIFE_S) : null;
        const back = paths ? this.rewindHit(v, paths, BOX_SLACK, true, now) : null;
        const late = this.lateness(back);
        if (late) return late === "missed" ? MISSED.r : TOO_LATE_A_PICTURE;
        if (age > 4000 + LATE_SLACK_MS) return "rocket too late";
        if (back === "missed") return MISSED.r;
        if (back !== null && typeof back === "object") return "rocket through a wall";
        if (back !== null) return null;
        if (far(w.range + RANGE_SLACK)) return "rocket out of range";
        return null;
      }
      case "s": {
        const rocket = rec.kind === "fire" && w?.splashRadius ? w : null;
        if (!rocket && rec.kind !== "nade") return "a blast from nothing";
        if (rocket ? d > (rocket.splashDamage ?? rocket.damage) + 0.5 : d > GRENADE_DAMAGE + 0.5) {
          return rocket ? "blast too strong" : "grenade too strong";
        }
        if (!once("s")) return "blast hit twice";
        if (rocket) {
          // Somewhere along the rocket's path, within its blast.
          const paths = v.last ? this.pathsOf(rec, rocket.bulletSpeed * ROCKET_LIFE_S) : null;
          const back = paths ? this.rewindHit(v, paths, rocket.splashRadius! + BOX_SLACK, false, now) : null;
          const late = this.lateness(back);
          if (late) return late === "missed" ? MISSED.s : TOO_LATE_A_PICTURE;
          if (age > 4000 + LATE_SLACK_MS) return "blast too late";
          if (back === "missed") return MISSED.s;
          if (back === null && far(rocket.range + rocket.splashRadius! + RANGE_SLACK)) return "blast out of range";
        } else {
          if (age > GRENADE_FUSE_MS + 2 * LATE_SLACK_MS) return "grenade too late";
          if (far(THROW_REACH + GRENADE_RADIUS + RANGE_SLACK)) return "grenade out of range";
        }
        return null;
      }
      case "g": {
        if (rec.kind !== "nade") return "gas from no grenade";
        if (d > MAX_DOT_HIT) return "gas too strong";
        if (age > GRENADE_FUSE_MS + GAS_DURATION_MS + 2 * LATE_SLACK_MS) return "gas too late";
        if (far(THROW_REACH + GAS_RADIUS + RANGE_SLACK)) return "gas out of range";
        return null;
      }
      case "m": {
        if (rec.kind !== "melee") return "a blade from no swing";
        // The weapon the hit names, if the room knows it is the player's, or
        // could not tell (its game equips what its store says it owns).
        const held = Number.isInteger(m.w) && WEAPONS[m.w!] && (a.arsenal.includes(m.w!) || !a.armsKnown) ? m.w! : rec.w;
        if (rec.tooFast) return "blade swung too fast";
        if (d > meleeDamageOf(held) + 0.5) return "blade too strong";
        if (!once("m")) return "blade hit twice";
        if (rec.hit.filter((k) => k.startsWith("m:")).length > 1) return "blade hit a second rat";
        if (age > 1500) return "blade too late";
        // From where the swing was, to where the target was lately: the
        // blade's own reach, on a picture no older than BLADE_WINDOW_MS.
        if (a.last && v.last && (this.heardLately(v, now) ? !this.nearTrail(v, rec.x, rec.y, BLADE_REACH, BLADE_WINDOW_MS, now) : Math.hypot(v.x - a.x, v.y - a.y) > BLADE_REACH)) {
          return BLADE_MISSED;
        }
        return null;
      }
      default:
        return "a hit of no kind";
    }
  }

  /** A hit reported by a game. `heldAt`: when it came, for one held back for an earlier strike (strikeWait). */
  private onHit(seat: Seat, m: Extract<ClientMessage, { type: "hit" }>, heldAt?: number) {
    if (this.phase !== "live") return;
    const now = heldAt ?? Date.now();
    // The deadline is the deadline, whether or not end() has run yet.
    if (this.endsAt && now >= this.endsAt) return;
    if (!Number.isInteger(m.a) || !Number.isInteger(m.v)) return;
    const a = this.seats[m.a];
    // Reserved slots have no seat. Even explicit claims never enter the hit
    // ledger or produce any response, damage, credit or kill message.
    if (m.v >= MAX_FIGHTERS) {
      if (a === seat && !a.bot && !a.dead && a.last && this.decoys?.points[m.v - MAX_FIGHTERS]) {
        this.observeAim(a, now, "claim");
      }
      return;
    }
    const v = this.seats[m.v];
    if (!a || !v || !this.owns(seat, m.a)) return;
    if (v.dead || a.dead || (!v.last && !v.movedAt)) return;
    if (now < v.invulnUntil) return;
    const d = Number(m.d);
    if (!Number.isFinite(d) || d <= 0 || d > (m.dot ? MAX_DOT_HIT : MAX_HIT)) return;
    // In a pool, only from a rat the room has seen: one that never said where
    // it was skipped the reach check below (security review, 2026-10-13). A
    // game reports its rat many times a second from the moment it joins.
    if (this.mode === "pool" && !a.last) {
      const why = "hit before any position (refused)";
      this.combat.reasons[why] = (this.combat.reasons[why] ?? 0) + 1;
      this.reject(seat, "hit before any position", { a: a.slot });
      return;
    }
    // Not from across the map. Gas is exempt: a cloud stays where it was
    // thrown while its owner walks on, and its bites are small.
    // Gas only by its kind, never by the dot flag the game sets itself: any
    // hit marked dot skipped this check (security review, round two).
    if (m.k !== "g" && a.last && v.last && Math.hypot(a.x - v.x, a.y - v.y) > MAX_REACH) {
      // Counted where the stats page shows it, so an honest game ever
      // reaching the limit would be seen (MAX_REACH).
      this.combat.reasons["hit out of reach (refused)"] = (this.combat.reasons["hit out of reach (refused)"] ?? 0) + 1;
      this.reject(seat, "hit out of reach", { a: a.slot, v: v.slot });
      return;
    }
    // First strike wins: a blade hit waits for the hit of a swing its target
    // aimed at its attacker sooner, and is dropped if that one lands first.
    if (heldAt === undefined && m.k === "m" && this.mode === "pool") {
      const wait = this.strikeWait(a, v, m.e, now);
      if (wait > 0) {
        setTimeout(() => this.onHit(seat, m, now), wait);
        return;
      }
    }
    // Against the shot it names (the shot ledger).
    if (this.combatMode() !== "off") {
      const why = this.checkHit(a, v, m, d, now);
      if (why && this.flagCombat(seat, why, { a: a.slot, v: v.slot, k: m.k, e: m.e })) return;
    }
    // The per-second cap: a claim past it is dropped, not clipped, so a
    // client firing invented hits gets nothing for the invention.
    if (now - a.dmgSecAt > 1000) {
      a.dmgSecAt = now;
      a.dmgSec = 0;
      a.blastSec = 0;
    }
    // Blasts (a rocket's or a grenade's) on a budget of their own: into a
    // crowd at 2.4 rockets a second (apps before SIM_VERSION 6) they pass the
    // one for everything else, and the checks on a shot only watch in some modes, so
    // forged throws still meet a ceiling.
    if (m.k === "s") {
      if ((a.blastSec ?? 0) + d > MAX_BLAST_DPS) return;
      a.blastSec = (a.blastSec ?? 0) + d;
    } else {
      if (a.dmgSec + d > MAX_DPS) return;
      a.dmgSec += d;
    }

    const before = v.hp;
    v.hp = Math.max(0, before - d);
    this.broadcast({ type: "hp", s: v.slot, hp: v.hp, a: a.slot, dot: !!m.dot });
    if (v.hp <= 0) this.kill(v, a, now);
    this.healthObserver?.({
      type: "damage", at: now, attacker: a.slot, slot: v.slot,
      milli: Math.round(before * 1000) - Math.round(v.hp * 1000), gas: !!m.dot,
    });
  }

  /**
   * How long a blade hit by `a` on `v` should wait, in ms, for a swing `v`
   * made at `a` before `a` swung (by when the room heard each): one still
   * without a hit, from within the blade's reach of where `a` is. 0: none.
   */
  private strikeWait(a: Seat, v: Seat, e: number | undefined, now: number): number {
    const mine = Number.isInteger(e) ? a.shots?.get(e!) : undefined;
    if (!mine || mine.kind !== "melee" || !v.shots) return 0;
    let wait = 0;
    for (const r of v.shots.values()) {
      if (r.kind !== "melee" || r.at >= mine.at || r.hit.length || now - r.at >= STRIKE_WAIT_MS) continue;
      if (Math.hypot(r.x - a.x, r.y - a.y) > BLADE_REACH) continue;
      wait = Math.max(wait, r.at + STRIKE_WAIT_MS - now);
    }
    return wait;
  }

  /**
   * The kind of the pickup at a given id. Ids index the same list the scene
   * builds — the arena's own pickups first, then the weapon spawns — so an id
   * past the pickups is a weapon crate. The arena is the one this room's mode
   * plays on, exactly as the client picks it.
   */
  private pickupKind(id: number): string {
    const arena = this.mode === "free" ? ARENA_YARDS : ARENA_SEWER;
    return arena.pickups[id]?.kind ?? "weapon";
  }

  /**
   * One rat killing the same rat again and again, timed: how a player sitting
   * several accounts in a pool would feed one of them points (owner,
   * 2026-10-14). Counted only, so the tester sessions show what honest play
   * does before any kill is ever scored differently.
   */
  private watchRepeatKill(a: Seat, v: Seat, now: number): boolean {
    const key = `${a.slot}>${v.slot}`;
    const times = (this.repeatKills.get(key) ?? []).filter((t) => now - t < 120_000);
    const last = times[times.length - 1];
    times.push(now);
    this.repeatKills.set(key, times);
    const count = (why: string) => (this.combat.reasons[why] = (this.combat.reasons[why] ?? 0) + 1);
    if (last !== undefined && now - last < 30_000) count("same rat killed again within 30 s (watch only)");
    if (times.length === 4) count("same rat killed 4 times in 2 minutes (watch only)");
    if (times.length === 8) count("same rat killed 8 times in 2 minutes (watch only)");
    // Sooner than REPEAT_KILL_SECONDS after this rat last killed that one:
    // no points (owner, 2026-10-14: killing the same rat again two seconds
    // later, then four, is not how anyone plays). A rat fed to another dies
    // every few seconds; an honest rematch comes later than this.
    const window = (Number(this.env.REPEAT_KILL_SECONDS) || 0) * 1000;
    const repeat = window > 0 && last !== undefined && now - last < window;
    if (repeat) count("same rat killed again too soon (no points)");
    return repeat;
  }

  private kill(v: Seat, a: Seat, now: number) {
    const tooSoon = this.mode === "pool" && a.slot !== v.slot && this.watchRepeatKill(a, v, now);
    v.dead = true;
    v.streak = undefined;
    v.deaths++;
    v.respawnAt = now + RESPAWN_MS;
    v.revivedByRoom = false;
    const streak = a.slot !== v.slot && !tooSoon ? creditKill(a, now) : undefined;
    if (this.mode === "pool" && this.dynamic) {
      const order = this.seats.reduce((total, seat) => total + seat.deaths, 0);
      v.firstDeath ??= order;
      if (streak) {
        a.firstKill ??= order;
        a.firstPoint ??= now;
      }
    }
    const event = { type: "kill", v: v.slot, a: a.slot, respawnAt: v.respawnAt } as const;
    this.broadcast(event, a);
    this.send(a.ws, { ...event, streak });
    this.log("kill", { v: v.slot, a: a.slot, vw: short(v.wallet), aw: short(a.wallet) });
  }

  // ---------------------------------------------------------------- the clock

  private presentDecoys(now: number) {
    if (this.decoys && now - this.decoys.since < FIELD_MS) return;
    this.decoys = placeDecoys(this.arena().spawnPoints, this.seats.length, now);
    // A separate state packet. No roster entry, slot mapping, AI, or health.
    const f = this.decoys.points.map((p, i): FighterState => ({
      ...p, s: MAX_FIGHTERS + i, vx: 0, vy: 0, f: 1, ax: 1, ay: 0, w: 0, c: 0, t: 0, d: 0, r: 0, g: 0,
    }));
    this.broadcast({ type: "state", from: -1, f });
  }

  private observeAim(s: Seat, now: number, source: "direction" | "claim") {
    if (!this.decoys) return;
    const review = recordAim(s.aimReview, this.decoys, now);
    if (!review) return;
    const firstReview = review.peak >= REVIEW_AT && (s.aimReview?.peak ?? 0) < REVIEW_AT;
    s.aimReview = review;
    this.log(firstReview ? "aim-review" : "aim-observation", {
      slot: s.slot, wallet: short(s.wallet), source, total: review.total, lastMinute: review.times.length,
    });
  }

  private tick() {
    const now = Date.now();
    if (this.phase === "filling" && this.mode === "pool" && this.fillEndsAt && now >= this.fillEndsAt) {
      void this.judgeFill();
    }
    if (this.phase === "filling" && this.mode === "free" && this.fillEndsAt && now >= this.fillEndsAt) this.startCountdown();
    if (this.phase === "countdown" && this.startsAt && now >= this.startsAt) this.goLive();
    if (this.phase !== "live") return;
    // Past the deadline nothing else is scored, zone points included.
    if (this.endsAt && now >= this.endsAt) {
      void this.end();
      return;
    }
    this.electHost(); // hands the bots on if their owner's game has stopped

    if (this.mode === "free") {
      let replaced = false;
      for (const s of this.seats) {
        if (!s.bot && !s.connected && s.droppedAt && now - s.droppedAt >= RECONNECT_GRACE_MS) {
          // The bot takes over the same body, including a pending respawn.
          this.log("grace-over", { slot: s.slot, wallet: short(s.wallet) });
          this.replaceWithBot(s);
          replaced = true;
        }
      }
      if (replaced) {
        this.electHost();
        // Another dropped player may still have time to reconnect; keep ticking.
        if (!this.humans().some((s) => s.connected || (s.droppedAt && now - s.droppedAt < RECONNECT_GRACE_MS))) {
          this.idle();
          return;
        }
      }
    }

    this.presentDecoys(now);

    // A disconnected rat in a pool room stands up again at a spawn point out
    // of everyone's sight, never where it fell (owner, 2026-11-03: a player
    // may quit midway, and their rat "is supposed to be respawning and change
    // the location regardless"; it used to stand up where it fell, and was
    // killed there again and again). It can still be found and farmed.
    //
    // A connected rat stands up the same way once its own game is well past
    // due (LATE_RESPAWN_MS): a game that reconnected inside the respawn wait
    // never heard of the death (the welcome carries health, not the death),
    // so it never asked to stand up, and the room ignored every shot from a
    // rat it held dead for the rest of the match (full audit, 2026-10-09).
    for (const s of this.seats) {
      if (this.mode === "pool" && !s.bot && s.dead && now >= s.respawnAt + (s.connected ? LATE_RESPAWN_MS : 0)) {
        s.dead = false;
        s.revivedByRoom = true;
        s.ammo = undefined;
        s.hp = PLAYER_HP;
        s.invulnUntil = now + SPAWN_PROTECT_MS;
        this.healthObserver?.({ type: "respawn", at: now, slot: s.slot });
        // Only a rat no game is moving (gone, or a game that has stopped, such
        // as a browser tab in the background): one still reporting would be
        // pulled back by its next report, and stands up in its own game.
        if (!s.connected || !this.heardLately(s, now)) this.standAtSpawn(s, now);
        this.broadcast({ type: "ev", e: { k: "respawn", s: s.slot, x: s.x, y: s.y }, at: Date.now() });
      }
    }

    // The zone. Points for standing in it, and a new one when its time is up.
    if (now >= this.zoneEndsAt) this.rotateZone(now);
    const z = this.zones[this.zoneIdx];
    if (z) {
      for (const s of this.seats) {
        if (s.dead || !s.last) continue;
        // A paid seat keeps its place and earned points through a disconnect.
        // Only a connected player with a recent accepted position earns more.
        if (this.mode === "pool" && (!s.connected || s.zonePositionAt === undefined || now - s.zonePositionAt > STALL_MS)) continue;
        if (Math.abs(s.x - z.x) < z.w / 2 && Math.abs(s.y - z.y) < z.h / 2) {
          s.score += ZONE_POINTS_PER_SEC;
          s.firstPoint ??= now;
        }
      }
    }
    this.broadcast({ type: "scores", scores: this.scores(), now });
    if (Math.floor(now / 1000) % 5 === 0) void this.persist(true);
  }

  private rotateZone(now: number) {
    if (this.zones.length > 1) {
      let next = this.zoneIdx;
      while (next === this.zoneIdx) next = Math.floor(Math.random() * this.zones.length);
      this.zoneIdx = next;
    }
    this.zoneEndsAt = now + ZONE_LIFETIME_MS;
    this.broadcast({ type: "zone", idx: this.zoneIdx, endsAt: this.zoneEndsAt });
  }

  private phaseMessage(): ServerMessage {
    return {
      type: "phase",
      phase: this.phase,
      startsAt: this.startsAt,
      endsAt: this.endsAt,
      fillEndsAt: this.fillEndsAt,
      staked: this.seats.filter((s) => s.staked).length,
      collected: this.collectionProgress || this.seats.filter((s) => s.collected).length,
    };
  }

  /** Free Play: a minute for players to join before the round starts. */
  private openFill() {
    this.fillEndsAt = Date.now() + FILL_MS;
    this.broadcast(this.phaseMessage());
    this.startTimer();
    this.scheduleAlarm();
    void this.publish();
  }

  private startCountdown() {
    const now = Date.now();
    if (this.mode === "free") this.fillEndsAt = null;
    this.phase = "countdown";
    if (this.mode === "pool" && this.dynamic && !this.matchMsFixed) {
      this.matchMs = matchSecondsFor(this.tier, this.seats.length) * 1000;
    }
    this.startsAt = now + COUNTDOWN_SECONDS * 1000;
    this.endsAt = this.startsAt + this.matchMs;
    for (const s of this.seats) Object.assign(s, this.freshBody());
    this.pickupsTaken.clear();
    this.broadcast(this.phaseMessage());
    this.startTimer();
    this.scheduleAlarm();
    this.scheduleEnd();
    this.log("countdown", { seats: this.seats.length, humans: this.humans().length, endsAt: this.endsAt });
    void this.persist();
    void this.publish();
  }

  private goLive() {
    this.phase = "live";
    const now = Date.now();
    this.repeatKills.clear();
    // Everyone appears at once when the fight starts: nobody can be shot in
    // the first moment of it.
    for (const s of this.seats) s.invulnUntil = Math.max(s.invulnUntil, now + SPAWN_PROTECT_MS);
    // And with full clips (countRound).
    for (const s of this.seats) s.ammo = undefined;
    this.zoneIdx = Math.floor(Math.random() * this.zones.length);
    this.zoneEndsAt = now + ZONE_LIFETIME_MS;
    this.broadcast(this.phaseMessage());
    this.broadcast({ type: "zone", idx: this.zoneIdx, endsAt: this.zoneEndsAt });
    this.scheduleAlarm();
    this.scheduleEnd();
    this.log("live");
    this.healthObserver?.({ type: "start", at: now, count: this.seats.length });
    void this.persist();
    void this.publish();
  }

  // ---------------------------------------------------------------- the pool

  private async openMatch(by?: Seat): Promise<string | null> {
    if (this.matchId) return this.matchId;
    if (!this.opening) {
      // Opened for a player who can pay the entry (the site checks), so a
      // wallet with nothing in it cannot make the platform open matches
      // (review R08). The app checks the same before it joins.
      this.openingFor = by ?? null;
      this.opening = api<{ id: string; winnerCount: number; economyVersion: number }>(this.env, "/api/match/open",
        { tier: this.tier, wallet: by?.wallet, economyVersion: 7 }).then((r) => {
        if (r.economyVersion !== 7) throw new Error("Waiting for dynamic pool support");
        this.dynamic = true;
        this.winnerCount = r.winnerCount;
        return r.id;
      });
    }
    const run = this.opening;
    const opener = this.openingFor;
    try {
      const opened = await this.opening;
      // The room was cancelled while the site was still opening its match
      // (everyone left): the match is closed, not left open on the
      // platform's rent (review 2026-10-06).
      if (this.phase === "cancelled" || this.dead) {
        void this.state.storage.put("abandon", opened);
        void this.state.storage.setAlarm(Date.now() + 45_000);
        void api(this.env, "/api/match/abandon", { id: opened }).catch(() => {});
        return null;
      }
      // A new match: leavers of an earlier one hold no seat in it.
      if (this.matchId !== opened) {
        this.departed.clear();
        // A match replacing another starts every wallet's grace again; the
        // first one keeps what was seated before it opened.
        if (this.matchId) this.firstSeated.clear();
      }
      this.matchId = opened;
      // Everyone seated before the match existed learns its id now, with
      // the ticket that lets them take their seat in it.
      await Promise.all(this.seats.map((s) => this.admitFor(s)));
      for (const s of this.seats) this.send(s.ws, { type: "welcome", ...this.welcomeFor(s) });
      return this.matchId;
    } catch (e) {
      // Everyone who arrived while it was opening waits on the same request;
      // only the first of them answers its failure (review 2026-10-06).
      if (this.opening !== run) return null;
      this.opening = null;
      // The player it was opened for cannot pay the entry: they go, the room
      // stays for the next.
      if (e instanceof ApiError && e.status === 402) {
        if (opener && this.seats.includes(opener)) {
          this.send_error(opener.ws!, /too many/i.test((e as Error).message) ? "Too many pools opened. Try again later." : "Not enough USDC for this pool.", true);
          try {
            opener.ws?.close(4003, "no funds");
          } catch {
            /* gone */
          }
          opener.ws = null;
          this.removeSeat(opener);
        }
        const next = this.seats.find((x) => !x.bot && x.connected);
        if (next) void this.openMatch(next);
        return null;
      }
      this.broadcast({ type: "error", msg: "Could not open the pool: " + (e as Error).message, fatal: true });
      this.cancel();
      return null;
    }
  }

  /**
   * One stake check waiting its turn per seat, whoever asked for it (the
   * player again, or a retry): while it waits the seat counts as being
   * checked, so it is not freed for want of a stake (review 2026-10-08).
   */
  private queueStakeCheck(seat: Seat, wait: number) {
    if (seat.stakeQueued) return;
    seat.stakeQueued = true;
    setTimeout(() => {
      seat.stakeQueued = false;
      void this.checkStake(seat);
    }, wait);
  }

  /** The player says the stake is approved. Ask the chain, through the site. */
  private async checkStake(seat: Seat) {
    if (this.mode !== "pool" || !this.matchId || seat.staked || this.phase !== "filling") return;
    // A retry for a seat that has since been handed back asks nothing.
    if (this.seats[seat.slot] !== seat) return;
    // Each check is a signed call to the site. One at a time per seat and one
    // every two seconds at most: a seat sending "staked" in a loop made the
    // room call the site hundreds of times a second (review 2026-10-07). The
    // game sends it once, when its stake lands.
    const now = Date.now();
    if (seat.stakeChecking) return;
    if ((seat.stakeChecks ?? 0) >= MAX_STAKE_CHECKS) return;
    const wait = 2000 - (now - (seat.stakeCheckedAt ?? 0));
    if (wait > 0) {
      // Asked again too soon (Check again, just after a check): kept for
      // when it may run, never dropped (review 2026-10-07).
      this.queueStakeCheck(seat, wait);
      return;
    }
    seat.stakeChecks = (seat.stakeChecks ?? 0) + 1;
    seat.stakeChecking = true;
    seat.stakeCheckedAt = now;
    const matchId = this.matchId;
    try {
      const r = await api<{ players: { wallet: string; status: string }[]; approvedHere?: boolean | null }>(this.env, "/api/match/status", {
        id: matchId,
        approved: seat.wallet,
      });
      // The same seat, in the same match, still taking stakes: anything else
      // changed while the chain was asked, and this answer is not for it.
      if (this.matchId !== matchId || this.phase !== "filling" || this.seats[seat.slot] !== seat) return;
      const mine = r.players.find((p) => p.wallet === seat.wallet);
      // "joined" outlives an approval a later pool replaced: a stake that can
      // no longer be taken does not count (review 2026-10-07). Unknown counts,
      // as it did; the collection checks again.
      if (!mine || mine.status !== "joined" || r.approvedHere === false) {
        // The chain can lag the game's own confirmation, and the game says
        // "staked" once: asked again a few times before it gives up.
        seat.stakeTries = (seat.stakeTries ?? 0) + 1;
        if (seat.stakeTries < 6) this.queueStakeCheck(seat, 2500);
        else this.send_error(seat.ws!, "The stake is not on chain yet — try again in a moment.");
        return;
      }
      seat.staked = true;
      seat.stakeTries = 0;
      this.log("staked", { slot: seat.slot, wallet: short(seat.wallet) });
      // One wallet, one pool: a pool this wallet staked into before lets it go
      // (lobby.ts, /pool-staked; owner, 2026-10-07).
      void this.env.LOBBY.get(this.env.LOBBY.idFromName("main"))
        .fetch("https://lobby/pool-staked", { method: "POST", body: JSON.stringify({ wallet: seat.wallet, room: this.id }) })
        .catch(() => {});
      const approved = this.seats.filter(s => s.staked).length;
      if (approved === MAX_PLAYERS || (this.overtime && approved >= this.minPlayers)) {
        this.fillEndsAt = Date.now();
      }
      this.scheduleAlarm();
      this.broadcast(this.phaseMessage());
      void this.persist();
      void this.publish();
      if ((this.fillEndsAt ?? 0) <= Date.now()) void this.judgeFill();
    } catch (e) {
      // The site did not answer: asked again, like a lagging chain.
      seat.stakeTries = (seat.stakeTries ?? 0) + 1;
      if (seat.stakeTries < 6) this.queueStakeCheck(seat, 2500);
      else this.send_error(seat.ws!, "Could not check the stake: " + (e as Error).message);
    } finally {
      seat.stakeChecking = false;
    }
  }

  /**
   * The window is up: lock, collect and start; or, short of the minimum, start
   * the minute again while anyone is waiting; or cancel an empty room.
   *
   * All 40 approvals can complete the window immediately.
   * At the end the room LOCKS before anything else: from that moment nobody
   * joins or leaves (see leave()), so the list the stakes are collected from
   * is the list that plays. A room found already locked (the object was put
   * away mid-collection) carries on collecting.
   */
  private async judgeFill() {
    if ((this.phase !== "filling" && this.phase !== "locked") || this.starting) return;
    const staked = this.seats.filter((s) => s.staked);
    const now = Date.now();
    // Short at the deadline while a stake is still being checked: a few
    // seconds for the answer, not a whole new minute (tester session,
    // 2026-10-18: "taking forever before it starts pulling").
    if (
      this.phase === "filling" &&
      staked.length < this.minPlayers &&
      now >= (this.fillEndsAt ?? 0) &&
      now < (this.fillEndsAt ?? 0) + CHECK_GRACE_MS &&
      this.seats.some((s) => s.stakeChecking || s.stakeQueued)
    ) {
      return;
    }
    if (this.phase === "locked" || (staked.length >= this.minPlayers && now >= (this.fillEndsAt ?? 0))) {
      if (this.phase === "filling") {
        // Enough staked, but nobody here to play them: a room everyone walked
        // out of before it started is cancelled, not collected.
        if (!this.seats.some((s) => !s.bot && s.connected)) {
          this.cancel();
          return;
        }
        this.phase = "locked";
        this.log("lock", { staked: staked.length, seats: this.seats.length });
        this.broadcast(this.phaseMessage());
        this.scheduleAlarm();
        void this.persist();
        void this.publish();
      }
      this.starting = true;
      // Collection can take several confirmed transactions. Check progress
      // while it runs so the lobby can display the stakes actually moved.
      const matchId = this.matchId;
      let checkingProgress = false;
      const progressTimer = setInterval(async () => {
        if (checkingProgress || this.phase !== "locked" || this.matchId !== matchId) return;
        checkingProgress = true;
        try {
          const status = await api<{ state: string; players: { status: string }[] }>(this.env, "/api/match/status", { id: matchId });
          if (this.phase !== "locked" || this.matchId !== matchId || status.state === "cancelled") return;
          const count = status.players.filter((p) => p.status === "collected").length;
          if (count > this.collectionProgress) {
            this.collectionProgress = count;
            this.broadcast(this.phaseMessage());
          }
        } catch {
          // The collection request and its recovery own the result.
        } finally {
          checkingProgress = false;
        }
      }, 1500);
      let started = false;
      // Who paid, straight from the collection when it says (api/match/collect.ts).
      let roster: { players: { wallet: string; status: string }[]; collectedAt?: number } | null = null;
      try {
        try {
          // Only the wallets seated here, and this room's minimum: the API
          // checks who can pay before anything moves (api/match/collect.ts).
          const wallets = [
            ...new Set(this.seats.filter((s) => s.staked && !s.bot).map((s) => s.wallet).filter((w): w is string => !!w)),
          ];
          const r = await api<{
            started: boolean;
            collected: number;
            reason?: string;
            moved?: boolean;
            short?: string[];
            players?: { wallet: string; status: string }[];
            collectedAt?: number;
          }>(
            this.env,
            "/api/match/collect",
            { id: this.matchId, wallets, min: this.minPlayers, economyVersion: this.dynamic ? 7 : 6 },
          );
          started = r.started;
          if (r.started && Array.isArray(r.players) && typeof r.collectedAt === "number" && r.collectedAt > 0) {
            roster = { players: r.players, collectedAt: r.collectedAt };
          }
          this.log("collected", { started: r.started, collected: r.collected, reason: r.reason, moved: r.moved });
          if (!r.started && r.moved === false) {
            this.reopen(r.short ?? []);
            return;
          }
        } catch (e) {
          // "Not open": collected already, by the run that was cut short. And
          // any other failure: the start may have landed while the answer did
          // not (a database write that stalled after it, a reply lost), and a
          // match cancelled here was one its players had paid for and never
          // played (review, 2026-10-12). The chain is asked, a few times,
          // before anything is cancelled. Only a started match counts; a
          // cancelled one also has collected players, on their way back as
          // refunds.
          let st: { state?: string } | null = null;
          for (let i = 0; i < 3 && !st; i++) {
            st = await api<{ state?: string }>(this.env, "/api/match/status", { id: this.matchId }).catch(() => null);
            if (!st && i < 2) await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
          }
          started = !!st && (st.state === "collected" || st.state === "settled");
          if (!started) throw e;
          this.log("collected", { started, resumed: true, after: e instanceof ApiError ? e.status : 0 });
        }
        if (!started) {
          // True however the refunds went: one left to the sweep has not come
          // back yet (outside review, 2026-10-14).
          this.broadcast({ type: "error", msg: "Not enough stakes were collected — any stake taken is returned.", fatal: true });
          this.cancel();
          return;
        }
        // Who actually paid, from the chain's point of view, and when the
        // match started there: the signed ranking names that moment. The
        // collection's own answer when it gave them; asked otherwise.
        let st: { players: { wallet: string; status: string }[]; collectedAt?: number } | null = roster;
        for (let i = 0; i < 3 && !st; i++) {
          st = await api<{ players: { wallet: string; status: string }[]; collectedAt?: number }>(this.env, "/api/match/status", {
            id: this.matchId,
          }).catch(() => null);
          if (!st && i < 2) await new Promise((r) => setTimeout(r, 2000 * (i + 1)));
        }
        if (!st) throw new Error("who paid could not be read");
        this.startedOnChain = typeof st.collectedAt === "number" && st.collectedAt > 0 ? st.collectedAt : null;
        for (const s of this.seats) {
          const p = st.players.find((x) => x.wallet === s.wallet);
          s.collected = !!p && p.status === "collected";
          if (!s.collected) {
            this.send_error(s.ws!, "Your stake was not collected — the room started without you.", true);
            try {
              s.ws?.close(4003, "not collected");
            } catch {
              /* gone */
            }
          }
        }
        this.seats = this.seats.filter((s) => s.collected);
        const paid = st.players.filter(p => p.status === "collected").length;
        if (this.seats.length !== paid || (this.dynamic && !paidPlaces(paid))) {
          throw new Error("Paid roster and room seats differ");
        }
        if (this.dynamic) this.winnerCount = paidPlaces(paid);
        this.collectionProgress = this.seats.length;
        this.seats.forEach((s, i) => (s.slot = i));
        for (const s of this.seats) this.send(s.ws, { type: "welcome", ...this.welcomeFor(s) });
        this.electHost();
        this.startCountdown();
      } catch (e) {
        // Started on chain, but who paid could not be read: the stakes are in
        // and the match is theirs, so the room stays locked and its alarm
        // asks again (collect answers "not open", the chain says started).
        // Cancelled here, it was a match its players paid for and never
        // played (review, 2026-10-12).
        if (started) {
          this.log("start-retry", { error: (e as Error).message });
          this.scheduleAlarm();
          return;
        }
        this.broadcast({ type: "error", msg: "Could not collect the pool: " + (e as Error).message, fatal: true });
        this.cancel();
      } finally {
        clearInterval(progressTimer);
        this.starting = false;
      }
      return;
    }
    if (this.phase === "filling" && now >= (this.fillEndsAt ?? 0)) {
      // Few players are online yet, so the ones here wait for the rest rather
      // than lose the room: the minute starts again, as often as it takes.
      // Nothing has moved (a stake is an approval until the room locks), so
      // waiting costs nobody anything, and anyone can leave. Cancelled only
      // when nobody is left in it.
      // Seats that waited the whole grace without a stake go first.
      for (const s of this.seats.filter((x) => this.isStale(x, now))) this.freeSeat(s);
      // Freeing the last seat cancels the room (removeSeat).
      if ((this.phase as string) === "cancelled") return;
      if (this.seats.some((s) => !s.bot && s.connected)) {
        this.fillEndsAt = now + FILL_MS;
        // Past the deadline now: the moment enough stakes are in, it starts
        // (checkStake), instead of the players waiting out this minute.
        this.overtime = true;
        // A new minute is a new window: full only if it still is. Kept from
        // the last one, a room that filled once and then lost players took
        // nobody new for as long as one of them waited (review 2026-10-07).
        this.full = this.seats.length >= this.seatCount;
        this.log("refill", { staked: staked.length, seats: this.seats.length });
        // Players who left and are not back may have rejoined on chain with
        // a ticket that outlived their seat: those seats are handed back each
        // minute. Only leavers, never the roster's complement, so a player
        // who sat down a moment ago cannot be swept up in a stale list.
        if (this.matchId) {
          const seated = new Set(this.seats.map((x) => x.wallet));
          const evict = [...this.departed.keys()].filter((w) => !seated.has(w));
          this.evictOnChain(evict);
        }
        // A long wait outlives a ticket: whoever has not staked yet gets a new one.
        for (const s of this.seats.filter((x) => !x.staked && !x.bot)) {
          void this.admitFor(s).then((made) => made && this.send(s.ws, { type: "welcome", ...this.welcomeFor(s) }));
        }
        this.scheduleAlarm();
        this.broadcast(this.phaseMessage());
        void this.persist();
        void this.publish();
        return;
      }
      this.cancel();
    }
  }

  /**
   * The lock found too few stakes that could pay, and nothing moved: the
   * seats that cannot pay go, told why, and the room fills again with the
   * rest, the same as a short room at the end of its minute.
   */
  private reopen(cannotPay: string[]) {
    const gone = new Set(cannotPay);
    for (const s of [...this.seats]) {
      if (!s.wallet || !gone.has(s.wallet)) continue;
      this.send_error(s.ws!, "Your stake couldn't be collected. Nothing was charged.", true);
      try {
        s.ws?.close(4003, "not payable");
      } catch {
        /* gone */
      }
      s.ws = null;
      this.removeSeat(s);
    }
    // removeSeat cancels a room it empties.
    if (this.phase === "cancelled") return;
    this.phase = "filling";
    this.collectionProgress = 0;
    this.fillEndsAt = Date.now() + FILL_MS;
    this.overtime = true;
    this.full = this.seats.length >= this.seatCount;
    this.log("reopen", { dropped: gone.size, seats: this.seats.length });
    this.scheduleAlarm();
    this.broadcast(this.phaseMessage());
    void this.persist();
    void this.publish();
  }

  private cancel() {
    if (this.phase === "cancelled") return;
    this.phase = "cancelled";
    this.log("cancel");
    if (this.endTimer !== null) clearTimeout(this.endTimer);
    this.endTimer = null;
    this.broadcast(this.phaseMessage());
    if (!this.matchId) {
      this.close();
      return;
    }
    // The on-chain match is closed through the site. The call is made while
    // the players are still connected — an object with no sockets left is
    // evicted before a call it started can finish — after a few seconds for
    // their own leave transactions to land, and again by alarm in case the
    // room is gone or devnet was slow. The alarm outlives the object.
    const id = this.matchId;
    void this.state.storage.put("abandon", id);
    void this.state.storage.setAlarm(Date.now() + 45_000);
    void (async () => {
      await new Promise((r) => setTimeout(r, 6000));
      try {
        await this.abandon(id);
      } catch {
        /* the alarm tries again */
      }
      this.close();
    })();
  }

  /** Deferred work that must survive the object going away: closing a cancelled match. */
  async alarm() {
    // The room may have been put away since the alarm was set: setup has
    // restored it from storage by now (fetch and alarm both go through it).
    if (!this.ready) await this.setup((await this.state.storage.get<string>("id")) ?? "");
    // An unpaid pool comes before everything else, closed room or not.
    const job = await this.state.storage.get<PayJob>(PAY_KEY);
    if (job) {
      if (Date.now() >= job.next - 1000) await this.pay(job);
      else await this.state.storage.setAlarm(job.next);
    }
    if (!this.dead && this.mode === "pool") {
      if (this.phase === "filling" || this.phase === "locked") await this.judgeFill();
      else if (this.phase === "countdown" && this.startsAt && Date.now() >= this.startsAt) this.goLive();
      else if (this.phase === "live" && this.endsAt && Date.now() >= this.endsAt) await this.end();
      this.scheduleAlarm();
    }
    const id = await this.state.storage.get<string>("abandon");
    if (!id) return;
    try {
      await this.abandon(id);
    } catch {
      // Still players joined, or devnet slow: try once more later. A match
      // nobody ever closes is what the refund sweep is for.
      // Never given up while the job exists: stakes in a cancelled match are
      // owed until they are back. Backs off to every half hour.
      const tries = ((await this.state.storage.get<number>("abandonTries")) ?? 0) + 1;
      await this.state.storage.put("abandonTries", tries);
      await this.state.storage.setAlarm(Date.now() + Math.min(30, tries) * 60_000);
      this.log("abandon-retry", { tries });
    }
  }

  /**
   * Close the match on chain through the site. A match whose stakes were
   * collected but never played is held by the program until its refund
   * deadline: the job stays, and the alarm comes back just after the
   * deadline, when the site returns every stake. It used to give up after
   * six tries, well before a thirty-minute deadline (review 2026-10-06).
   */
  private async abandon(id: string) {
    const r = await api<{ heldUntil?: number }>(this.env, "/api/match/abandon", { id });
    if (r?.heldUntil) {
      await this.state.storage.put("abandonTries", 0);
      await this.state.storage.setAlarm(Math.max(Date.now() + 60_000, r.heldUntil * 1000 + 5_000));
      this.log("abandon-held", { until: r.heldUntil });
      return;
    }
    await this.state.storage.delete("abandon");
  }

  // ---------------------------------------------------------------- the end

  /**
   * One attempt at the payout. Paid: the job is done (or, if the database
   * could not take the record, kept to write it later). Not paid: the job is
   * saved with the next attempt's time and an alarm set for it. Only an
   * answer that can never change (no such match, a cancelled one) drops it:
   * those stakes are refundable on chain, and nothing here can pay them.
   */
  private async pay(job: PayJob): Promise<SettleReply | null> {
    job.tries++;
    const now = Date.now();
    try {
      // A job from before the room kept the start time (or from a room that
      // restarted without it) asks the chain for it once, and keeps it.
      // Unreadable (a match already paid and closed has no account): the
      // site answers from its receipt without a signature.
      if (!job.startedAt) {
        const st = await api<{ collectedAt?: number; winnerCount?: number }>(this.env, "/api/match/status", { id: job.id }).catch(() => null);
        if (st && typeof st.collectedAt === "number" && st.collectedAt > 0) {
          job.startedAt = st.collectedAt;
          job.winnerCount = st.winnerCount;
          await this.state.storage.put(PAY_KEY, job);
        }
      }
      if (job.draw) {
        const reply = await api<{ refunded: boolean }>(this.env, "/api/match/settle", {
          id: job.id, draw: true, ranking: [],
          signed: job.startedAt ? await signSettlement(this.env, job.id, job.startedAt, [], 1, true) : null,
        });
        if (!reply?.refunded) throw new Error("Draw refund pending");
        await this.state.storage.delete(PAY_KEY);
        this.log("draw-refunded", { tries: job.tries });
        return null;
      }
      const r = await api<SettleReply>(this.env, "/api/match/settle", {
        id: job.id,
        // The payout already seen, so a retry need not search for it (review,
        // 2026-10-12: a search could be buried under other transactions).
        ...(job.sig ? { paidSig: job.sig } : {}),
        ...(job.searchFrom ? { searchFrom: job.searchFrom } : {}),
        ranking: job.ranking,
        // The same order, signed for the escrow, which pays only what this names.
        signed: job.startedAt ? await signSettlement(this.env, job.id, job.startedAt, job.ranking, job.winnerCount ?? 7) : null,
      });
      if (!r?.signature) throw new Error("no settlement signature returned");
      if (!job.paid) this.log("paid", { tries: job.tries, after: now - job.since, recovered: !!r.recovered, sig: r.signature });
      job.paid = true;
      job.sig = r.signature;
      if (r.recorded === false) {
        job.next = now + (now - job.since >= RECORD_RETRY_SLOW_AFTER_MS ? RECORD_RETRY_SLOW_MS : payDelay(job.tries));
        await this.state.storage.put(PAY_KEY, job);
        await this.state.storage.setAlarm(job.next);
      } else {
        await this.state.storage.delete(PAY_KEY);
      }
      return r;
    } catch (e) {
      const status = e instanceof ApiError ? e.status : 0;
      const error = (e as Error).message;
      // A search for the payout cut short says where it got to.
      const from = e instanceof ApiError ? (e.data as { searchFrom?: unknown } | null)?.searchFrom : undefined;
      if (typeof from === "string") job.searchFrom = from;
      else if (from === null) job.searchFrom = undefined;
      if (!job.paid && (status === 400 || status === 410)) {
        this.log("pay-dropped", { tries: job.tries, status, error, paid: job.paid });
        await this.state.storage.delete(PAY_KEY);
        return null;
      }
      job.next = now + (job.paid && now - job.since >= RECORD_RETRY_SLOW_AFTER_MS ? RECORD_RETRY_SLOW_MS : payDelay(job.tries));
      this.log("pay-retry", { tries: job.tries, status, error, inMs: job.next - now });
      await this.state.storage.put(PAY_KEY, job);
      await this.state.storage.setAlarm(job.next);
      return null;
    }
  }

  private ranking(): RankingRow[] {
    return [...this.seats]
      .sort(this.mode === "pool" && this.dynamic ? comparePool : (a, b) => b.score - a.score || b.kills - a.kills || a.slot - b.slot)
      .map((s) => ({ slot: s.slot, score: s.score, kills: s.kills }));
  }

  private async end() {
    if (this.phase !== "live" || this.ending) return;
    this.ending = true;
    this.phase = "ended";
    this.endsAt = Math.min(this.endsAt ?? Date.now(), Date.now());
    if (this.endTimer !== null) clearTimeout(this.endTimer);
    this.endTimer = null;
    const ranking = this.ranking();
    this.healthObserver?.({ type: "finish", at: this.endsAt });
    // Said at once: the fight stops now, and the board is the one frozen
    // here. Paying a pool out takes seconds, and every game used to fight on
    // through them waiting for the "end" that follows (owner, 2026-09-28).
    this.broadcast(this.phaseMessage());
    this.log("end", { ranking: ranking.slice(0, 10).map((r) => ({ slot: r.slot, score: r.score, kills: r.kills, w: short(this.seats[r.slot]?.wallet) })) });
    this.log("combat", { mode: this.combatMode(), ...this.combat });
    // Per player, for finding a script across a whole match.
    const watched = this.seats
      .filter((x) => !x.bot && x.watch && x.watch.windows > 0)
      .map((x) => ({ w: short(x.wallet), windows: x.watch!.windows, over: x.watch!.over }));
    if (watched.length) this.log("watch", { players: watched });
    void this.reportCombat();
    let pool = 0;
    let fee = 0;
    let signature: string | null = null;
    let draw: "pending" | undefined;
    let paying: Promise<SettleReply | null> | undefined;
    if (this.mode === "pool" && this.matchId) {
      const wallets = ranking.map((r) => this.seats[r.slot].wallet).filter((w): w is string => !!w);
      const now = Date.now();
      // A room restarted while paying out wakes from its last snapshot and
      // ends the match again: the job frozen the first time is paid, never a
      // ranking recomputed from scores seconds older (review, 2026-10-12).
      const kept = await this.state.storage.get<PayJob>(PAY_KEY);
      const job: PayJob =
        kept && kept.id === this.matchId
          ? kept
          : {
              id: this.matchId,
              ranking: wallets,
              draw: this.dynamic && scoreless(ranking),
              since: now,
              startedAt: this.startedOnChain ?? undefined,
              winnerCount: this.winnerCount,
              tries: 0,
              next: now,
              paid: false,
            };
      // Written down, with an alarm as the safety net, before anything can
      // fail: a room put away mid-call still pays when it wakes.
      if (job !== kept) {
        await this.state.storage.put(PAY_KEY, job);
        await this.state.storage.setAlarm(now + 60_000);
      }
      // Then the ended board, before the payout is asked for: a restart
      // mid-call now wakes ended, and its alarm pays this job. In that order:
      // ended on disk with no job would be a pool nobody pays.
      await this.persist();
      // Do not freeze a scoreless board while individual refunds land.
      // The persisted alarm retries partial refunds after a restart.
      if (job.draw) draw = "pending";
      // A slow settlement must not hold the frozen board hostage. Keep the
      // original request alive, and never retry merely because the UI is due.
      let r: SettleReply | null = null;
      if (!job.draw) {
        paying = this.pay(job);
        let timer: ReturnType<typeof setTimeout> | undefined;
        try {
          r = await Promise.race([
            paying,
            new Promise<null>((resolve) => {
              timer = setTimeout(() => resolve(null), Math.max(0, 1500 - (Date.now() - now)));
            }),
          ]);
        } finally {
          if (timer !== undefined) clearTimeout(timer);
        }
      }
      if (r) {
        pool = r.pool;
        fee = r.fee;
        signature = r.signature;
        for (const row of ranking) {
          const w = this.seats[row.slot].wallet;
          row.payout = w ? (r.amounts[w] ?? 0) : 0;
        }
      }
      // Not paid yet: the board goes out with no signature, which the game
      // shows as PAYOUT PENDING, and the room keeps trying (see pay()).
    }
    this.broadcast({ type: "end", ranking, pool, fee, matchId: this.matchId, signature, draw });
    if (paying) await paying;
    if (draw) {
      const refund = await this.state.storage.get<PayJob>(PAY_KEY);
      if (refund?.draw) await this.pay(refund);
    }
    this.ending = false;
    void this.persist();
    void this.publish();

    if (this.mode === "pool") {
      setTimeout(() => this.close(), 30_000);
      return;
    }
    // Free Play rolls on: a board for a moment, then the next round's minute to
    // join, for whoever is still here and whoever comes.
    setTimeout(() => {
      if (!this.humans().some((s) => s.connected)) {
        this.idle();
        return;
      }
      this.phase = "filling";
      this.startsAt = null;
      this.endsAt = null;
      for (const s of this.seats) Object.assign(s, this.freshBody());
      this.openFill();
    }, BOARD_MS);
  }

  private close() {
    this.stopTimer();
    if (this.endTimer !== null) clearTimeout(this.endTimer);
    this.endTimer = null;
    this.dead = true;
    if (this.mode === "pool") void this.state.storage.put("closed", true);
    for (const s of this.seats) {
      try {
        s.ws?.close(1000, "room closed");
      } catch {
        /* gone */
      }
      s.ws = null;
    }
    void this.publish(true);
  }

  // ---------------------------------------------------------------- the directory

  private summary(closed = false): RoomSummary {
    return {
      id: this.id,
      mode: this.mode,
      tier: this.tier,
      phase: this.phase,
      humans: this.humans().filter((s) => s.connected).length,
      seated: this.seated,
      arrivals: [...this.arrivals],
      seats: this.seatCount,
      fillEndsAt: this.fillEndsAt,
      endsAt: this.endsAt,
      closed,
      matchId: this.matchId,
      full: this.full,
      short: this.mode === "pool" && this.seats.filter((s) => s.staked).length < this.minPlayers,
    };
  }

  /** The shot ledger's totals for this match, added to the directory's running count (GET /combat-stats). */
  private async reportCombat() {
    const c = this.combat;
    this.combat = { checked: 0, legacy: 0, flagged: 0, reasons: {} };
    // Watch-only counts (frame rates, graphics, stalls) go too, combat checks or not.
    if (!c.checked && !c.legacy && !Object.keys(c.reasons).length) return;
    try {
      const lobby = this.env.LOBBY.get(this.env.LOBBY.idFromName("main"));
      await lobby.fetch("https://lobby/combat", { method: "POST", body: JSON.stringify({ mode: this.combatMode(), mode_: this.mode, ...c }) });
    } catch {
      /* the count is a convenience */
    }
  }

  private async publish(closed = false) {
    try {
      const lobby = this.env.LOBBY.get(this.env.LOBBY.idFromName("main"));
      await lobby.fetch("https://lobby/room", { method: "POST", body: JSON.stringify(this.summary(closed)) });
    } catch {
      /* the directory is a convenience; the room is the truth */
    }
  }
}
