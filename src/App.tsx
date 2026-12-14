import { Suspense, lazy } from "react";
import { WEAPONS } from "./arena/shared";
import { freezeTables } from "./state/integrity";
import { GameProvider, useGame } from "./state/store";
import { SolanaProviders } from "./wallet/SolanaProviders";
import { ErrorBoundary } from "./ui/ErrorBoundary";
import { StoneButton, UIState } from "./ui/widgets";
import { Backdrop } from "./ui/Backdrop";
import { useFreePlayScores } from "./state/freePlay";

// The table the whole fight is scored against, made read-only at startup.
//
// It is an array of plain objects, so anything that gets a reference to it can
// set a damage figure and rebalance a live match. Freezing does not make the
// client trustworthy — see state/integrity.ts for the honest version of that —
// but it turns a silent rewrite into a thrown error, and it costs one pass.
freezeTables(WEAPONS);
import { Stage } from "./ui/Stage";
import { Landing } from "./screens/Landing";
import { ModeSelect } from "./screens/ModeSelect";
import { Hub } from "./screens/Hub";
import { WalletConnect } from "./screens/WalletConnect";
import { AgeGate } from "./screens/AgeGate";
import { CharacterCreator } from "./screens/CharacterCreator";
import { LobbySelect } from "./screens/LobbySelect";
import { Results } from "./screens/Results";
import { Profile } from "./screens/Profile";
import { Store } from "./screens/Store";
import { SettingsScreen } from "./screens/SettingsScreen";
import { Leaderboard } from "./screens/Leaderboard";
import { Guide } from "./screens/Guide";
import { FreeQueue } from "./screens/FreeQueue";
import { GetTheApp } from "./screens/GetTheApp";
import { UpdateBanner } from "./ui/UpdateBanner";
import { MatchDoneNotice } from "./ui/MatchDoneNotice";
import { handheldBrowser } from "./native/device";
import { CHAIN_ENABLED } from "./chain/config";
import { GamepadNavigation } from "./input/GamepadNavigation";

// The live game on a phone or tablet is the app (native/device.ts). Past the
// title screen a handheld browser is shown the download instead; the demo
// build (CHAIN_ENABLED false) and desktop browsers are unaffected.
const SEND_TO_APP = CHAIN_ENABLED && handheldBrowser();

// Phaser is ~1.5MB; keeping it out of the initial bundle lets the landing
// paint immediately. The landing screen warms this chunk while it loads.
const Arena = lazy(() => import("./screens/Arena").then((m) => ({ default: m.Arena })));

function Router() {
  const { screen, walletConnected, accountSynced, accountSyncError, retryAccountSync, disconnectWallet, go } = useGame();
  if (SEND_TO_APP && screen !== "landing") return <GetTheApp />;
  // A fresh installation must restore the account before any screen can read
  // or edit default settings, history or the combat loadout.
  if (walletConnected && !accountSynced && screen !== "landing") return (
    <Backdrop badge={false} className="field-surface">
      <div className="screen" style={{ justifyContent: "center", alignItems: "center", gap: 16 }}>
        <UIState kind={accountSyncError ? "error" : "loading"}>
          {accountSyncError ?? "Restoring your settings and account…"}
        </UIState>
        {accountSyncError && <StoneButton onClick={retryAccountSync}>Retry now</StoneButton>}
        <StoneButton onClick={async () => { await disconnectWallet(); go("landing"); }}>Sign out</StoneButton>
      </div>
    </Backdrop>
  );
  switch (screen) {
    case "landing":
      return <Landing />;
    case "wallet":
      return <WalletConnect />;
    case "terms":
      return <AgeGate />;
    case "modeselect":
      return <ModeSelect />;
    case "hub":
      return <Hub />;
    case "character":
      return <CharacterCreator />;
    case "lobby":
      return <LobbySelect />;
    case "arena":
      return <Arena />;
    case "results":
      return <Results />;
    case "profile":
      return <Profile />;
    case "store":
      return <Store />;
    case "settings":
      return <SettingsScreen />;
    case "guide":
      return <Guide />;
    case "freequeue":
      return <FreeQueue />;
    case "leaderboard":
      return <Leaderboard />;
    default:
      return <Landing />;
  }
}

function FreePlayCreditSync() {
  const { publicKey } = useGame();
  useFreePlayScores(publicKey);
  return null;
}

export function App() {
  return (
    // The chain context has to sit above the game, not inside it: the store
    // reads the connected wallet straight off the adapter, so the adapter has
    // to exist before the store renders. The boundary sits above all of it so
    // a lazy chunk that fails to load on a phone shows a reload, not a void.
    <ErrorBoundary>
      <SolanaProviders>
        <GameProvider>
          <FreePlayCreditSync />
          <Stage>
            <Suspense fallback={<div className="screen"><UIState kind="loading">Loading arena…</UIState></div>}>
              <Router />
            </Suspense>
            <UpdateBanner />
            <MatchDoneNotice />
            <GamepadNavigation />
          </Stage>
        </GameProvider>
      </SolanaProviders>
    </ErrorBoundary>
  );
}
