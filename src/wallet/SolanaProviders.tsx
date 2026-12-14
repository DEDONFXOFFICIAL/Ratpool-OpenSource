import React, { Suspense, lazy, useCallback, useEffect, useMemo, useState } from "react";
import { PRIVY_REMOUNT_EVENT } from "@/native/appShell";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { RPC_ENDPOINT } from "@/chain/config";
import { PRIVY_ENABLED, PRIVY_WALLET_NAME } from "./privy";

// Privy is a large dependency and the Google door is optional: loaded only
// on a build that has an app id, so the demo never ships it.
const PrivyShell = lazy(() => import("./PrivyShell"));

// Sign-in is Google only. Keep autoConnect on the embedded wallet by dropping
// any other remembered wallet name before the provider reads it. The
// platform wallet ("Privy") is left alone: PrivyShell re-selects it after a
// Google sign-in, so its session is unaffected.
try {
  const remembered = localStorage.getItem("walletName");
  if (remembered && remembered.replace(/^"|"$/g, "") !== PRIVY_WALLET_NAME) {
    localStorage.removeItem("walletName");
  }
} catch {
  /* no storage: nothing was remembered to drop */
}

/**
 * The chain context the whole app sits inside.
 *
 * There is deliberately no list of wallets here. Sign-in is Google alone
 * (the door offers nothing else): Privy signs the player in and makes them
 * an embedded Solana wallet, which announces itself through the Wallet
 * Standard and the adapter picks it up.
 *
 * `autoConnect` is what makes a connected wallet feel like a session: the
 * adapter remembers which wallet was chosen and reconnects on the next visit
 * without a second approval prompt. That is also why the game no longer keeps
 * its own copy of the public key in localStorage — a remembered string is not
 * a wallet that can sign, and the two drifting apart is how you get a hub that
 * greets you by address and then fails at the first stake.
 */
export function SolanaProviders({ children }: { children: React.ReactNode }) {
  const wallets = useMemo(() => [], []);

  // Inside the app, a Google sign-in comes back as a link rather than a page
  // load (src/native/appShell.ts). Re-mounting Privy alone lets it read the
  // result off the URL and finish, without reloading the whole game.
  const [privyKey, setPrivyKey] = useState(0);
  useEffect(() => {
    const remount = () => setPrivyKey((k) => k + 1);
    window.addEventListener(PRIVY_REMOUNT_EVENT, remount);
    return () => window.removeEventListener(PRIVY_REMOUNT_EVENT, remount);
  }, []);

  // A rejected connection is a user changing their mind, not a fault. Anything
  // else is worth having in the console, because the alternative is a button
  // that silently does nothing.
  const onError = useCallback((err: unknown) => {
    const name = (err as { name?: string })?.name;
    if (name === "WalletConnectionError" || name === "WalletNotSelectedError") return;
    console.warn("[wallet]", err);
  }, []);

  return (
    <ConnectionProvider endpoint={RPC_ENDPOINT} config={{ commitment: "confirmed" }}>
      <WalletProvider wallets={wallets} autoConnect onError={onError}>
        {PRIVY_ENABLED ? (
          <Suspense fallback={null}>
            <PrivyShell key={privyKey} />
          </Suspense>
        ) : null}
        {children}
      </WalletProvider>
    </ConnectionProvider>
  );
}
