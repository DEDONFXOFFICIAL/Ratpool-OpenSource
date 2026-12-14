import { useEffect, useRef } from "react";
import { getIdentityToken, PrivyProvider, useLoginWithOAuth, usePrivy } from "@privy-io/react-auth";
import { useCreateWallet, useExportWallet, useStandardWallets, useWallets } from "@privy-io/react-auth/solana";
import { useWallet } from "@solana/wallet-adapter-react";
import type { WalletName } from "@solana/wallet-adapter-base";
import { createSolanaRpc, createSolanaRpcSubscriptions } from "@solana/kit";
import { CLUSTER, RPC_ENDPOINT } from "@/chain/config";
import { PRIVY_APP_ID, PRIVY_READY_EVENT, PRIVY_WALLET_NAME, privyActions, privyStatus, setPrivyStatus } from "./privy";
import { IN_APP, noteSignedIn, noteSignInStarted } from "@/native/appShell";

/**
 * Privy, beside the app. Loaded lazily by SolanaProviders and only on a
 * build with an app id, so the demo never ships it — and mounted as a
 * sibling of the game rather than around it, because nothing in the game
 * calls Privy directly: only the bridge below does. So the game renders at
 * once and Privy's two megabytes arrive in the background; a door that
 * wrapped the whole tree was a black screen until they did.
 *
 * No Privy modal is ever shown: the door is ours, Google goes through
 * `initOAuth`, and the embedded wallet is Solana-only, made for every
 * account on first sign-in, with Privy's confirmation modals off: the player
 * signed in to not see wallet prompts, and the two transactions they make
 * are an approval the server co-signed and its revocation.
 */
export default function PrivyShell() {
  const chain = CLUSTER === "mainnet-beta" ? "solana:mainnet" : "solana:devnet";
  return (
    <PrivyProvider
      appId={PRIVY_APP_ID!}
      config={{
        // Inside the Android app, Google's page opens in a secure browser tab
        // (MainActivity sends every off-app navigation there) and Privy then
        // returns to https://www.ratpool.example/app-auth, a link the app owns, so
        // Android hands it back to the app (see src/native/appShell.ts). The
        // web view itself never shows Google, which is why Privy's refusal of
        // OAuth in embedded browsers can be lifted here and only here.
        ...(IN_APP
          ? { customOAuthRedirectUrl: "https://www.ratpool.example/app-auth", allowOAuthInEmbeddedBrowsers: true }
          : {}),
        loginMethods: ["google"],
        appearance: { theme: "dark", accentColor: "#c9a24a", walletChainType: "solana-only" },
        embeddedWallets: {
          solana: { createOnLogin: "all-users" },
          ethereum: { createOnLogin: "off" },
          showWalletUIs: false,
        },
        solana: {
          rpcs: {
            [chain]: {
              rpc: createSolanaRpc(RPC_ENDPOINT),
              rpcSubscriptions: createSolanaRpcSubscriptions(RPC_ENDPOINT.replace(/^http/, "ws")),
            },
          },
        },
      }}
    >
      <PrivyBridge />
    </PrivyProvider>
  );
}

/** Privy's OAuth callback is in the address bar: the player is on the way back from Google. */
export function hasOAuthCode(): boolean {
  try {
    return new URLSearchParams(window.location.search).has("privy_oauth_code");
  } catch {
    return false;
  }
}

/**
 * The bridge from Privy to the wallet adapter. Rendered inside the
 * WalletProvider (it selects the wallet there) and inside the PrivyProvider
 * (it reads the session there). Announces itself to the door with an event
 * once its actions exist, so the Google button can wait for it.
 *
 *   1. Someone is signed in but has no embedded wallet: make one. Login
 *      is configured to, but on the first real run that took long enough
 *      to read as stuck, so this asks outright a moment later.
 *   2. Someone is signed in and the embedded wallet exists: register it on
 *      the window through the Wallet Standard, select it, connect it. From
 *      then on the adapter, the store and the economy see a wallet named
 *      "Privy" and nothing else
 *      changes. The registration is the snippet Privy's own docs give for
 *      exactly this, without the typed event class: a CustomEvent whose
 *      detail is the callback is what the registry reads.
 */
function PrivyBridge() {
  const { ready, authenticated, logout, user, getAccessToken } = usePrivy();
  // Signed in: the app stops taking sign-in links (appShell).
  useEffect(() => {
    if (IN_APP && authenticated) noteSignedIn();
  }, [authenticated]);
  const { initOAuth, state: oauth } = useLoginWithOAuth({
    // The callback is handed an error code, a short string such as
    // "oauth_account_suspended", not an Error.
    onError: (code) => setPrivyStatus("error", "", "Google sign-in failed: " + String(code)),
  });
  const { wallets } = useStandardWallets();
  // The user's own Solana wallets, which is the list that changes when the
  // embedded one is created a moment after sign-in.
  const { wallets: owned } = useWallets();
  const { select, connect, wallet, connected, connecting } = useWallet();
  const { createWallet } = useCreateWallet();
  const { exportWallet } = useExportWallet();
  const registered = useRef<{ wallet: unknown; off: () => void } | null>(null);
  const creating = useRef(false);
  // A previously selected adapter being let go of before selecting Privy.
  const lettingGo = useRef(false);
  // Back from Google: the address bar carries Privy's code, and Privy is
  // exchanging it. That takes a few seconds, during which nothing in the
  // hook state says so — and a door that shows its options meanwhile gets
  // tapped again, which starts the sign-in over. This is the loop the owner
  // hit twice. So the return is busy until it is signed in or has failed.
  const oauthReturn = useRef(hasOAuthCode());
  useEffect(() => {
    if (!oauthReturn.current) return;
    const t = window.setTimeout(() => {
      if (!oauthReturn.current) return;
      oauthReturn.current = false;
      setPrivyStatus("error", "", "Google sign-in did not complete. Try again.");
    }, 45000);
    return () => window.clearTimeout(t);
  }, []);

  // A previously selected adapter, if it is not the embedded wallet.
  const external = wallet && wallet.adapter.name !== PRIVY_WALLET_NAME ? wallet : null;

  // 1. Make the wallet, rather than wait for it. Privy refuses a second one
  //    for a user who has one, which makes the call safe to make even if
  //    login's own creation lands first.
  useEffect(() => {
    if (!ready || !authenticated || !user || creating.current) return;
    const has = user.linkedAccounts.some(
      (a) => a.type === "wallet" && a.chainType === "solana" && a.walletClientType === "privy",
    );
    if (has) return;
    const t = window.setTimeout(() => {
      creating.current = true;
      createWallet().catch((e) => {
        creating.current = false;
        const msg = (e as Error)?.message ?? String(e);
        if (!/already/i.test(msg)) setPrivyStatus("error", "", "Could not make your wallet: " + msg);
      });
    }, 1500);
    return () => window.clearTimeout(t);
  }, [ready, authenticated, user, createWallet]);

  useEffect(() => {
    // Only offer Google once Privy is actually ready. initOAuth redirects the
    // page (window.assign) the moment it is called — but if it is called
    // before Privy has finished loading it rejects before redirecting, and on
    // a phone (where the 2MB SDK takes seconds to arrive) that reads as a tap
    // that does nothing but bounce back to the buttons. So the door's button
    // waits for this, and PRIVY_READY_EVENT only fires when ready is true.
    privyActions.signInWithGoogle = ready
      ? () => {
          // The app takes the link back from Google only after this (appShell).
          if (IN_APP) noteSignInStarted();
          return initOAuth({ provider: "google" });
        }
      : null;
    privyActions.logout = logout;
    // The identity token proves the Google sign-in to a pool room. It lasts
    // an hour; asking for the access token first renews both when due.
    privyActions.identityToken = ready
      ? async () => {
          await getAccessToken().catch(() => null);
          return getIdentityToken();
        }
      : null;
    privyActions.exportWallet = (address) => exportWallet({ address });
    // Abandon a session mid-creation and put the Google door back.
    privyActions.startOver = async () => {
      if (wallet) {
        await wallet.adapter.disconnect().catch(() => {});
        select(null);
      }
      if (authenticated) await logout().catch(() => {});
      setPrivyStatus("idle");
    };
    if (ready) window.dispatchEvent(new Event(PRIVY_READY_EVENT));
    return () => {
      privyActions.signInWithGoogle = null;
      privyActions.logout = null;
      privyActions.startOver = null;
      privyActions.exportWallet = null;
    };
  }, [ready, initOAuth, logout, exportWallet, wallet, select, authenticated, getAccessToken]);

  // 2. Register and connect — but only once the embedded wallet exists.
  //
  // Privy's wallet object announces itself before the wallet has been
  // created: on the way back from Google it is there with no accounts for
  // a second or two while Privy makes the key. The first version of this
  // registered it at once, the adapter tried to connect, found no account,
  // failed, and nothing retried — the first Google sign-in came back to
  // the door and stopped there. So: wait for an account, register once,
  // select, and if the adapter is sitting on the wallet unconnected, ask
  // it to connect again.
  useEffect(() => {
    if (!ready) return;
    if (!authenticated) {
      if (oauth.status === "loading" || (oauthReturn.current && oauth.status !== "error")) {
        setPrivyStatus("busy", "Signing in with Google", "One moment…");
      } else if (privyStatus.stage === "busy") setPrivyStatus("idle");
      return;
    }
    oauthReturn.current = false;
    const title = "Signed in with Google";
    const embedded = wallets.find((w) => w.name === PRIVY_WALLET_NAME && "privy:" in w.features);
    if (!embedded || embedded.accounts.length === 0) {
      setPrivyStatus("busy", title, "Making your wallet…");
      return;
    }
    if (registered.current?.wallet !== embedded) {
      registered.current?.off();
      registered.current = { wallet: embedded, off: registerWallet(embedded) };
    }
    if (connected && wallet?.adapter.name === PRIVY_WALLET_NAME) {
      setPrivyStatus("idle");
      return;
    }
    // Let go of a previously selected adapter first, and wait for that to
    // finish before selecting the platform wallet. Selecting
    // straight over it made the adapter disconnect it in passing, and its
    // disconnect event — arriving a beat later — cleared the selection the
    // platform wallet had just taken; re-selecting then found an adapter
    // that already believed itself connected and had nothing left to say.
    if (external) {
      setPrivyStatus("busy", title, "Wallet ready — connecting…");
      if (!lettingGo.current) {
        lettingGo.current = true;
        void external.adapter
          .disconnect()
          .catch(() => {})
          .finally(() => {
            lettingGo.current = false;
            select(null);
          });
      }
      return;
    }
    setPrivyStatus("busy", title, "Wallet ready — connecting…");
    // Quiet, for the harness and for a devtools console set to verbose: the
    // one step in the sign-in that has nothing on screen to explain a stall.
    console.debug(
      `[privy] embedded wallet has ${embedded.accounts.length} account(s); adapter=${wallet?.adapter.name ?? "none"} connected=${connected} connecting=${connecting} adapterConnected=${wallet?.adapter.connected ?? false}`,
    );
    // Select, and only select. The provider connects a newly selected
    // wallet itself, from its own effect, after it has attached its
    // listeners. Connecting from here — a child, whose effects run first —
    // fired the adapter's connect event into a room with nobody in it: the
    // adapter believed itself connected, the provider never heard, and the
    // door sat on "connecting" for good. The effect below covers a stall.
    if (wallet?.adapter.name !== PRIVY_WALLET_NAME) select(PRIVY_WALLET_NAME as WalletName);
  }, [
    ready,
    authenticated,
    oauth.status,
    wallets,
    owned,
    connected,
    connecting,
    wallet,
    external,
    select,
    connect,
    user,
  ]);

  // 3. A stall, a beat later. The platform wallet is selected and not
  //    connected, and has been for a moment: either the provider's one
  //    attempt failed (ask again, from outside any commit), or the adapter
  //    is connected and the provider does not know it (let go, and the run
  //    after re-selects and reconnects, this time heard).
  useEffect(() => {
    if (!ready || !authenticated || !wallet || wallet.adapter.name !== PRIVY_WALLET_NAME || connected || connecting) return;
    const adapter = wallet.adapter;
    const t = window.setTimeout(() => {
      if (adapter.connected) {
        console.debug("[privy] the adapter is connected and the provider is not; letting go to reconnect");
        void adapter.disconnect().catch(() => {});
      } else {
        console.debug("[privy] the platform wallet did not connect on selection; asking again");
        connect().catch((e) => setPrivyStatus("error", "", "Could not connect the wallet: " + (e as Error).message));
      }
    }, 1500);
    return () => window.clearTimeout(t);
  }, [ready, authenticated, wallet, connected, connecting, connect]);

  return null;
}

/**
 * Announce a wallet to the page's registry. Returns the way to take it
 * back, for the day the object changes underneath us.
 */
function registerWallet(w: unknown): () => void {
  const offs: (() => void)[] = [];
  const callback = (api: { register: (...wallets: unknown[]) => () => void }) => {
    offs.push(api.register(w));
  };
  try {
    window.dispatchEvent(new CustomEvent("wallet-standard:register-wallet", { detail: callback }));
  } catch (e) {
    console.warn("[privy] could not announce the embedded wallet", e);
  }
  const onReady = (e: Event) =>
    callback((e as CustomEvent<{ register: (...wallets: unknown[]) => () => void }>).detail);
  try {
    window.addEventListener("wallet-standard:app-ready", onReady);
  } catch (e) {
    console.warn("[privy] could not listen for the wallet registry", e);
  }
  return () => {
    window.removeEventListener("wallet-standard:app-ready", onReady);
    for (const off of offs) {
      try {
        off();
      } catch {
        /* already gone */
      }
    }
  };
}
