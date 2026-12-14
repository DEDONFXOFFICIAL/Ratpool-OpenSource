import { useEffect, useRef, useState } from "react";
import { fetchMatchBoard } from "@/chain/db";
import { matchIsLive } from "@/state/activeMatch";
import { useGame } from "@/state/store";
import { sfx } from "@/audio/sfx";
import { Panel, StoneButton } from "./widgets";

/**
 * "Your match is over", once, the moment its result exists.
 *
 * A player who quits a staked match is still in it until its clock runs out
 * (state/activeMatch.ts). The hub's card says so, but only to a player who
 * looks at the hub; this says it wherever they are, as soon as the room has
 * settled and the board can be read, and opens the result (owner's spec,
 * 2026-09-29: notify a player when a match they left has ended). Never during
 * a match, never twice for the same one.
 */
const SHOWN_KEY = "ratpool.matchDoneShown";

function readShown(): string[] {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(SHOWN_KEY) ?? "[]");
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string").slice(-20) : [];
  } catch {
    return [];
  }
}

export function MatchDoneNotice() {
  const { activeMatch, screen, settleAbandoned, go, setMatchMode } = useGame();
  const [initialShown] = useState(readShown);
  const shown = useRef(initialShown);
  const [noticeId, setNoticeId] = useState<string | null>(null);
  const [settling, setSettling] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  const busy = useRef(false);
  const blocked = screen === "arena" || screen === "results";

  useEffect(() => {
    setNoticeId(null);
    setNote(null);
    if (!activeMatch?.roomId || blocked || shown.current.includes(activeMatch.matchId)) return;
    let cancelled = false;
    let pending = false;
    let ready = false;
    let interval: ReturnType<typeof setInterval> | undefined;
    const poll = async () => {
      if (cancelled || pending || ready || matchIsLive(activeMatch)) return;
      pending = true;
      try {
        const rows = await fetchMatchBoard(activeMatch.matchId);
        if (!cancelled && rows?.length) {
          ready = true;
          clearInterval(interval);
          setNoticeId(activeMatch.matchId);
        }
      } catch {
        // A temporary connection failure should not lose the notice.
      } finally {
        pending = false;
      }
    };
    const start = () => {
      interval = setInterval(() => void poll(), 20_000);
      void poll();
    };
    const timeout = setTimeout(start, matchIsLive(activeMatch) ? Math.max(0, activeMatch.endsAt - Date.now()) : 0);
    return () => {
      cancelled = true;
      clearTimeout(timeout);
      clearInterval(interval);
    };
  }, [activeMatch, blocked]);

  const visible = !!activeMatch && noticeId === activeMatch.matchId && !blocked && !matchIsLive(activeMatch);
  useEffect(() => {
    if (!visible || !noticeId || shown.current.includes(noticeId)) return;
    const ids = [...shown.current, noticeId].slice(-20);
    shown.current = ids;
    try {
      localStorage.setItem(SHOWN_KEY, JSON.stringify(ids));
    } catch {
      // Keep session memory even when storage is unavailable.
    }
  }, [visible, noticeId]);

  if (!visible) return null;
  const seeResult = async () => {
    if (busy.current) return;
    busy.current = true;
    setSettling(true);
    setNote(null);
    sfx.play("select");
    // The pool's result: after a Free Play game the mode would still say "free".
    setMatchMode("pool");
    try {
      await settleAbandoned();
      go("results");
    } catch (error) {
      setNote(error instanceof Error ? error.message : String(error));
    } finally {
      busy.current = false;
      setSettling(false);
    }
  };

  return (
    <Panel className="gold-frame fade-in" style={{
      position: "absolute", top: 16, left: "50%", transform: "translateX(-50%)", zIndex: 80,
      maxWidth: "92%", width: 460, display: "flex", alignItems: "center", gap: 12, padding: "12px 18px",
    }}>
      <div className="font-display" role="status" title={note ?? undefined} style={{
        flex: 1, minWidth: 0, fontSize: "var(--text-label)", color: "var(--bone-dim)",
        whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
      }}>{note ?? "Your match is over."}</div>
      <StoneButton variant="gold" disabled={settling} onClick={seeResult}
        style={{ flex: "none", fontSize: "var(--text-caption)", padding: "8px 12px" }}>
        See result
      </StoneButton>
      <StoneButton aria-label="Close" onClick={() => setNoticeId(null)}
        style={{ flex: "none", padding: "4px 8px", color: "var(--gold-bright)" }}>
        ×
      </StoneButton>
    </Panel>
  );
}
