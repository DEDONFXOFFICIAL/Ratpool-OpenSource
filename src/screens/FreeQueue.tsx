import { useEffect, useRef, useState } from "react";
import { useGame } from "@/state/store";
import { Backdrop } from "@/ui/Backdrop";
import { Panel, StoneButton, ScreenHeader, UIState } from "@/ui/widgets";
import { Icon } from "@/ui/icons";
import { sfx } from "@/audio/sfx";
import { music } from "@/audio/music";
import { MAX_FIGHTERS } from "@/arena/shared";
import { fillFreeYard, joinFreeYard, nextFreeYard, type FreeYard } from "@/state/freeYards";

/** How long the room is shown filling before it drops. Short on purpose. */
const HOLD_SECONDS = 4;

/**
 * Joining the next free yard.
 *
 * PLAY AGAIN after a free match used to remount the arena, which was correct
 * and told the player nothing: the same map appeared with a fresh set of rats
 * in it and no sign that anything had been joined. The owner asked for the
 * truth of it to be visible — you are being put into the next yard that has
 * room, you can see it filling, and you can walk away before it starts.
 *
 * Free Play is played on the device against bots (owner, 2026-10-08: a match
 * that earns nothing should cost no server time), so there is no room to join
 * and no minute to wait: the yard fills here and the player drops in.
 *
 * Two rules shape this screen, and they are both about not wasting anybody's
 * time. It is *four seconds*, with a button to skip even those, because free
 * play is the thing a player does when they want to be fighting rather than
 * choosing — a lobby with a real countdown belongs to matches with money in
 * them. And every line on it says the word FREE, because the one thing that
 * must never happen is a player believing they have staked something here.
 */
export function FreeQueue() {
  const { go, setMatchMode } = useGame();
  const [yard] = useState<FreeYard>(() => nextFreeYard());
  const [players, setPlayers] = useState(() => joinFreeYard(yard.id));
  const [left, setLeft] = useState(HOLD_SECONDS);
  // Guards the drop against firing twice — the timer and the button can both
  // reach it, and two go("arena") calls in a frame is a scene built twice.
  const dropped = useRef(false);

  useEffect(() => {
    music.play("menu");
  }, []);

  useEffect(() => {
    const drop = () => {
      if (dropped.current) return;
      dropped.current = true;
      setMatchMode("free");
      go("arena");
    };

    const t = window.setInterval(() => {
      setPlayers(fillFreeYard(yard.id));
      setLeft((n) => {
        if (n <= 1) {
          window.clearInterval(t);
          drop();
          return 0;
        }
        return n - 1;
      });
    }, 1000);
    return () => window.clearInterval(t);
  }, [yard, go, setMatchMode]);

  const dropNow = () => {
    if (dropped.current) return;
    dropped.current = true;
    sfx.play("select");
    setMatchMode("free");
    go("arena");
  };

  const leave = () => {
    dropped.current = true; // the interval must not drag us into a match we left
    sfx.play("click");
    go("hub");
  };

  return (
    <Backdrop dim={0.55} badge={false} className="field-surface">
      <div className="screen fade-in">
        <ScreenHeader
          title="Free Play"
          onBack={leave}
          backLabel="‹ Leave"
        />

        <div
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "center",
            gap: 14,
            minHeight: 0,
          }}
        >
          <Panel style={{ width: 680, maxWidth: "100%", minWidth: 0, padding: "20px 26px", textAlign: "center" }}>
            <>
            <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 10 }}>
              <Icon name="gamepad" size={26} />
              <span className="font-display" style={{ fontSize: "var(--text-heading)", minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", lineHeight: 1 }}>
                {yard.label}
              </span>
            </div>

            <FillBar value={players} max={MAX_FIGHTERS} />

            <div
              className="font-display"
              style={{ fontSize: "var(--text-label)", color: "var(--gold-bright)", letterSpacing: 1, whiteSpace: "nowrap" }}
            >
              {players} / {MAX_FIGHTERS} RATS
            </div>
            </>

            <UIState kind="loading">{left > 0 ? `Dropping in ${left}…` : "Dropping in…"}</UIState>
          </Panel>

          <div style={{ display: "flex", gap: 14 }}>
            <StoneButton
              variant="primary"
              splat
              onClick={dropNow}
              style={{ fontSize: "var(--text-label)", padding: "6px 26px", letterSpacing: 1, whiteSpace: "nowrap" }}
            >
              DROP IN NOW
            </StoneButton>
            <StoneButton onClick={leave} style={{ fontSize: "var(--text-label)", padding: "6px 26px", letterSpacing: 1, whiteSpace: "nowrap" }}>
              LEAVE
            </StoneButton>
          </div>
        </div>
      </div>
    </Backdrop>
  );
}

function FillBar({ value, max }: { value: number; max: number }) {
  return (
    <div
      style={{
        height: 12,
        margin: "16px auto 8px",
        width: "82%",
        background: "var(--surface-inset)",
        borderRadius: 8,
        overflow: "hidden",
        border: "1px solid var(--stone-edge)",
      }}
    >
      <div
        style={{
          height: "100%",
          width: `${Math.min(100, (value / Math.max(1, max)) * 100)}%`,
          background: "linear-gradient(90deg, var(--blood-bright), var(--gold))",
          transition: "width 0.3s ease",
        }}
      />
    </div>
  );
}
