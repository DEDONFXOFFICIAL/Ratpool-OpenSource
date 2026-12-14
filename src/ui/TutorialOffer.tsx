import { Panel, StoneButton } from "./widgets";
import { Icon, type IconName } from "./icons";
import { sfx } from "@/audio/sfx";

/**
 * The controls walkthrough, offered once (owner, 2026-10-20): to a new player
 * right after their rat is made, before the menu; to everyone already playing,
 * once, over the menu (and once more for each new walkthrough: store.tsx
 * TUTORIAL_VERSION). Play or skip, it is not offered again, and nothing else
 * opens it. A practice yard on this phone against rats that do not shoot
 * back: no room, no stake, nothing signed.
 *
 * Big and across the screen with the rest dark (owner: "the pop-up is almost
 * likely to be missed ... making it the main thing while fading out the
 * remaining background ... bigger, wider"). `overlay` draws it over the menu,
 * below the update card, which must stay on top.
 */
const TAUGHT: { icon: IconName; label: string }[] = [
  { icon: "gamepad", label: "Move" },
  { icon: "kills", label: "Shoot" },
  { icon: "melee", label: "Strike" },
  { icon: "grenade", label: "Gas" },
  { icon: "score", label: "Zone" },
];

export function TutorialOffer({ onPlay, onSkip, overlay = false }: { onPlay: () => void; onSkip: () => void; overlay?: boolean }) {
  return (
    <div
      className="fade-in"
      data-controller-modal={overlay ? "true" : undefined}
      style={{
        position: overlay ? "absolute" : "relative",
        inset: overlay ? 0 : undefined,
        width: "100%",
        height: "100%",
        zIndex: overlay ? 80 : undefined,
        background: "rgba(4,3,2,0.86)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        padding: "0 3%",
        boxSizing: "border-box",
      }}
    >
      <Panel className="gold-frame" style={{ width: "100%", maxWidth: 940, padding: 0, overflow: "hidden" }}>
        <Panel header style={{ padding: "18px 0" }}>
          <div className="font-display" style={{ textAlign: "center", fontSize: 40, letterSpacing: 2 }}>
            How to Play
          </div>
        </Panel>
        <div style={{ padding: "22px 34px 26px", display: "flex", flexDirection: "column", gap: 18, alignItems: "stretch" }}>
          <div style={{ textAlign: "center", color: "var(--bone)", fontSize: 22 }}>
            Learn every control, step by step, in a practice yard. Nothing staked.
          </div>
          <div style={{ display: "flex", justifyContent: "center", gap: 26, flexWrap: "wrap", color: "var(--bone-dim)" }}>
            {TAUGHT.map((t) => (
              <div key={t.label} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 6, fontSize: 15, letterSpacing: 1 }}>
                <Icon name={t.icon} size={34} />
                {t.label}
              </div>
            ))}
          </div>
          <StoneButton
            variant="gold"
            onClick={() => {
              sfx.play("select");
              onPlay();
            }}
            style={{ fontSize: 26, padding: "18px 20px" }}
          >
            Play
          </StoneButton>
          <StoneButton
            onClick={() => {
              sfx.play("click");
              onSkip();
            }}
            style={{ fontSize: "var(--text-caption)", padding: "8px 16px", alignSelf: "center", minWidth: 200 }}
          >
            Skip
          </StoneButton>
        </div>
      </Panel>
    </div>
  );
}
