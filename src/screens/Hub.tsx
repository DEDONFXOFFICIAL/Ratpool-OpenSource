import { useEffect, useRef, type ReactNode } from "react";
import { useGame } from "@/state/store";
import { TutorialOffer } from "@/ui/TutorialOffer";
import { figureLoadout } from "@/economy/catalog";
import { LobbyScene } from "@/lobby/LobbyScene";
import { useLobbyText } from "@/lobby/useLobbyText";
import { StoneButton, ScreenHeader, Balance } from "@/ui/widgets";
import { ActiveMatchCard } from "@/ui/ActiveMatchCard";
import { Icon } from "@/ui/icons";
import { FieldIcon } from "@/ui/FieldIcon";
import { sfx } from "@/audio/sfx";
import { weaponArtSrc } from "@/art/weaponArt";
import { RatPortrait } from "@/ui/RatPortrait";
import { ratIsCurrent } from "@/state/traits";
import { music } from "@/audio/music";
import type { Screen } from "@/state/types";

/**
 * The hub — where a connected player lands after choosing an arena, and the
 * screen everything else hangs off.
 *
 * Two rules shape it:
 *   * It wears the shared header bar, like every other screen. The hub is where
 *     the house style has to be stated, not the one screen exempt from it.
 *   * A player without a locked-in character sees one thing: a big button to
 *     create it (owner, 2026-09-28). The menu appears once the rat is locked
 *     in, because a rat is what the profile, the store and the lobby are all
 *     *about* — there is nothing to show without one.
 */
export function Hub() {
  const {
    go, character, characterSettled, disconnectWallet, publicKey, balance, balanceKnown, loadout, skulls, setMatchMode, leaveRoom,
    tutorialOffered, markTutorialOffered, accountSynced,
  } = useGame();
  const root = useRef<HTMLDivElement>(null);

  // A rat from before the drawn wardrobe counts as none: see DRAWN_RAT_SINCE.
  const ready = ratIsCurrent(character);
  // The plates slide in once for whichever set is shown: the menu, or Create Your Rat.
  useLobbyText(root, characterSettled ? (ready ? "menu" : "create") : "wait");

  /**
   * Into the unstaked game, straight to a live yard. The controls walkthrough
   * is offered once, on its own (TutorialOffer), never from here.
   */
  const freePlay = () => {
    sfx.play("select");
    setMatchMode("free");
    // Free Play is played on the device against bots: no room, no server,
    // and none left open (a pool join still connecting is dropped too).
    leaveRoom();
    go("arena");
  };

  useEffect(() => {
    music.play("menu");
  }, []);

  // Everyone already playing is offered the walkthrough once, over the menu,
  // once their account has been read (a skip on another phone counts here).
  const offerTutorial = ready && characterSettled && accountSynced && !tutorialOffered;
  const playTutorial = () => {
    markTutorialOffered();
    setMatchMode("tutorial");
    leaveRoom();
    go("arena");
  };

  const guarded = (target: Screen) => () => {
    sfx.play("select");
    // Anything that goes through the lobby is a paid match, and says so before
    // it leaves — otherwise a player coming back from a free yard would press
    // Start Game and get another one, having paid for it.
    if (target === "lobby") setMatchMode("pool");
    go(target);
  };

  const logout = async () => {
    sfx.play("click");
    music.stop();
    await disconnectWallet();
    go("landing");
  };

  return (
    <div className="lobby field-surface" ref={root}>
      <LobbyScene traits={ready ? character.traits : undefined} figure={figureLoadout(loadout)} />
      <div className="screen lobby-overlay">
        {/* The same bar the other screens wear. The hub used to hand-place a
            wordmark plate at top:14 left:18 and a crest cluster at top:16
            right:18 — two pixels apart, three different control heights, and
            the one screen whose chrome did not come from the shared header. */}
        <ScreenHeader
          title="RatPool"

          right={
            <>
              <Balance amount={balanceKnown ? balance : null} />
              <StoneButton
                onClick={logout}
                title={publicKey ? `Disconnect ${publicKey.slice(0, 4)}…${publicKey.slice(-4)}` : "Disconnect"}
                style={{ fontSize: "var(--text-caption)" }}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                  <Icon name="power" size={13} /> Disconnect
                </span>
              </StoneButton>
            </>
          }
        />

        {/* Keep the active match in flow so it cannot overlap the header. */}
        <div
          style={{
            alignSelf: "center",
            width: 760,
            maxWidth: "100%",
            flexShrink: 0,
          }}
        >
          <ActiveMatchCard compact />
        </div>

        <div className="lobby-body">
          <div className="lobby-rat-label">
            {/* Stamped on a brass tag under the rat, like a locker plate. */}
            {ready && <span className="lobby-name">{character.displayName}</span>}
          </div>
          <div className="lobby-actions">
            {!characterSettled ? null : !ready ? (
              <button
                type="button"
                className="btn board-plate board-plate--start board-create"
                data-gamepad-default
                onClick={() => { sfx.play("select"); go("character"); }}
                onPointerEnter={() => sfx.play("click")}
              >
                <Rivets />
                <span className="board-label">Create Your Rat</span>
              </button>
            ) : (
              <nav className="board" aria-label="Main menu">
                <div className="board-start">
                  <button
                    type="button"
                    className="btn board-plate board-plate--start"
                    onClick={guarded("lobby")}
                    onPointerEnter={() => sfx.play("click")}
                  >
                    <Rivets />
                    <img className="board-art board-art--rifle" src={weaponArtSrc(3)} alt="" draggable={false} />
                    <span className="board-copy">
                      <span className="board-label">Start Game</span>
                    </span>
                    <span className="board-go" aria-hidden="true"><Icon name="play" size={20} /></span>
                  </button>
                </div>
                {/* Free Play beside Start Game — the moment someone is weighing
                    a dollar on a game they have not played is the moment to
                    offer the version that costs nothing. First run goes to the
                    walkthrough; after that, straight to a live yard. */}
                <button
                  type="button"
                  className="btn board-plate board-plate--free"
                  data-gamepad-default
                  onClick={freePlay}
                  onPointerEnter={() => sfx.play("click")}
                >
                  <span className="board-hazard" aria-hidden="true" />
                  <Rivets />
                  <img className="board-art board-art--pistol" src={weaponArtSrc(0)} alt="" draggable={false} />
                  <span className="board-copy">
                    <span className="board-label">Free Play</span>
                  </span>
                </button>
                <div className="board-row">
                  {/* The marks are the game's own: your rat's face, the ladder's
                      skull, a gun off the rack. */}
                  <SmallPlate
                    mark={<RatPortrait traits={character.traits} width={96} crop="bust" animated={false} />}
                    label="Profile"
                    onClick={guarded("profile")}
                  />
                  <SmallPlate
                    mark={<FieldIcon name="leaderboard" size={50} />}
                    label="Leaderboard"
                    note={`${skulls.toLocaleString()} skulls`}
                    onClick={guarded("leaderboard")}
                  />
                  <SmallPlate
                    mark={<img className="board-thumb" src={weaponArtSrc(1)} alt="" draggable={false} />}
                    label="Store"
                    onClick={guarded("store")}
                  />
                  <SmallPlate mark={<FieldIcon name="settings" size={50} />} label="Settings" onClick={guarded("settings")} />
                </div>
              </nav>
            )}
          </div>
        </div>
      </div>
      {offerTutorial && <TutorialOffer overlay onPlay={playTutorial} onSkip={markTutorialOffered} />}
    </div>
  );
}

/** Four bolts in the corners of a plate. */
function Rivets() {
  return <i className="rivets" aria-hidden="true" />;
}

function SmallPlate({
  mark,
  label,
  note,
  onClick,
}: {
  mark: ReactNode;
  label: string;
  /** One short line under the word: the skulls on the leaderboard plate. */
  note?: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="btn board-plate board-plate--small"
      onClick={onClick}
      onPointerEnter={() => sfx.play("click")}
    >
      <Rivets />
      <span className="board-mark" aria-hidden="true">{mark}</span>
      <span className="board-label">{label}</span>
      {note && <span className="board-note">{note}</span>}
    </button>
  );
}
