/**
 * Who is at the door: a wallet, proven by a signature.
 *
 * The room sends each new connection a one-time challenge; the client signs
 * `ratpool room <roomId> <issued> <challenge>` with its platform wallet
 * (Privy signs silently). The server checks the signature against the
 * wallet's public key, that the room is this room, that `issued` is recent,
 * and that the challenge is the one this connection was given, so a captured
 * sign-in cannot be replayed into another connection. Builds before 0.4.7.2
 * sign without the challenge; the room accepts them until ROOM_SIGNIN is
 * "challenge" (room.ts hello).
 *
 * Ed25519 through WebCrypto, which Workers support natively. No library.
 */

import { roomSignInMessage } from "../../src/net/protocol";

const ALPHABET = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

/** base58 → bytes. Solana addresses are 32 bytes; anything else is refused. */
export function base58ToBytes(s: string): Uint8Array | null {
  if (!s || s.length > 64) return null;
  const bytes: number[] = [];
  for (const ch of s) {
    let carry = ALPHABET.indexOf(ch);
    if (carry < 0) return null;
    for (let i = 0; i < bytes.length; i++) {
      carry += bytes[i] * 58;
      bytes[i] = carry & 0xff;
      carry >>= 8;
    }
    while (carry > 0) {
      bytes.push(carry & 0xff);
      carry >>= 8;
    }
  }
  for (const ch of s) {
    if (ch !== "1") break;
    bytes.push(0);
  }
  return Uint8Array.from(bytes.reverse());
}

function base64ToBytes(s: string): Uint8Array | null {
  try {
    const bin = atob(s);
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** How old a sign-in may be. */
const MAX_AGE_MS = 5 * 60_000;

export async function verifyRoomSignIn(
  roomId: string,
  wallet: string,
  sig: string,
  issued: number,
  nonce?: string,
): Promise<boolean> {
  if (!Number.isFinite(issued) || Math.abs(Date.now() - issued) > MAX_AGE_MS) return false;
  const pub = base58ToBytes(wallet);
  const signature = base64ToBytes(sig);
  if (!pub || pub.length !== 32 || !signature || signature.length !== 64) return false;
  try {
    const key = await crypto.subtle.importKey("raw", pub, { name: "Ed25519" }, false, ["verify"]);
    const message = new TextEncoder().encode(roomSignInMessage(roomId, issued, nonce));
    return await crypto.subtle.verify({ name: "Ed25519" }, key, signature, message);
  } catch {
    return false;
  }
}
