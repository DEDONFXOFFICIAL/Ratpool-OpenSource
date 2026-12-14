import { useEffect, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { CHAIN_ENABLED, CLUSTER, SERVER_URL } from "@/chain/config";
import { DB_ENABLED } from "@/chain/db";
import { freePlayDetail, freePlayStartDetail, proveWalletRequest, type FreeAimSummary } from "@/chain/walletRequest";
import { readSealed, writeSealed } from "./integrity";
import { profileScope } from "./profileScope";
import { freePlaySkullsForRank } from "./skulls";

type Sign = (message: Uint8Array) => Promise<Uint8Array>;
export interface FreeSession { id: string; owner: string | null; ranked: boolean; rewardVersion?: number }
interface Claim { aim?: FreeAimSummary; id: string; rank: number; elapsedMs: number; at: number; rewardVersion?: number }
interface FreeScores { total: number; credited: Record<string, number>; pending: Claim[]; rejected?: Record<string, string> }
const KEY = `ratpool.freeSkulls.${CHAIN_ENABLED ? CLUSTER : "demo"}`;
const EVENT = "ratpool:free-skulls";
const empty = (): FreeScores => ({ total: 0, credited: {}, pending: [] });

export function loadFreeScores(): FreeScores {
  const data = readSealed<FreeScores>(KEY, empty(), "reject");
  return data && Number.isSafeInteger(data.total) && data.total >= 0 &&
    typeof data.credited === "object" && data.credited !== null && Array.isArray(data.pending) ? data : empty();
}
function save(owner: string | null, data: FreeScores) {
  if (profileScope() !== owner) return;
  writeSealed(KEY, data);
  window.dispatchEvent(new Event(EVENT));
}
async function request(owner: string, sign: Sign, action: "start" | "finish", claim: { aim?: FreeAimSummary; id: string; rank?: number; elapsedMs?: number; rewardVersion?: number }) {
  const version = claim.rewardVersion ?? 1;
  const detail = action === "start" ? freePlayStartDetail(claim.id, version) : freePlayDetail(claim.id, claim.rank!, claim.elapsedMs!, version, claim.aim);
  const proof = await proveWalletRequest(owner, `freeplay-${action}`, detail, sign, CLUSTER);
  const res = await fetch(SERVER_URL + "/api/profile", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ freePlay: action, wallet: owner, session: claim.id, rank: claim.rank, elapsedMs: claim.elapsedMs, aim: claim.aim, rewardVersion: version, proof }),
    signal: AbortSignal.timeout(30_000),
  });
  const data = await res.json() as { ok: boolean; session: string; awarded: number; total: number; error?: string };
  if (!res.ok || data.ok !== true || data.session !== claim.id) {
    throw Object.assign(new Error(data.error || "Rankings unavailable"), { status: res.ok ? 503 : res.status });
  }
  return data;
}

/** A retry keeps the same server clock if its first response was lost. */
export function createFreeSession(owner: string | null): FreeSession {
  return { id: crypto.randomUUID(), owner, ranked: !CHAIN_ENABLED, rewardVersion: 2 };
}

/** Free Play always ranks. A failed registration must never become practice. */
export async function beginFreePlay(owner: string | null, sign?: Sign, session = createFreeSession(owner)): Promise<FreeSession> {
  if (!CHAIN_ENABLED) return session;
  if (!DB_ENABLED) throw new Error("Free Play rankings are not configured. Please update RatPool.");
  if (!owner || !sign) throw new Error("Reconnecting your account for Free Play…");
  if (session.owner !== owner || profileScope() !== owner) throw new Error("Your account changed. Please sign in again.");
  await request(owner, sign, "start", session);
  if (profileScope() !== owner) throw new Error("Your account changed. Please sign in again.");
  session.ranked = true;
  return session;
}

/** Exactly one human per local match. Bots are never passed to this function.
 * Awards use placement including bots, not a human-only reordered podium. */
export function finishFreePlay(session: FreeSession, rank: number, elapsedMs: number, valid: boolean, aim?: FreeAimSummary): "credited" | "pending" | "practice" {
  if (!valid || !session.ranked || profileScope() !== session.owner || !Number.isInteger(rank) || rank < 1 || rank > 40 ||
      !Number.isFinite(elapsedMs) || elapsedMs < 600000 || elapsedMs > 630000) return "practice";
  const scores = loadFreeScores();
  if (scores.credited[session.id] !== undefined) return "credited";
  if (!CHAIN_ENABLED) {
    const awarded = freePlaySkullsForRank(rank, session.rewardVersion ?? 1);
    scores.total += awarded;
    scores.credited[session.id] = awarded;
    save(session.owner, scores);
    return "credited";
  }
  if (!scores.pending.some((c) => c.id === session.id)) {
    scores.pending.push({ id: session.id, aim, rank, elapsedMs: Math.floor(elapsedMs), at: Date.now(), rewardVersion: session.rewardVersion ?? 1 });
    save(session.owner, scores);
  }
  return "pending";
}

const flushing = new Set<string>();
async function flush(owner: string, sign: Sign) {
  if (!DB_ENABLED || flushing.has(owner) || profileScope() !== owner) return;
  flushing.add(owner);
  try {
    for (const claim of loadFreeScores().pending) {
      if (profileScope() !== owner) return;
      try {
        // A fresh proof on each retry; the session itself is idempotent in SQL.
        const result = await request(owner, sign, "finish", claim);
        if (profileScope() !== owner) return;
        if (!Number.isSafeInteger(result.total) || result.total < 0 || result.awarded !== freePlaySkullsForRank(claim.rank, claim.rewardVersion ?? 1)) break;
        const current = loadFreeScores();
        current.total = Math.max(current.total, result.total);
        current.credited[claim.id] = result.awarded;
        current.pending = current.pending.filter((c) => c.id !== claim.id);
        // Keep receipts for result screens, with bounded device storage.
        current.credited = Object.fromEntries(Object.entries(current.credited).slice(-500));
        save(owner, current);
      } catch (error) {
        if (profileScope() !== owner) return;
        if ((error as { status?: number }).status === 400) {
          const current = loadFreeScores();
          current.pending = current.pending.filter((c) => c.id !== claim.id);
          current.rejected = Object.fromEntries(Object.entries({ ...current.rejected, [claim.id]: (error as Error).message }).slice(-500));
          save(owner, current);
        } else break; // Network/service outage: preserve for next online retry.
      }
    }
  } finally { flushing.delete(owner); }
}

/** Mounted at the app root: credits retry even after leaving results. */
export function useFreePlayScores(owner: string | null): FreeScores {
  const { publicKey, signMessage } = useWallet();
  const [scores, setScores] = useState(loadFreeScores);
  useEffect(() => {
    const read = () => setScores(loadFreeScores());
    const sync = () => {
      read();
      if (owner && publicKey?.toBase58() === owner && signMessage) void flush(owner, signMessage);
    };
    sync();
    window.addEventListener(EVENT, sync);
    window.addEventListener("online", sync);
    const timer = window.setInterval(sync, 20_000);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener(EVENT, sync);
      window.removeEventListener("online", sync);
    };
  }, [owner, publicKey, signMessage]);
  return scores;
}
