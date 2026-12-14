import type { KillStreak, PlacementOrder } from "../arena/shared";
import type { CharacterTraits } from "@/state/types";

/**
 * What the room server and the game say to each other.
 *
 * One file, imported by both sides (the server bundles it from here), so
 * the two can never disagree about a field name. Everything is JSON over a
 * WebSocket; at this scale that is the right trade — a message is a few
 * dozen bytes and a room sends a few hundred a second.
 *
 * The model, in one paragraph. Every rat has one owner: a player's rat is
 * owned by that player's browser, a bot by whichever browser is the room's
 * host. The owner simulates it — physics, controls, aim — and reports its
 * state fifteen times a second; everyone else draws a puppet from those
 * reports. A hit is claimed by the shooter's browser (it is the one that saw
 * the round land) and applied by the server, which holds every rat's health
 * and score, decides every kill, moves the zone, keeps the clock, and at the
 * end writes the ranking and signs it for the money functions. So a browser
 * can lie about where its rat is and what it hit, within the limits the
 * server checks — and cannot touch anyone's score, the clock, or the payout.
 */

export const PROTOCOL_VERSION = 1;

/**
 * The game's physics and arena as a number, raised whenever a change makes one
 * build move a rat differently from another. The room hands its bots only to a
 * game running the current one: a phone on an old app ran them under old
 * physics, and everyone else saw bots slide through walls and shoot from
 * nowhere (2026-09-28). Builds from before this field send nothing (0).
 * 3: bots hold fire on anyone they would be off-screen to, and stand up out of
 * everyone's sight (2026-09-29).
 * 4: every shot, throw and swing is numbered and every hit names the one that
 * caused it, so the room can check it (2026-09-30).
 * 5: magazines and reserves doubled, the cutlass swings every 0.4 s
 * (2026-10-07): bots run by an older game would fight with the old ones.
 * 6: the SMG at 9 a bullet, the bazooka one rocket a second (2026-10-21).
 */
export const SIM_VERSION = 6;

/** What landed: a bullet, a rocket's direct hit, a blast, gas, or a blade. */
export type HitKind = "b" | "r" | "s" | "g" | "m";

/** How often an owner reports its rats. */
// 20, up from 15 (tester session, 2026-10-18): other rats drawn nearer to
// where they are, so a rat that has not reached you on your screen has not
// reached you.
export const STATE_HZ = 20;

export type RoomMode = "free" | "pool";

/**
 * A room's life. A pool room goes filling → locked → countdown → live →
 * ended, or to cancelled from filling or locked. "locked" is the moment the
 * fill window closes: nobody joins or walks away after it, and the stakes are
 * being collected. A Free Play room skips it. Older games do not know
 * "locked" and simply keep waiting through it.
 */
export type RoomPhase = "filling" | "locked" | "countdown" | "live" | "ended" | "cancelled";

/** One seat in the room: a player, or a bot standing in for one. */
export interface SeatInfo {
  slot: number;
  name: string;
  traits: CharacterTraits;
  arsenal: number[];
  weapon: number;
  gear: string[];
  /** A bot, simulated by the host. */
  bot: boolean;
  /** The player's wallet, when it is a player. */
  wallet?: string;
  /** Present, or a player who has dropped (their rat stands where it was). */
  connected: boolean;
}

/** One rat, as its owner reports it. Short keys: this is sent 15 times a second. */
export interface FighterState {
  /** slot */
  s: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  /** facing: -1 | 1 */
  f: number;
  /** aim, unit vector */
  ax: number;
  ay: number;
  /** weapon index */
  w: number;
  /** crouching */
  c: 0 | 1;
  /** thrusting (jetpack on) */
  t: 0 | 1;
  /** dead (owner's view; the server's is authoritative for the board) */
  d: 0 | 1;
  /** reloading */
  r: 0 | 1;
  /** standing on something (the owner's physics knows; a puppet's does not) */
  g: 0 | 1;
  /**
   * The sender's own clock when it sent this, ms: lets a receiving game
   * spread a bunch of late reports back over the time they were sent in
   * (puppetTrail.ts). Smoothing only; the room checks nothing by it.
   */
  ts?: number;
}

/**
 * Something a rat did that everyone should see.
 *
 * `id` on a shot, a throw or a swing: the sender's own running number for
 * it, so every hit it causes can name it (ClientMessage "hit", `e`) and the
 * room can check the hit against the shot (server/src/room.ts). Absent from
 * builds before SIM_VERSION 4.
 */
export type FighterEvent =
  | { k: "fire"; s: number; w: number; x: number; y: number; a: number[]; px: number; py: number; id?: number }
  | { k: "nade"; s: number; x: number; y: number; vx: number; vy: number; id?: number }
  | { k: "melee"; s: number; id?: number }
  | { k: "switch"; s: number; w: number }
  | { k: "reload"; s: number }
  | { k: "respawn"; s: number; x: number; y: number }
  | { k: "pickup"; s: number; id: number };

// ---------------------------------------------------------------- client → server

export type ClientMessage =
  | {
      type: "hello";
      v: number;
      poolVersion?: number;
      /** SIM_VERSION of the sender's game; absent from older builds. */
      sim?: number;
      /** The player's wallet, base58. */
      wallet: string;
      /** Signature (base64) over `ratpool room <roomId> <issued>` by the wallet. */
      sig: string;
      /** ms since epoch when the signature was made; stale ones are refused. */
      issued: number;
      /** The connection's challenge, signed into `sig`. Absent from builds before 0.4.7.2. */
      nonce?: string;
      /** The sign-in service's identity token: the Google sign-in behind this wallet. From 0.4.7.7. */
      idt?: string;
      name: string;
      traits: CharacterTraits;
      arsenal: number[];
      weapon: number;
      gear: string[];
    }
  | { type: "state"; f: FighterState[] }
  | { type: "ev"; e: FighterEvent }
  /**
   * The shooter saw a hit. `dot` for gas, which bites on a timer. `e` is the
   * shot, throw or swing that caused it (its event `id`), `k` what landed
   * (see HitKind) and `w` the weapon it came from; absent from older builds.
   */
  | { type: "hit"; v: number; a: number; d: number; dot?: boolean; e?: number; k?: HitKind; w?: number }
  /** The stake is approved on chain for this seat; the server checks. */
  | { type: "staked" }
  /** How smoothly this game ran, once a match (frames per second, render scale); counted only. */
  | { type: "perf"; fps: number; rs: number }
  /** The game stood still this long (ms) with the screen showing, how many rats were in the room, seconds left; counted only. */
  | { type: "stall"; ms: number; rats: number; left: number }
  /** The game's graphics were lost, came back, made the game reload, or are plain drawing; counted only. */
  | { type: "gl"; ev: "lost" | "restored" | "reloaded" | "canvas" }
  | { type: "ping"; t: number }
  | { type: "leave" };

// ---------------------------------------------------------------- server → client

export interface Scores {
  [slot: number]: PlacementOrder & { score: number; kills: number; deaths: number; hp: number };
}

export interface RankingRow {
  slot: number;
  score: number;
  kills: number;
  /** Base units of USDC paid, when the room had a pool. */
  payout?: number;
}

export type ServerMessage =
  /**
   * Sent the moment a connection opens: a one-time value the hello signs
   * (roomSignInMessage), so a sign-in captured from one connection cannot be
   * replayed into another.
   */
  | { type: "challenge"; nonce: string }
  | {
      type: "welcome";
      you: number;
      room: { id: string; mode: RoomMode; tier: string | null; matchId: string | null; seats: number };
      seats: SeatInfo[];
      host: number;
      phase: RoomPhase;
      /** Server clock, ms. Client keeps an offset against this. */
      now: number;
      startsAt: number | null;
      endsAt: number | null;
      zone: { idx: number; endsAt: number } | null;
      scores: Scores;
      /** How many of this room's seats have an approved stake. Pool rooms only. */
      staked: number;
      /** Confirmed transfers into the vault, separate from wallet approvals. */
      collected?: number;
      /** Seconds the lobby has left to fill. Pool rooms, while filling. */
      fillEndsAt: number | null;
      /** The room's random seed, for the things both sides must agree on. */
      seed: number;
      /** This seat's admission ticket for the pool's match: the sponsor
       *  co-signs a join only with it (api/match/sponsor.ts). Pool rooms. */
      admit?: { match: string; exp: number; sig: string };
      /** Where the room has this seat's own rat, in a live match: a game
       *  rebuilt mid-match starts it there, not at a fresh spawn. */
      at?: { x: number; y: number };
    }
  | { type: "seat"; seat: SeatInfo }
  | { type: "gone"; slot: number; seat: SeatInfo | null }
  | { type: "host"; slot: number }
  | { type: "phase"; phase: RoomPhase; startsAt: number | null; endsAt: number | null; fillEndsAt: number | null; staked: number; collected?: number }
  | { type: "state"; from: number; f: FighterState[] }
  /** `at`: the server's clock when it relayed the event, so a game catching up
   *  after a stall can tell an old shot from a new one. Absent from older servers. */
  | { type: "ev"; e: FighterEvent; at?: number }
  | { type: "hp"; s: number; hp: number; a: number; dot: boolean }
  | { type: "kill"; v: number; a: number; respawnAt: number; streak?: KillStreak }
  | { type: "scores"; scores: Scores; now: number }
  | { type: "zone"; idx: number; endsAt: number }
  | { type: "end"; draw?: "pending" | "refunded"; ranking: RankingRow[]; pool: number; fee: number; matchId: string | null; signature: string | null }
  | { type: "pong"; t: number; now: number }
  /** The room let the player go before the pool locked: they are out of it. */
  | { type: "left" }
  | { type: "error"; msg: string; fatal?: boolean };

/** What the lobby directory returns for the stakes screen. */
export interface LobbyListing {
  rooms: {
    id: string;
    mode: RoomMode;
    tier: string | null;
    phase: RoomPhase;
    humans: number;
    seats: number;
    fillEndsAt: number | null;
    endsAt: number | null;
    /** A pool room that filled up takes nobody new, even if a seat frees. */
    full?: boolean;
  }[];
  now: number;
}

/**
 * The text a wallet signs to enter a room. Line for line what the server
 * checks: with the connection's challenge from 0.4.7.2, without it before.
 */
export function roomSignInMessage(roomId: string, issued: number, nonce?: string): string {
  return nonce ? `ratpool room ${roomId} ${issued} ${nonce}` : `ratpool room ${roomId} ${issued}`;
}
