import { useEffect, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import { useGame } from "@/state/store";
import { Backdrop } from "@/ui/Backdrop";
import { Panel, StoneButton, UIState } from "@/ui/widgets";
import { CHAIN_ENABLED, CLUSTER } from "@/chain/config";
import { IN_APP } from "@/native/appShell";
import {
  PRIVY_ENABLED,
  PRIVY_READY_EVENT,
  PRIVY_STATUS_EVENT,
  privyActions,
  privyStatus,
  setPrivyStatus,
} from "@/wallet/privy";

/**
 * How long the door may say it is busy before it says what to try. A
 * desktop browser sat on it for good after the account was picked, Start
 * over and all, and a private window signed the same account straight in
 * (owner, 2026-10-21): something kept in that browser, or an extension,
 * was in the way. A browser has a private window; the app does not.
 */
const STUCK_HINT_MS = 30000;
const STUCK_HINT = IN_APP ? "Taking too long? Start over." : "Taking too long? Start over, or try a private window.";

/**
 * The door. Sign in, or sign up — one button does both.
 *
 * With Privy configured, that button is Google, and it is the only way in.
 * Google signs the player in and Privy makes them a wallet of their own (a
 * split-key embedded wallet — see wallet/privy.ts); the game only ever sees
 * that platform wallet. No key, seed or wallet install stands between a new
 * player and their first pool.
 *
 * While anything is happening — Google redirecting, a wallet being made — the
 * door shows one title, one line of where it is, and one way out. No options:
 * a player who sees the options again signs in again, and again.
 *
 * PrivyShell selects the embedded wallet and autoConnect takes it from
 * there. The screen advances by watching `walletConnected`.
 */
export function WalletConnect() {
  const { go, termsAccepted, walletConnected, connectWallet } = useGame();
  const { select, wallet } = useWallet();
  const [entering, setEntering] = useState(false);
  const [googleBusy, setGoogleBusy] = useState(false);
  // Where the sign-in is, from the bridge.
  const [status, setStatus] = useState({ ...privyStatus });
  useEffect(() => {
    if (!PRIVY_ENABLED) return;
    const on = () => setStatus({ ...privyStatus });
    window.addEventListener(PRIVY_STATUS_EVENT, on);
    return () => window.removeEventListener(PRIVY_STATUS_EVENT, on);
  }, []);

  // Back from Google before Privy's chunk has even arrived: the address bar
  // says so, and the door must not show its options in the meantime. Once
  // the bridge mounts, its status takes over.
  const [oauthReturn] = useState(() => {
    try {
      return PRIVY_ENABLED && new URLSearchParams(window.location.search).has("privy_oauth_code");
    } catch {
      return false;
    }
  });
  // Privy loads in the background; the Google button waits for it.
  const [googleReady, setGoogleReady] = useState(privyActions.signInWithGoogle !== null);
  useEffect(() => {
    if (!PRIVY_ENABLED || googleReady) return;
    const on = () => setGoogleReady(true);
    window.addEventListener(PRIVY_READY_EVENT, on);
    return () => window.removeEventListener(PRIVY_READY_EVENT, on);
  }, [googleReady]);

  const signInWithGoogle = async () => {
    if (googleBusy || !privyActions.signInWithGoogle) return;
    setGoogleBusy(true);
    try {
      // Resolves once the redirect to Google is under way. If it rejects it
      // rejected before leaving — a silent bounce back to these buttons is
      // exactly the failure the owner hit on a phone, so say so out loud.
      await privyActions.signInWithGoogle();
    } catch (e) {
      // Surface the real reason — on a devnet tester build "what went wrong"
      // is more use than a generic apology. A rejection here (initOAuth
      // redirects the instant it can) usually means the origin is not in the
      // Privy dashboard's allow-list, or the browser blocked the request.
      const why = (e as Error)?.message ?? String(e);
      console.warn("[google]", e);
      setPrivyStatus("error", "", "Google sign-in couldn't start: " + why);
    } finally {
      setGoogleBusy(false);
    }
  };

  // A connected wallet is one signature away from a stake, so the age and
  // responsibility gate goes here — between attaching the money and seeing the
  // first pool, once per install. Past it, a freshly connected wallet lands on
  // the arena choice; the character gate lives in the hub.
  useEffect(() => {
    if (walletConnected) go(termsAccepted ? "modeselect" : "terms");
  }, [walletConnected, termsAccepted, go]);

  // The demo has no wallet to pick. One button, and it says what it is.
  const enterDemo = async () => {
    if (entering) return;
    setEntering(true);
    try {
      await connectWallet();
    } finally {
      setEntering(false);
    }
  };

  const startOver = () => {
    if (privyActions.startOver) void privyActions.startOver();
    else {
      if (wallet) void wallet.adapter.disconnect().catch(() => {});
      select(null);
    }
  };

  const inProgress: {
    title: string;
    sub: string;
    escape: string;
    onEscape: () => void;
  } | null =
    CHAIN_ENABLED && PRIVY_ENABLED && (status.stage === "busy" || (oauthReturn && !googleReady && status.stage === "idle"))
      ? {
          title: status.title || "Signing in with Google",
          sub: status.text || "One moment…",
          escape: "Start over",
          onEscape: startOver,
        }
      : null;

  // Counted from when the door turned busy, and again each time it does.
  const busy = inProgress !== null;
  const [stuck, setStuck] = useState(false);
  useEffect(() => {
    setStuck(false);
    if (!busy) return;
    const t = window.setTimeout(() => setStuck(true), STUCK_HINT_MS);
    return () => window.clearTimeout(t);
  }, [busy]);

  const header = inProgress
    ? "One Moment"
    : !CHAIN_ENABLED
      ? "Connect Wallet"
      : PRIVY_ENABLED
        ? "Sign In"
        : "Connect Wallet";

  return (
    <Backdrop dim={0.6}>
      <div
        className="fade-in"
        style={{
          position: "absolute",
          inset: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Panel style={{ width: 560, maxWidth: "94%", padding: 0, overflow: "hidden" }}>
          <Panel header className="blood-splat" style={{ padding: "16px 0" }}>
            <div className="font-display" style={{ textAlign: "center", fontSize: "var(--text-heading)", letterSpacing: 2 }}>
              {header}
            </div>
          </Panel>

          <div style={{ padding: "22px 26px", display: "flex", flexDirection: "column", gap: 12 }}>
            {inProgress ? <InProgress {...inProgress} hint={stuck ? STUCK_HINT : undefined} /> : null}

            {!CHAIN_ENABLED ? (
              <>
                <Panel style={{ padding: "10px 14px", display: "flex", gap: 12, alignItems: "center" }}>
                  <span
                    className="font-display"
                    style={{
                      fontSize: "var(--text-caption)",
                      letterSpacing: 1.5,
                      padding: "3px 8px",
                      background: "var(--gold-bright)",
                      color: "var(--on-gold)",
                      flex: "none",
                    }}
                  >
                    DEMO
                  </span>
                  <span style={{ fontSize: "var(--text-caption)", color: "var(--bone-dim)", lineHeight: 1.45 }}>
                    Play-money USDC, no wallet needed.
                  </span>
                </Panel>
                <StoneButton
                  variant="primary"
                  onClick={enterDemo}
                  disabled={entering}
                  style={{ fontSize: "var(--text-label)", padding: "14px 20px" }}
                >
                  {entering ? "Entering…" : "Enter the demo"}
                </StoneButton>
              </>
            ) : null}

            {CHAIN_ENABLED && PRIVY_ENABLED && !inProgress ? (
              <>
                <StoneButton
                  variant="primary"
                  onClick={signInWithGoogle}
                  disabled={googleBusy || !googleReady}
                  style={{ fontSize: "var(--text-label)", padding: "14px 20px", display: "flex", alignItems: "center", gap: 14 }}
                >
                  <GoogleMark />
                  <span style={{ flex: 1, textAlign: "left" }}>
                    {googleBusy ? "Opening Google…" : googleReady ? "Continue with Google" : "Loading…"}
                  </span>
                </StoneButton>
                {status.stage === "error" && status.text ? (
                  <div style={{ fontSize: "var(--text-caption)", color: "var(--gold-bright)", textAlign: "center", lineHeight: 1.45 }}>
                    {status.text}
                  </div>
                ) : null}
              </>
            ) : null}

            {CHAIN_ENABLED && !PRIVY_ENABLED ? <ClusterNote /> : null}

            {CHAIN_ENABLED ? (
              <div style={{ fontSize: "var(--text-caption)", color: "var(--bone-dim)", textAlign: "center", marginTop: 2 }}>
                RatPool never holds your keys.
              </div>
            ) : null}
          </div>
        </Panel>
      </div>
    </Backdrop>
  );
}

/**
 * The door while something is happening behind it. One title, one line of
 * where it is, one way out. No options — see `inProgress` above.
 */
function InProgress({
  title,
  sub,
  escape,
  onEscape,
  hint,
}: {
  title: string;
  sub: string;
  escape: string;
  onEscape: () => void;
  hint?: string;
}) {
  return (
    <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 10, padding: "6px 0 2px" }}>
      <div className="font-display" style={{ fontSize: "var(--text-title)", letterSpacing: 1, textAlign: "center" }}>
        {title}
      </div>
      <UIState kind="loading">{sub}</UIState>
      {hint ? (
        <div style={{ fontSize: "var(--text-caption)", color: "var(--gold-bright)", textAlign: "center", lineHeight: 1.45 }}>{hint}</div>
      ) : null}
      <div style={{ display: "flex", gap: 10, marginTop: 6 }}>
        <StoneButton onClick={onEscape} style={{ fontSize: "var(--text-caption)", padding: "8px 14px" }}>
          {escape}
        </StoneButton>
      </div>
    </div>
  );
}

/** Distinguish test-chain USDC from real funds on local chain builds. */
function ClusterNote() {
  if (CLUSTER === "mainnet-beta") return null;
  return (
    <Panel style={{ padding: "9px 13px", marginBottom: 4, display: "flex", alignItems: "center", gap: 10 }}>
      <span
        className="font-display"
        style={{
          fontSize: "var(--text-caption)",
          letterSpacing: 1.5,
          color: "#0c0f0a",
          background: "linear-gradient(180deg,#e3c266,#b9903a)",
          padding: "2px 8px",
          flex: "none",
        }}
      >
        {CLUSTER.toUpperCase()}
      </span>
      <span style={{ fontSize: "var(--text-caption)", color: "var(--bone-dim)" }}>
        {`Test USDC. Set your wallet to ${CLUSTER === "devnet" ? "Devnet" : CLUSTER} first.`}
      </span>
    </Panel>
  );
}

function GoogleMark() {
  return (
    <svg width={24} height={24} viewBox="0 0 48 48" aria-hidden="true" style={{ flex: "none" }}>
      <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.5l6.8-6.8C35.8 2.4 30.3 0 24 0 14.6 0 6.5 5.4 2.6 13.3l7.9 6.1C12.4 13.7 17.7 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.5 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.7c-.6 3-2.3 5.5-4.8 7.2l7.7 6c4.5-4.2 6.9-10.3 6.9-17.7z" />
      <path fill="#FBBC05" d="M10.5 28.6A14.5 14.5 0 0 1 9.7 24c0-1.6.3-3.1.8-4.6l-7.9-6.1A24 24 0 0 0 0 24c0 3.9.9 7.5 2.6 10.7l7.9-6.1z" />
      <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.7-6c-2.1 1.4-4.9 2.3-8.2 2.3-6.3 0-11.6-4.2-13.5-10l-7.9 6.1C6.5 42.6 14.6 48 24 48z" />
    </svg>
  );
}
