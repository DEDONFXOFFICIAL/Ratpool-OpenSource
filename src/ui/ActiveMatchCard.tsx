import { useEffect, useState } from "react";
import { useGame } from "@/state/store";
import { Panel, StoneButton } from "@/ui/widgets";
import { matchIsLive, secondsLeft } from "@/state/activeMatch";
import { Icon } from "@/ui/icons";
import { sfx } from "@/audio/sfx";
import { takeGraphicsReload } from "@/arena/graphicsLoss";

/**
 * The match you walked out of, wherever you are.
 *
 * A staked match does not end because one rat left: the record stays open,
 * the clock runs on, the score is frozen where it was, and the placing is
 * decided when the clock actually ends (state/activeMatch.ts). This card is
 * how the player sees that. It used to live only on arena select, which a
 * player passes on the way in — so after quitting, the hub said nothing at
 * all. The owner's ask (2026-09-16): it should be somewhere they check back.
 * Now it is on the hub, the profile and arena select, and it is one thing.
 *
 * Renders nothing when there is nothing to show.
 */
export function ActiveMatchCard({ compact = false }: { compact?: boolean }) {
  const { go, activeMatch, settleAbandoned, joinRoom, setMatchMode, endActiveMatch, economy } = useGame();
  const [settling, setSettling] = useState(false);
  /** The match was refunded, not paid: OK lets the record go. */
  const [calledOff, setCalledOff] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const [, tick] = useState(0);

  useEffect(() => { setCalledOff(false); setNote(null); }, [activeMatch?.matchId]);

  // A live match's clock has to keep moving while this card is on screen.
  useEffect(() => {
    if (!activeMatch) return;
    const id = setInterval(() => tick((n) => n + 1), 1000);
    return () => clearInterval(id);
  }, [activeMatch]);

  // Back from a reload to recover the arena's graphics (graphicsLoss.ts): the
  // match is picked straight back up, as if Rejoin had been pressed.
  useEffect(() => {
    if (!activeMatch || !matchIsLive(activeMatch) || !activeMatch.roomId) return;
    if (takeGraphicsReload(activeMatch.roomId)) void resume();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeMatch?.roomId]);

  if (!activeMatch) return null;
  const live = matchIsLive(activeMatch);

  /**
   * Continue where they left off. If the match is still running they go back
   * into it with their score intact; if it finished while they were away it is
   * settled on the points they were holding — a lead only wins if nobody caught
   * them in the meantime.
   */
  const resume = async () => {
    if (settling) return;
    sfx.unlock();
    sfx.play("select");
    setNote(null);
    // Rejoin and See Result are both this pool's: the arena and the results
    // screen act on the mode, and after a Free Play game it would say "free".
    setMatchMode("pool");
    // Saved while the stakes were being collected and never entered: the
    // chain says whether this one was taken before anything is offered. A
    // match the chain cannot read any more (closed) goes on as before.
    if (activeMatch.enteredAt == null && economy.stakeStatus) {
      setSettling(true);
      const status = await economy.stakeStatus(activeMatch.matchId);
      setSettling(false);
      if (status === "refunded" || status === "dropped" || status === "none") {
        setNote(status === "refunded" ? "This match was called off. Your stake is back." : "You weren't in that match. Nothing was charged.");
        setCalledOff(true);
        return;
      }
    }
    // Ended already (a record saved at the lock runs a little long): its
    // result instead of the room's refusal.
    let roomOver = false;
    // A record never entered only guesses its end (a pool that reopened and
    // locked again ends later than it says): its room is asked whatever the
    // guess, and says itself whether the match is on or over (review,
    // 2026-10-13).
    // A room match is always asked of its room, its end guessed or not: a
    // guess from a slipped clock kept a player out of a match still on
    // (tester session, 2026-10-18).
    if (live || !!activeMatch.roomId) {
      // A room match is rejoined through its room: same seat, same score.
      if (activeMatch.roomId) {
        setSettling(true);
        let rc: Awaited<ReturnType<typeof joinRoom>> | null = null;
        try {
          rc = await joinRoom("pool", activeMatch.tierId, activeMatch.roomId);
        } catch (e) {
          // Over, or past its estimated end and the room gone (it closes
          // for good soon after): its result. While it may still be on, the
          // refusal is shown and Rejoin stays (review, 2026-10-13).
          if (/room is over/i.test((e as Error).message) || !live) roomOver = true;
          else {
            setSettling(false);
            setNote((e as Error).message);
            return;
          }
        }
        // Back while the stakes are still being collected: the room renumbers
        // its seats when that ends, and an arena opened before it played on
        // the wrong seat (review, 2026-10-13). It opens once the count is on.
        if (rc?.phase === "cancelled") roomOver = true;
        if (rc && (rc.phase === "filling" || rc.phase === "locked")) {
          const room = rc;
          setNote("Your match is about to start.");
          const outcome = await new Promise<"on" | "off" | "out" | "wait">((resolve) => {
            let timer = 0;
            const done = (v: "on" | "off" | "out" | "wait") => {
              off();
              window.clearTimeout(timer);
              resolve(v);
            };
            const off = room.on((e) => {
              if (e.type === "closed") done(/not collected/i.test(e.reason) ? "out" : "wait");
              else if (room.phase === "countdown" || room.phase === "live") done("on");
              else if (room.phase === "cancelled") done("off");
            });
            timer = window.setTimeout(() => done("wait"), 60_000);
          });
          setSettling(false);
          if (outcome !== "on") {
            if (outcome === "off") {
              setNote("Room cancelled. Checking refunds. Try again shortly.");
            } else if (outcome === "out") {
              setNote("You weren't in that match. Nothing was charged.");
              setCalledOff(true);
            } else setNote("Your match hasn't started yet. Try again in a moment.");
            return;
          }
          setNote(null);
        }
        setSettling(false);
      }
      if (!roomOver) {
        go("arena");
        return;
      }
    }
    setSettling(true);
    try {
      await settleAbandoned();
    } catch (e) {
      setSettling(false);
      setNote((e as Error).message);
      if ((e as { refunded?: boolean }).refunded) setCalledOff(true);
      return;
    }
    go("results");
  };

  return (
    <Panel
      className={compact ? "fade-in" : "gold-frame fade-in"}
      style={{
        display: "flex",
        alignItems: "center",
        gap: compact ? 10 : 16,
        padding: compact ? "5px 12px" : "12px 18px",
        maxWidth: 760,
        // The compact form lives in the hub's header band, where the gold
        // frame's thick rim was tall enough to lean on Start Game below it.
        ...(compact ? { border: "1px solid var(--gold-deep)" } : {}),
      }}
    >
      <Icon name={live ? "live" : "finished"} size={compact ? 20 : 30} />
      <div style={{ textAlign: "left", flex: 1, minWidth: 0 }}>
        <div className="font-display" style={{ fontSize: compact ? 15 : 20, lineHeight: 1.15 }}>
          {live ? "You're still in a match" : "Your match finished while you were away"}
        </div>
        <div style={{ fontSize: compact ? 11.5 : 12.5, color: "var(--bone-dim)", marginTop: compact ? 0 : 2 }}>
          {/* The label is stripped because a record written before the
              dollar sign was removed still carries one. */}
          {note
            ? note
            : `${activeMatch.tierLabel.replace("$", "")} USDC pool, ${activeMatch.self.score} points, ${
                live ? `${secondsLeft(activeMatch)}s left on the clock` : "your placing is waiting for you"
              }`}
        </div>
      </div>
      <StoneButton
        variant="gold"
        onClick={calledOff ? endActiveMatch : resume}
        disabled={settling}
        style={{ fontSize: compact ? 13 : 17, padding: compact ? "6px 12px" : "11px 22px", flex: "none" }}
      >
        {calledOff ? (
          "OK"
        ) : settling ? (
          live ? "Rejoining…" : "Settling…"
        ) : live ? (
          <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
            <Icon name="play" size={14} /> Rejoin Match
          </span>
        ) : (
          "See Result"
        )}
      </StoneButton>
    </Panel>
  );
}
