import { useEffect, useMemo, useRef, useState } from "react";
import { CHAIN_ENABLED } from "@/chain/config";
import { useGame } from "@/state/store";
import { Backdrop } from "@/ui/Backdrop";
import { Panel, ScreenHeader, StoneButton, UIState } from "@/ui/widgets";
import { Icon } from "@/ui/icons";
import { InviteSheet } from "@/ui/InviteSheet";
import { music } from "@/audio/music";
import { useFreePlayScores } from "@/state/freePlay";
import { FREE_PLAY_SKULLS_BY_RANK, POOL_SKULL_MULTIPLIERS } from "@/state/skulls";
import {
  BOARD_SIZE,
  SKULLS_BY_RANK,
  SKULLS_CONSOLATION,
  buildBoard,
  type Board,
  type BoardRow,
} from "@/state/leaderboard";
import { DB_ENABLED, fetchBoard, fetchFreePlayBoard, fetchReferralBoard, REFERRAL_BOARD_SIZE, type ReferralRow } from "@/chain/db";

/**
 * The ladder.
 *
 * Ranks 1 to {@link BOARD_SIZE}, ordered on lifetime skulls. A viewer who has
 * not climbed into the hundred is not simply missing from their own leaderboard:
 * their row is pinned under it, showing where they actually stand. Being 214th
 * is information; being absent is just confusing, and the whole reason skulls
 * exist is to give the players outside the podium something to read.
 */
export function Leaderboard() {
  const { go, character, skulls, publicKey } = useGame();
  const selfName = character?.displayName || "You";
  const freeScores = useFreePlayScores(publicKey);
  const [tab, setTab] = useState<"matches" | "free" | "referrals">("matches");
  const [inviteOpen, setInviteOpen] = useState(false);
  const [refs, setRefs] = useState<Awaited<ReturnType<typeof fetchReferralBoard>> | "loading">("loading");
  useEffect(() => {
    if (tab !== "referrals") return;
    if (!DB_ENABLED || !publicKey) { setRefs(null); return; }
    let on = true;
    setRefs("loading");
    const refresh = () => void fetchReferralBoard(publicKey, selfName).then((b) => on && setRefs(b));
    refresh();
    const timer = window.setInterval(refresh, 20_000);
    return () => {
      on = false;
      window.clearInterval(timer);
    };
  }, [tab, publicKey, selfName]);

  useEffect(() => {
    music.play("menu");
  }, []);

  // The demo ranks the player against a generated field. The chain build
  // ranks everyone who has settled a match, from the database — and while
  // that loads, or if it cannot be reached, it says so rather than drawing
  // the generated field as if those rats were real.
  // Generated rats are the demo's alone. The live game never draws one, not
  // even for a moment while the database answers.
  const generated = useMemo(() => {
    if (CHAIN_ENABLED) return null;
    if (tab !== "free") return buildBoard(selfName, skulls);
    const self = { rank: 1, name: selfName, skulls: freeScores.total, isSelf: true };
    return { top: freeScores.total > 0 ? [self] : [], self, total: freeScores.total > 0 ? 1 : 0, selfOffBoard: false };
  }, [selfName, skulls, freeScores.total, tab]);
  const [live, setLive] = useState<Board | null | "loading">(DB_ENABLED ? "loading" : null);
  const boardKey = `${publicKey}:${tab}`;
  const [liveKey, setLiveKey] = useState(boardKey);
  useEffect(() => {
    if (tab === "referrals") return;
    if (!DB_ENABLED || !publicKey) { setLive(null); return; }
    let on = true;
    setLiveKey(boardKey);
    setLive("loading");
    const refresh = () => void (tab === "free" ? fetchFreePlayBoard : fetchBoard)(publicKey, selfName).then((b) => on && setLive(b));
    refresh();
    const timer = window.setInterval(refresh, 20_000);
    return () => {
      on = false;
      window.clearInterval(timer);
    };
  }, [publicKey, selfName, tab, freeScores.total, boardKey]);
  const loaded = liveKey === boardKey && live !== null && live !== "loading" ? live : null;
  const board: Board | null = CHAIN_ENABLED ? loaded : generated;
  const shownSkulls = tab === "referrals" ? refs && refs !== "loading" ? refs.self?.points ?? 0 : 0
    : tab === "free" ? board?.self.skulls ?? 0 : loaded?.self.skulls ?? skulls;

  // Open on the player rather than at rank 1. Somebody sitting at 63rd should
  // see 63rd; the top of the board is one scroll away and never a surprise.
  const scrollRef = useRef<HTMLDivElement>(null);
  const selfRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = scrollRef.current;
    const row = selfRef.current;
    // A player outside the hundred has no row in the list to scroll to — theirs
    // is pinned under it, always visible. Measuring that pinned row against the
    // scroll box would scroll to an arbitrary place, which is exactly what it
    // did: a rat in 261st opened the board somewhere around 14th.
    if (!box || !row || !board || board.selfOffBoard) return;
    box.scrollTop = Math.max(0, row.offsetTop - box.clientHeight / 2 + row.clientHeight / 2);
  }, [board]);

  return (
    <Backdrop dim={0.55} badge={false} className="field-surface">
      <div className="screen fade-in">
        <ScreenHeader
          title="Leaderboard"
          onBack={() => go("hub")}
          right={
            <Panel style={{ padding: "6px 14px", display: "flex", alignItems: "center", gap: 9 }}>
              <Icon name="skull" size={18} />
              <span className="font-display" style={{ fontSize: "var(--text-title)", color: "var(--gold-bright)" }}>
                {shownSkulls.toLocaleString()}
              </span>
              <span style={{ fontSize: "var(--text-caption)", letterSpacing: 1.6, color: "var(--bone-dim)" }}>{tab === "referrals" ? "REFERRAL POINTS" : tab === "free" ? "FREE PLAY SKULLS" : "MATCH SKULLS"}</span>
            </Panel>
          }
        />

        <div style={{ flex: 1, display: "flex", gap: 14, minHeight: 0 }}>
          {/* the board */}
          <Panel style={{ flex: 1, minWidth: 0, padding: 0, display: "flex", flexDirection: "column" }}>
              <div className="creator-segments board-tabs" role="tablist" aria-label="Boards" style={{ padding: "8px 14px 0", flexShrink: 0 }}>
                {([ ["matches", "Matches"], ["free", "Free Play"], ["referrals", "Referrals"] ] as const).map(([id, label]) => (
                  <button key={id} id={`board-tab-${id}`} className="btn" role="tab" aria-selected={tab === id}
                    aria-controls="board-content" aria-pressed={tab === id} onClick={() => setTab(id)}>{label}</button>
                ))}
              </div>
            <div id="board-content" role="tabpanel" aria-labelledby={`board-tab-${tab}`} style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
            {tab === "referrals" ? (
              <ReferralBoard board={refs} />
            ) : (
            <>
            <Head />
            <div ref={scrollRef} style={{ flex: 1, overflowY: "auto", minHeight: 0 }}>
              {CHAIN_ENABLED && DB_ENABLED && (liveKey !== boardKey || live === "loading") ? (
                <UIState kind="loading">Loading the board…</UIState>
              ) : !board ? (
                <UIState kind="error">The board could not be reached.</UIState>
              ) : board.top.length === 0 ? (
                <UIState>{tab === "free" ? "No completed Free Play matches yet." : "No matches settled yet."}</UIState>
              ) : (
                board.top.map((r) => (
                  <Row key={r.rank} row={r} innerRef={r.isSelf ? selfRef : undefined} />
                ))
              )}
            </div>

            {/* Pinned below the hundred, exactly as the rule says: if you are not
                on the board, the board still tells you where you are. */}
            {board?.selfOffBoard && (
              <div style={{ borderTop: "2px solid var(--stone-edge)" }}>
                <div
                  style={{
                    padding: "3px 14px",
                    fontSize: "var(--text-caption)",
                    letterSpacing: 1.8,
                    color: "var(--bone-dim)",
                    background: "rgba(0,0,0,0.28)",
                  }}
                >
                  YOUR POSITION, {board.self.rank.toLocaleString()} OF {board.total.toLocaleString()}
                </div>
                <Row row={board.self} innerRef={selfRef} />
              </div>
            )}
            </>
            )}
            </div>
          </Panel>

          {/* how the currency works, stated once and plainly */}
          <Panel style={{ width: 310, overflowY: "auto", flexShrink: 0, padding: "16px 18px", display: "flex", flexDirection: "column", gap: 12 }}>
            {tab === "referrals" ? (
              <>
                <div className="font-display" style={{ fontSize: "var(--text-title)", lineHeight: 1.1 }}>
                  Top {REFERRAL_BOARD_SIZE} Referrers
                </div>
                <div style={{ fontSize: "var(--text-caption)", color: "var(--bone-dim)" }}>An invited player’s top-seven finish earns you 20 points in a pool of 25+ or 5 in Free Play. Smaller pools give no referral points.</div>
                <StoneButton variant="gold" aria-haspopup="dialog" onClick={() => setInviteOpen(true)} style={{ fontSize: "var(--text-body)", padding: "9px 14px" }}>
                  Invite friends
                </StoneButton>
              </>
            ) : (
              <>
                <div className="font-display" style={{ fontSize: "var(--text-title)", lineHeight: 1.1 }}>
                  Skull Rewards
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                  {(tab === "free" ? FREE_PLAY_SKULLS_BY_RANK : SKULLS_BY_RANK).map((amount, i) => (
                    <Award key={i} place={["1st", "2nd", "3rd", "4th", "5th", "6th", "7th"][i]} amount={amount} tint={MEDAL[i] ?? "var(--bone-dim)"} />
                  ))}
                  <Award place="Ranks 8–40" amount={SKULLS_CONSOLATION} tint="#8d8577" />
                </div>
                {tab === "free" ? (
                  <div style={{ fontSize: "var(--text-caption)", color: "var(--bone-dim)", lineHeight: 1.5 }}>
                    Finish a full Free Play match to earn skulls for your placement. Only player accounts appear here. Bots affect placement but earn no leaderboard points. Free Play skulls stay separate from match skulls.
                  </div>
                ) : (
                  <div style={{ fontSize: "var(--text-caption)", color: "var(--bone-dim)", lineHeight: 1.5 }}>
                    Base awards at 25+ players. Prize places get
                    {POOL_SKULL_MULTIPLIERS.map((p) => <div key={p.entry}>{p.entry} USDC: {p.multiplier}× skulls</div>)}
                    Smaller pools scale awards by opponents faced out of 24, rounded down. Other places scale from 10.
                  </div>
                )}
              </>
            )}
          </Panel>
        </div>
      </div>
      {inviteOpen && <InviteSheet onClose={() => setInviteOpen(false)} />}
    </Backdrop>
  );
}

function Head({ label = "SKULLS" }: { label?: string }) {
  return (
    <div
      style={{
        display: "grid",
        gridTemplateColumns: "minmax(5ch, 7ch) minmax(0, 1fr) minmax(10ch, 14ch)",
        columnGap: "var(--space-2)",
        alignItems: "center",
        padding: "8px 14px",
        fontSize: "var(--text-caption)",
        letterSpacing: 1.8,
        color: "var(--bone-dim)",
        borderBottom: "1px solid var(--stone-edge)",
      }}
    >
      <span>RANK</span>
      <span>RAT</span>
      <span style={{ textAlign: "right" }}>{label}</span>
    </div>
  );
}

// The podium wears metal; everything below it is bone. Colouring only the top
// three is deliberate — a gradient down all hundred rows would say that 47th is
// meaningfully warmer than 52nd, which it is not.
const MEDAL = ["var(--gold-bright)", "var(--silver)", "var(--bronze)"];

function Row({ row, innerRef, money = false }: { row: BoardRow; innerRef?: React.Ref<HTMLDivElement>; money?: boolean }) {
  const medal = MEDAL[row.rank - 1];
  return (
    <div
      ref={innerRef}
      style={{
        display: "grid",
        gridTemplateColumns: "minmax(5ch, 7ch) minmax(0, 1fr) minmax(10ch, 14ch)",
        columnGap: "var(--space-2)",
        alignItems: "center",
        padding: "7px 14px",
        borderBottom: "1px solid rgba(255,255,255,0.05)",
        background: row.isSelf ? "rgba(216,173,78,0.14)" : "transparent",
        boxShadow: row.isSelf ? "inset 3px 0 0 var(--gold-bright)" : "none",
      }}
    >
      <span
        className="font-display"
        style={{ fontSize: "var(--text-label)", color: medal ?? (row.isSelf ? "var(--gold-bright)" : "var(--bone-dim)") }}
      >
        {row.rank}
      </span>
      <span
        style={{
          display: "flex",
          alignItems: "center",
          gap: 8,
          minWidth: 0,
          fontSize: "var(--text-body)",
          color: row.isSelf ? "var(--bone)" : "var(--bone-dim)",
          fontWeight: row.isSelf ? 700 : 400,
        }}
      >
        <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {row.name}
        </span>
        {row.isSelf && (
          <span style={{ fontSize: "var(--text-caption)", flexShrink: 0, whiteSpace: "nowrap", letterSpacing: 1.4, color: "var(--gold-bright)" }}>YOU</span>
        )}
      </span>
      <span
        className="font-display"
        style={{
          whiteSpace: "nowrap", textAlign: "right",
          fontSize: "var(--text-body)",
          color: medal ?? (row.isSelf ? "var(--gold-bright)" : "var(--bone)"),
        }}
      >
        {money ? row.skulls.toFixed(2) : row.skulls.toLocaleString()}
      </span>
    </div>
  );
}

function Award({ place, amount, tint }: { place: string; amount: number; tint: string }) {
  return (
    <div
      style={{
        display: "flex",
        alignItems: "center",
        gap: 9,
        padding: "6px 10px",
        borderRadius: 6,
        background: "rgba(0,0,0,0.26)",
        border: "1px solid rgba(255,255,255,0.06)",
      }}
    >
      <Icon name="skull" size={15} />
      <span style={{ flex: 1, fontSize: "var(--text-caption)", color: tint }}>{place}</span>
      <span className="font-display" style={{ fontSize: "var(--text-label)", color: "var(--gold-bright)" }}>
        +{amount}
      </span>
    </div>
  );
}

/** The referral board: the top referrers by what their invites earned, and the viewer's own place under it. */
function ReferralBoard({ board }: { board: Awaited<ReturnType<typeof fetchReferralBoard>> | "loading" }) {
  // Drawn with the skulls board's row; its number column holds the USDC earned.
  const toRow = (r: ReferralRow): BoardRow => ({ rank: r.rank, name: r.name, isSelf: r.isSelf, skulls: r.points });
  return (
    <>
      <Head label="REFERRAL POINTS" />
      <div style={{ flex: 1, overflowY: "auto", minHeight: 0 }}>
        {board === "loading" ? (
          <UIState kind="loading">Loading the board…</UIState>
        ) : !board ? (
          <UIState kind="error">The board could not be reached.</UIState>
        ) : board.top.length === 0 ? (
          <UIState>No referral points yet.</UIState>
        ) : (
          board.top.map((r) => <Row key={r.rank} row={toRow(r)} />)
        )}
      </div>
      {board && board !== "loading" && board.selfOffBoard && board.self ? (
        <div style={{ borderTop: "2px solid var(--stone-edge)" }}>
          <Row row={toRow(board.self)} />
        </div>
      ) : null}
    </>
  );
}
