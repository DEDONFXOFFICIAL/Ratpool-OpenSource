import { useCallback, useState } from "react";

/**
 * The demo's wallet: a made-up address and nothing behind it.
 *
 * This is what VITE_CHAIN=off runs on — the build ratpool.example has always
 * served, and the one arena work iterates on without a wallet, a faucet or
 * an RPC in the way. It has one job: give the game an identity to hang a
 * session on so every screen past the door works exactly as it does with a
 * real wallet. It cannot sign, it holds nothing, and the mock economy it is
 * paired with says so on every screen that shows a number.
 *
 * The key is kept in localStorage so a reload keeps you in, which is how the
 * demo has always behaved and how §18 of the backlog describes a session.
 * With the chain on this file is not used at all: the adapter remembers the
 * real wallet and reconnects it, and no string copy of a key exists.
 */

const DEMO_KEY = "ratpool.demo.wallet";

function fakePubkey(): string {
  const chars = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let s = "";
  for (let i = 0; i < 44; i++) s += chars[Math.floor(Math.random() * chars.length)];
  return s;
}

function readKey(): string | null {
  try {
    return localStorage.getItem(DEMO_KEY);
  } catch {
    return null;
  }
}

export interface DemoSession {
  connected: boolean;
  publicKey: string | null;
  connect: () => Promise<string>;
  disconnect: () => Promise<void>;
}

export function useDemoSession(): DemoSession {
  const [key, setKey] = useState<string | null>(readKey);

  const connect = useCallback(async () => {
    // A beat, so the door feels like a door rather than a glitch.
    await new Promise((r) => setTimeout(r, 400));
    const k = readKey() ?? fakePubkey();
    try {
      localStorage.setItem(DEMO_KEY, k);
    } catch {
      /* private mode: the session lasts the tab, which is fine for a demo */
    }
    setKey(k);
    return k;
  }, []);

  const disconnect = useCallback(async () => {
    try {
      localStorage.removeItem(DEMO_KEY);
    } catch {
      /* nothing to remove */
    }
    setKey(null);
  }, []);

  return { connected: key !== null, publicKey: key, connect, disconnect };
}

export function shortKey(key: string | null): string {
  if (!key) return "";
  return `${key.slice(0, 4)}…${key.slice(-4)}`;
}
