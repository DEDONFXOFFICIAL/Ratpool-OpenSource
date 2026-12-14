import { CHAIN_ENABLED } from "@/chain/config";

/**
 * Where the room server is, if there is one.
 *
 * With it, matches are rooms on the server: real players, bots only in the
 * seats nobody has taken, the score kept and the pool settled by the server.
 * Without it — the demo, or a devnet build with no VITE_ROOM_SERVER_URL —
 * every match is the local one it always was: the player and a room of bots
 * on their own machine. Both stay, and every screen checks NET_ENABLED
 * rather than assuming.
 *
 * A room needs a wallet to sign in with, so the chain has to be on.
 */
const env = import.meta.env as unknown as Record<string, string | undefined>;

export const ROOM_SERVER_URL: string | null = (env.VITE_ROOM_SERVER_URL || "").replace(/\/$/, "") || null;
export const NET_ENABLED = CHAIN_ENABLED && ROOM_SERVER_URL !== null;
