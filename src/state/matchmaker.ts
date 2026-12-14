// Lobby matchmaking.
//
// A price tier is not one queue — it is as many parallel lobbies as the traffic
// justifies. Each lobby fills independently, seats up to MAX_PLAYERS, and gets a
// fixed window to fill; while one is mid-match another is already taking joins.
// That is what lets a busy $1 tier run several fifty-rat matches at once instead
// of making everyone wait behind a single queue.
//
// Today the population is simulated locally. The shape is the point: a real
// backend replaces the ticker below and every screen keeps working, because the
// screens only ever read a server list and call join().

import { useSyncExternalStore } from "react";
import { CHAIN_ENABLED } from "@/chain/config";
import { matchSecondsFor } from "../arena/shared";
import { MAX_PLAYERS, MIN_PLAYERS, PRICE_TIERS } from "./types";

/** How long a lobby is given to reach {@link MIN_PLAYERS} before it is judged. */
export const LOBBY_WINDOW_SECONDS = 60;

export type LobbyState = "filling" | "live";

export interface LobbyServer {
  id: string;
  tierId: string;
  label: string; // human name, e.g. "Sewer 3"
  players: number;
  secondsLeft: number; // remaining fill window; only meaningful while filling
  state: LobbyState;
  /** Seconds of match left, for lobbies already in progress. */
  matchLeft: number;
}

// Cheaper pools draw more traffic; the 50 USDC tier is thin by nature.
const ARRIVAL_RATE: Record<string, number> = { t1: 2.6, t2: 1.9, t3: 1.1, t4: 0.45 };

let seq = 0;
const nextId = () => `srv_${(++seq).toString(36)}_${Date.now().toString(36)}`;

function makeServer(tierId: string, index: number): LobbyServer {
  return {
    id: nextId(),
    tierId,
    label: `Sewer ${index}`,
    players: Math.floor(Math.random() * 6),
    secondsLeft: LOBBY_WINDOW_SECONDS,
    state: "filling",
    matchLeft: 0,
  };
}

let servers: LobbyServer[] = [];
let labelCounter: Record<string, number> = {};

function openServer(tierId: string): LobbyServer {
  labelCounter[tierId] = (labelCounter[tierId] ?? 0) + 1;
  const s = makeServer(tierId, labelCounter[tierId]);
  servers = [...servers, s];
  return s;
}

// Seed: one lobby taking joins per tier, plus a couple of matches already going.
for (const t of CHAIN_ENABLED ? [] : PRICE_TIERS) {
  openServer(t.id);
  if (t.id === "t1" || t.id === "t2") {
    const live = openServer(t.id);
    live.state = "live";
    live.players = MIN_PLAYERS + Math.floor(Math.random() * 24);
    live.matchLeft = 40 + Math.floor(Math.random() * 160);
  }
}

const subs = new Set<() => void>();
function emit() {
  servers = [...servers];
  subs.forEach((f) => f());
}

/** The player's own lobby, if they are sitting in one. */
let joinedId: string | null = null;

function poisson(mean: number): number {
  // Small means only; good enough for a population sim and cheap per tick.
  let n = 0;
  let p = Math.exp(-mean);
  let acc = p;
  const u = Math.random();
  while (u > acc && n < 12) {
    n++;
    p = (p * mean) / n;
    acc += p;
  }
  return n;
}

function tick() {
  for (const s of servers) {
    if (s.state === "live") {
      s.matchLeft -= 1;
      continue;
    }

    const rate = ARRIVAL_RATE[s.tierId] ?? 1;
    s.players = Math.min(MAX_PLAYERS, s.players + poisson(rate * 0.55));
    s.secondsLeft -= 1;

    // A full lobby does not sit out the rest of its window.
    if (s.players >= MAX_PLAYERS) {
      s.secondsLeft = 0;
    }
  }

  // Retire finished matches.
  servers = servers.filter((s) => !(s.state === "live" && s.matchLeft <= 0));

  // Judge expired windows. The player's own lobby is left alone — the UI owns
  // that decision so it can show the pooling step rather than silently starting.
  //
  // "Left alone" is load-bearing, not a convenience: if the ticker were allowed
  // to flip the player's own lobby live, the pooling dialog would be collecting
  // a stake for a match that had already begun without them.
  for (const s of servers) {
    if (s.state !== "filling" || s.secondsLeft > 0 || s.id === joinedId) continue;
    if (s.players >= MIN_PLAYERS) {
      s.state = "live";
      s.matchLeft = matchSecondsFor(s.tierId, s.players);
    } else {
      // Not enough rats. Nobody was charged; the window simply restarts.
      s.secondsLeft = LOBBY_WINDOW_SECONDS;
      s.players = Math.max(0, s.players - 1);
    }
  }

  // Always keep exactly one lobby per tier open for joins, and let a second one
  // open alongside it when the first is nearly full — that is the parallelism.
  for (const t of PRICE_TIERS) {
    const filling = servers.filter((s) => s.tierId === t.id && s.state === "filling");
    if (filling.length === 0) {
      openServer(t.id);
    } else if (filling.length < 3 && filling.every((s) => s.players > MAX_PLAYERS * 0.8)) {
      openServer(t.id);
    }
  }

  emit();
}

let timer: number | null = null;
function ensureTicking() {
  if (CHAIN_ENABLED || timer !== null || typeof window === "undefined") return;
  timer = window.setInterval(tick, 1000);
}

export function subscribeLobbies(cb: () => void): () => void {
  ensureTicking();
  subs.add(cb);
  return () => {
    subs.delete(cb);
  };
}

export function getLobbies(): LobbyServer[] {
  return servers;
}

/** React view of the live server list. */
export function useLobbies(): LobbyServer[] {
  return useSyncExternalStore(subscribeLobbies, getLobbies, getLobbies);
}

export interface TierActivity {
  waiting: number; // rats sitting in lobbies that are still filling
  inMatch: number; // rats currently playing
  openLobbies: number;
  liveLobbies: number;
}

export function tierActivity(tierId: string, list: LobbyServer[] = servers): TierActivity {
  let waiting = 0;
  let inMatch = 0;
  let openLobbies = 0;
  let liveLobbies = 0;
  for (const s of list) {
    if (s.tierId !== tierId) continue;
    if (s.state === "live") {
      inMatch += s.players;
      liveLobbies++;
    } else {
      waiting += s.players;
      openLobbies++;
    }
  }
  return { waiting, inMatch, openLobbies, liveLobbies };
}

/**
 * Seat the player. They go into the fullest lobby that still has room, because
 * the fastest way to start a match is to finish filling one rather than to
 * spread thinly across several.
 *
 * A match that has started is never a candidate — not the fullest one, not the
 * only one, not ever. That is the rule the whole lobby model hangs off: a late
 * arrival plays a fraction of the match everyone else paid the same stake for,
 * and lands on a board they had no chance to climb. If nothing is taking joins,
 * the answer is a new lobby, never a running one.
 */
export function joinLobby(tierId: string): LobbyServer {
  if (CHAIN_ENABLED) throw new Error("Matchmaking is unavailable right now.");
  ensureTicking();
  const open = servers
    .filter(
      (s) =>
        s.tierId === tierId &&
        s.state === "filling" &&
        s.matchLeft === 0 &&
        s.secondsLeft > 0 &&
        s.players < MAX_PLAYERS,
    )
    .sort((a, b) => b.players - a.players);
  const target = open[0] ?? openServer(tierId);
  target.players = Math.min(MAX_PLAYERS, target.players + 1);
  target.secondsLeft = Math.max(target.secondsLeft, 8); // never seat someone into a dead window
  joinedId = target.id;
  emit();
  return target;
}

/** Leave before the pool forms. Nothing was charged, so this is a clean exit. */
export function leaveLobby() {
  const s = servers.find((x) => x.id === joinedId);
  if (s) s.players = Math.max(0, s.players - 1);
  joinedId = null;
  emit();
}

/** Extend the current lobby's window when the player chooses to keep waiting. */
export function extendLobby(seconds = 30) {
  const s = servers.find((x) => x.id === joinedId);
  if (s) s.secondsLeft = seconds;
  emit();
}

/** The pool has formed: the lobby is now a match, and the player is committed. */
export function startJoinedLobby() {
  const s = servers.find((x) => x.id === joinedId);
  if (s) {
    s.state = "live";
    s.matchLeft = matchSecondsFor(s.tierId, s.players);
  }
  joinedId = null;
  emit();
}

export function getLobby(id: string): LobbyServer | undefined {
  return servers.find((s) => s.id === id);
}
