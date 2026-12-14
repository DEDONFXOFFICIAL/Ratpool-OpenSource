import { api, type Env } from "./api";
import { MAX_PLAYERS, MIN_PLAYERS } from "../../src/state/types";

type Status = { economyVersion: number; programId: string; escrowReady: boolean; paidPoolsPaused: boolean };

export function paidStatus(env: Env, status: Status) {
  const minPlayers = Number(env.MIN_POOL_PLAYERS ?? MIN_PLAYERS);
  const compatible = !!env.ROOM_SIGNING_KEY && !!env.ESCROW_PROGRAM && minPlayers === 2 && MAX_PLAYERS === 40 &&
    !(Number(env.MATCH_SECONDS_OVERRIDE) > 0) && status.economyVersion === 7 &&
    status.programId === env.ESCROW_PROGRAM && status.escrowReady === true;
  const ok = compatible && status.paidPoolsPaused === false;
  return { ok, paidReady: ok, compatible, service: "ratpool-rooms", economyVersion: 7, minPlayers,
    maxPlayers: MAX_PLAYERS, apiEconomyVersion: status.economyVersion, paidPoolsPaused: status.paidPoolsPaused };
}

// Bound expensive reads from public monitoring. The room-opening control
// always reads escrow independently, even during this short monitoring cache.
let cached: { expires: number; status: Status } | undefined;
export async function checkPaid(env: Env) {
  if (cached && Date.now() < cached.expires) return paidStatus(env, cached.status);
  const status = await api<Status>(env, "/api/match/status", { readiness: true }, AbortSignal.timeout(8000));
  const result = paidStatus(env, status);
  cached = { expires: Date.now() + 10_000, status };
  return result;
}
