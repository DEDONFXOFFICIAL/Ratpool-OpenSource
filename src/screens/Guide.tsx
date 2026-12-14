import { useEffect, useRef } from "react";
import { useGame } from "@/state/store";
import { Backdrop } from "@/ui/Backdrop";
import { TutorialOffer } from "@/ui/TutorialOffer";

/**
 * A new player's first stop once their rat is made, before the menu: the
 * controls walkthrough, offered once (owner, 2026-10-20; TutorialOffer).
 */
export function Guide() {
  const { go, markTutorialOffered, setMatchMode, leaveRoom, tutorialOffered } = useGame();
  // Answered on another device, as the account read in late: on to the menu.
  // Not an answer given here, which goes where it was asked to.
  const answered = useRef(false);
  useEffect(() => {
    if (tutorialOffered && !answered.current) go("hub");
  }, [tutorialOffered, go]);
  return (
    <Backdrop dim={0.5}>
      <div className="screen fade-in">
        <TutorialOffer
          onPlay={() => {
            answered.current = true;
            markTutorialOffered();
            setMatchMode("tutorial");
            leaveRoom();
            go("arena");
          }}
          onSkip={() => {
            answered.current = true;
            markTutorialOffered();
            go("hub");
          }}
        />
      </div>
    </Backdrop>
  );
}
