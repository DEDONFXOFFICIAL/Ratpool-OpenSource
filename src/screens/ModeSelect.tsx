import { useState } from "react";
import { useGame } from "@/state/store";
import { Backdrop } from "@/ui/Backdrop";
import { ActiveMatchCard } from "@/ui/ActiveMatchCard";
import { Icon } from "@/ui/icons";
import { sfx } from "@/audio/sfx";
import { useReducedMotion } from "@/ui/useReducedMotion";

/**
 * Arena select — the screen straight after the landing. Two routes into the
 * game: the 2D sewer arena, which is live, and the 3D deep tunnels, which is
 * locked until that build exists.
 */
export function ModeSelect() {
  const { go } = useGame();
  const [soon, setSoon] = useState(false);

  const enter2d = () => {
    sfx.unlock();
    sfx.play("select");
    go("hub");
  };

  const poke3d = () => {
    sfx.unlock();
    sfx.play("click");
    setSoon(true);
    window.setTimeout(() => setSoon(false), 1700);
  };

  return (
    <Backdrop dim={0.42}>
      <div
        className="fade-in"
        style={{
          position: "absolute",
          inset: 0,
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 20, padding: 24, overflowY: "auto",
        }}
      >
        <div style={{ textAlign: "center" }}>
          <div
            className="font-display"
            style={{
              fontSize: "var(--text-hero)",
              color: "var(--bone)",
              textShadow: "0 0 26px rgba(240,205,110,0.28), 0 4px 12px rgba(0,0,0,0.9)",
            }}
          >
            CHOOSE YOUR ARENA
          </div>
        </div>

        <ActiveMatchCard />

        <div style={{ display: "flex", gap: 36 }}>
          <ModeCard
            tag="2D"
            title="Sewer Arena"
            cta="Start Game"
            available
            onClick={enter2d}
          />
          <ModeCard
            tag="3D"
            title="Deep Tunnels"
            cta={soon ? "Not ready yet" : "Coming soon"}
            available={false}
            onClick={poke3d}
          />
        </div>
      </div>
    </Backdrop>
  );
}

function ModeCard({
  tag,
  title,
  cta,
  available,
  onClick,
}: {
  tag: string;
  title: string;
  cta: string;
  available: boolean;
  onClick: () => void;
}) {
  const [hover, setHover] = useState(false);
  const reducedMotion = useReducedMotion();
  const lift = hover && available && !reducedMotion;
  return (
    <button
      className={`panel blood-splat ${available ? "gold-frame" : ""}`}
      data-gamepad-default={available ? "true" : undefined}
      onClick={onClick}
      onPointerEnter={() => {
        setHover(true);
        if (available) sfx.play("click");
      }}
      onPointerLeave={() => setHover(false)}
      style={{
        width: 360, minWidth: 0,
        minHeight: 330,
        padding: "var(--space-4)",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        gap: 10,
        cursor: available ? "pointer" : "not-allowed",
        opacity: available ? 1 : 0.66,
        filter: available ? "none" : "grayscale(0.65)",
        transform: lift ? "translateY(-6px) scale(1.03)" : "none",
        transition: "transform 0.14s ease, box-shadow 0.14s ease",
        boxShadow: lift
          ? "0 0 0 1px rgba(0,0,0,0.6), 0 0 34px rgba(216,173,78,0.5), 0 16px 32px rgba(0,0,0,0.6)"
          : undefined,
      }}
    >
      <div
        className="font-display"
        style={{
          fontSize: 108,
          lineHeight: 1,
          color: available ? "var(--gold-bright)" : "var(--bone-dim)",
          textShadow: available
            ? "0 0 26px rgba(240,205,110,0.35), 0 4px 14px rgba(0,0,0,0.7)"
            : "0 4px 14px rgba(0,0,0,0.7)",
        }}
      >
        {tag}
      </div>
      <div className="font-display" style={{ fontSize: "var(--text-title)", color: "var(--bone)" }}>
        {title}
      </div>
      {/* A plate, not a pill. This was a 20px-radius capsule, which is the one
          shape the rest of the game does not have — every other surface has its
          corners cut. pointerEvents none because the whole card is the button. */}
      <div
        className={`btn ${available ? "btn--primary" : ""}`}
        style={{
          marginTop: 8,
          fontSize: "var(--text-body)",
          padding: "8px 22px",
          pointerEvents: "none", whiteSpace: "nowrap",
          color: available ? "#fff" : "var(--bone-dim)",
          letterSpacing: "0.06em",
        }}
      >
        <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
          <Icon name={available ? "play" : "lock"} size={13} />
          {cta}
        </span>
      </div>
    </button>
  );
}
