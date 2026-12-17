import { useEffect, type ReactNode } from "react";
import { assetUrl } from "@/assetUrl";
import { useGame } from "@/state/store";
import { music } from "@/audio/music";
import { Backdrop } from "@/ui/Backdrop";
import { StoneButton, Coin, ScreenHeader, ScrollArea } from "@/ui/widgets";
import { poolSkulls } from "@/state/skulls";
import { RatPortrait } from "@/ui/RatPortrait";
import { defaultTraits } from "@/state/traits";
import { Icon } from "@/ui/icons";
import type { RankedPlayer } from "@/state/types";
import { paidPlaces } from "@/state/payout";
import { ESCROW_LIVE } from "@/chain/config";
import { fetchMatchBoard, fetchMatchState } from "@/chain/db";
import { useFreePlayScores } from "@/state/freePlay";
import { freePlaySkullsForRank } from "@/state/skulls";

// Accent colors for paid positions.
const RANK_ACCENT = ["var(--gold-bright)", "var(--silver)", "var(--bronze)", "#a99a70", "#9a946f", "#8d946f", "#7f946f"];

/**
 * 1st, 2nd, 3rd, 4th … 11th, 12th, 13th … 21st, 22nd, 23rd.
 *
 * A lookup of the first three and "th" for everything else was fine until a
 * fifty-rat match started producing ranks above three, and then the board told
 * players they had finished 22th. The teens are the exception to the exception:
 * 11, 12 and 13 take "th" despite ending in 1, 2 and 3.
 */
const ordinal = (n: number) => {
  const suffix =
    n % 100 >= 11 && n % 100 <= 13 ? "th" : ["th", "st", "nd", "rd"][n % 10] ?? "th";
  return `${n}${suffix}`;
};

/** Match standings, the player's rank and settlement details for paid matches. */
export function Results() {
  const {
    lastResult, go, skulls, matchMode, setMatchMode,
    setLastResult, publicKey, refreshBalance, settleRecordedMatch, forgetMatch,
  } = useGame();
  // Retry queued Free Play credits while the player views the standings.
  const freeScores = useFreePlayScores(publicKey);
  // Free play and the walkthrough have no settlement to wait for.
  const staked = (lastResult?.tier.entry ?? 0) > 0;

  // Back out of the arena and the menu bed comes back up.
  useEffect(() => {
    music.play("menu");
  }, []);

  useEffect(() => {
    if (!staked || !lastResult?.matchId || (!lastResult.unsettled && lastResult.draw !== "pending")) return;
    const matchId = lastResult.matchId;
    let cancelled = false;
    let timer: number;
    const started = Date.now();
    // Poll early while the room is still settling. Avoid overlapping reads
    // and ease off on outages without treating elapsed time as confirmation.
    const recheck = () => {
      if (cancelled) return;
      const elapsed = Date.now() - started;
      timer = window.setTimeout(poll, elapsed < 5000 ? 1000 : elapsed < 30000 ? 3000 : 10000);
    };

    // The room can pay after we leave. Rows only exist once it has paid.
    const poll = async () => {
      try {
        if (lastResult.draw === "pending") {
          const state = await fetchMatchState(matchId);
          if (cancelled) return;
          if (state === "refunded") {
            forgetMatch(matchId);
            setLastResult({ ...lastResult, draw: "refunded" });
            await refreshBalance().catch(() => undefined);
            return;
          }
          recheck();
          return;
        }
        const rows = await fetchMatchBoard(matchId, false);
        if (cancelled) return;
        if (!rows?.length) {
          const state = await fetchMatchState(matchId);
          if (cancelled) return;
          if (state === "refunded") {
            settleRecordedMatch(matchId, lastResult.tier.entry, { refunded: true });
            setLastResult({ ...lastResult, refunded: true, unsettled: false, skullsAwarded: 0, fee: 0 });
            await refreshBalance().catch(() => undefined);
            return;
          }
        } else {
          // Every row of the board, not only ours: the other places' payouts,
          // the pool (one entry per ranked staker, as settleAbandoned counts
          // it) and so the "Top N paid" line; and the history row written as
          // a loss while the payout had not landed.
          const paid = new Map(rows.map((row) => [row.wallet, row.payout]));
          const own = publicKey ? paid.get(publicKey) : undefined;
          const pool = lastResult.pool || +(lastResult.tier.entry * rows.length).toFixed(6);
          const fee = lastResult.fee || +Math.max(0, pool - rows.reduce((t, r) => t + r.payout, 0)).toFixed(6);
          setLastResult({
            ...lastResult,
            skullsAwarded: rows.find((row) => row.wallet === publicKey)?.skulls ?? lastResult.skullsAwarded,
            unsettled: false,
            pool,
            fee,
            self: own !== undefined ? { ...lastResult.self, payout: own } : lastResult.self,
            players: lastResult.players.map((player) => {
              const p = player.isSelf ? own : player.wallet ? paid.get(player.wallet) : undefined;
              return p !== undefined ? { ...player, payout: p } : player;
            }),
          });
          if (own !== undefined) settleRecordedMatch(matchId, own);
          cancelled = true;
          await refreshBalance().catch(() => undefined);
          return;
        }
      } catch {
        // A failed read leaves the payout pending until the next check.
      }
      recheck();
    };

    timer = window.setTimeout(poll, 500);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [staked, lastResult, publicKey, setLastResult, refreshBalance, settleRecordedMatch, forgetMatch]);

  if (!lastResult) {
    return (
      <Backdrop>
        <Centered>
          <StoneButton onClick={() => go("hub")}>Main Menu</StoneButton>
        </Centered>
      </Backdrop>
    );
  }

  // Every rat, scrolling, the player's own row pinned beneath (owner,
  // 2026-10-14: "the list of all the players, not just the top five").
  const returned = lastResult.refunded || lastResult.draw === "refunded";
  const board = lastResult.players;
  const self = lastResult.self;
  const free = lastResult.freePlay;
  const freeAward = free ? freePlaySkullsForRank(self.rank, free.rewardVersion) : 0;
  const freeCredited = free && freeScores.credited[free.sessionId] !== undefined;
  const freeRejected = free && freeScores.rejected?.[free.sessionId];
  // On chain, a bot cannot stake. Until the game server fills rooms with
  // humans, the human is the only staker, the pool is one entry, and the
  // payout is the escrow doing its job rather than the placing earning it.
  // Saying so is the difference between a devnet test and a lie.
  const stakers = lastResult.players.filter((p) => p.wallet || p.isSelf).length;
  const soloStake = ESCROW_LIVE && staked && !returned && !lastResult.draw && stakers === 1;
  // How many places this pool paid: it grows with the number of rats who
  // staked, and the gross pool is exactly one entry per staker.
  const places = staked && !returned && !lastResult.draw
    ? lastResult.unsettled ? paidPlaces(Math.round(lastResult.pool / lastResult.tier.entry)) : board.filter((p) => p.payout > 0).length
    : 0;
  const paidLine = `Top ${places} paid`;

  /**
   * Again — into the same kind of match that just finished.
   *
   * A player who has been in a free yard and presses PLAY AGAIN wants another
   * free yard, and sending them to the stakes lobby to buy one is the single
   * most expensive misread this screen could make. Free play goes to the queue,
   * which shows them joining the next yard and lets them back out of it; a paid
   * match goes to the lobby, because the next one has to be chosen and paid for
   * rather than assumed.
   */
  const playAgain = () => {
    if (matchMode === "pool") {
      go("lobby");
      return;
    }
    setMatchMode("free");
    go("freequeue");
  };

  return (
    <Backdrop dim={0.6} badge={false}>
      <div className="screen fade-in">
        {/* The results board is a screen like any other, and used to be the one
            that said so least: a bare display word for a title, a 78px crest
            floating in the corner at its own coordinates, and a gutter shared
            with nothing. A player reaches this screen at the most charged
            moment in the loop; it should look like the same product. */}
        <ScreenHeader title={lastResult.draw ? "Scoreless Draw" : returned ? "Match Refunded" : free ? "Free Play Complete" : "Match Complete"} />

        <div
          className="results-content"
          style={{
            flex: 1,
            display: "flex",
            flexDirection: "column",
            alignItems: "center",
            justifyContent: "flex-start",
            gap: 8,
            minHeight: 0,
          }}
        >
        <ScrollArea className="results-board" style={{ width: 1080, maxWidth: "100%", flex: 1, minHeight: 0, display: "flex", flexDirection: "column", gap: 5 }}>
          {board.map((p) => (
            <RankRow key={p.rank} p={p} places={places} draw={!!lastResult.draw} />
          ))}

        </ScrollArea>

        {/* Keep the player's result outside the scrolling ranks. */}
        <div style={{ width: 1080, maxWidth: "100%" }}>
          <RankRow p={self} pinned places={places} draw={!!lastResult.draw} />
        </div>

        {staked && <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap", justifyContent: "center", maxWidth: "100%",
            marginTop: 3,
            fontSize: "var(--text-caption)",
            letterSpacing: 1,
          }}
        >
          <span
            className="font-display"
            style={{ display: "inline-flex", alignItems: "center", gap: 7, color: lastResult.unsettled || lastResult.draw === "pending" ? "var(--gold-bright)" : "var(--win)", fontSize: "var(--text-body)" }}
          >
            {returned ? "ENTRY REFUNDED" : lastResult.draw === "pending" ? "REFUND IN PROGRESS" : lastResult.flagged ? "NO REWARDS" : lastResult.unsettled ? "PAYOUT PENDING" : "REWARDS SENT"}
            {lastResult.draw !== "pending" && !lastResult.flagged && !lastResult.unsettled && <Icon name="check" size={15} accent="var(--win)" />}
          </span>
          <span style={{ color: "var(--bone-dim)", fontSize: "var(--text-caption)" }}>
            {returned || lastResult.draw ? `${lastResult.tier.entry} USDC per player · No fee or skulls` : `Pool ${lastResult.pool.toFixed(2)} USDC, ${paidLine}`}
          </span>
        </div>}

        {soloStake ? (
          <div style={{ fontSize: "var(--text-caption)", color: "var(--bone-dim)", lineHeight: 1.45, maxWidth: 560 }}>
            Test pool: your entry only.
          </div>
        ) : null}

        {free && <div role="status" style={{ fontSize: "var(--text-body)", color: "var(--gold-bright)", textAlign: "center" }}>
          {!free.eligible ? `Match not credited. ${lastResult.flagged ?? "Finish the full Free Play match to earn skulls."}`
            : freeRejected ? `Match not credited. ${freeRejected}`
            : freeCredited ? `+${freeScores.credited[free.sessionId]} Free Play skulls · ${freeScores.total.toLocaleString()} total`
            : `+${freeAward} Free Play skulls pending · syncing automatically`}
        </div>}

        {/* Show paid-match points or the reason they were withheld. */}
        {!staked || lastResult.draw || returned ? null : lastResult.unsettled ? (
          <div role="status">Skulls pending confirmation</div>
        ) : lastResult.flagged ? (
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 9,
              alignSelf: "center",
              maxWidth: "100%", minWidth: 0, overflowWrap: "anywhere",
              padding: "5px 14px",
              borderRadius: 8,
              border: "1px solid rgba(216,34,28,0.45)",
              background: "rgba(216,34,28,0.1)",
              textAlign: "left",
            }}
          >
            <Icon name="skull" size={16} />
            <span style={{ fontSize: "var(--text-caption)", color: "var(--bone-dim)" }}>
              <span className="font-display" style={{ fontSize: "var(--text-body)", color: "var(--status-danger)" }}>
                {/* Says what actually happened. It used to withhold the skulls
                    and pay the money anyway, which told a cheat that the only
                    consequence of being caught was a number on a board. */}
                Match not credited.
              </span>{" "}
              {lastResult.flagged}
            </span>
          </div>
        ) : (
          <div
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 9,
              alignSelf: "center",
              padding: "5px 14px",
              borderRadius: 8,
              border: "1px solid rgba(216,173,78,0.35)",
              background: "rgba(216,173,78,0.09)",
            }}
          >
            <Icon name="skull" size={16} />
            <span className="font-display" style={{ fontSize: "var(--text-label)", color: "var(--gold-bright)" }}>
              +{lastResult.skullsAwarded ?? poolSkulls(self.rank, lastResult.tier.entry, board.length)}
            </span>
            <span style={{ fontSize: "var(--text-caption)", color: "var(--bone-dim)" }}>
              skulls, {skulls.toLocaleString()} lifetime
            </span>
          </div>
        )}

        {/* Three ways on, and each one goes where its label says it does.
            LOBBY used to go to the hub, which is the one place a
            button with that name should not take you. */}
        <div className="field-surface" style={{ display: "flex", flexWrap: "wrap", justifyContent: "center", gap: 12, marginTop: 2 }}>
          <StoneButton
            variant="primary"
            splat
            onClick={playAgain}
            style={{ fontSize: "var(--text-label)", padding: "3px 20px", letterSpacing: 1, whiteSpace: "nowrap" }}
          >
            PLAY AGAIN
          </StoneButton>
          <StoneButton
            onClick={() => {
              setMatchMode("pool");
              go("lobby");
            }}
            style={{ fontSize: "var(--text-label)", padding: "3px 20px", letterSpacing: 1, whiteSpace: "nowrap" }}
          >
            LOBBY
          </StoneButton>
          <StoneButton
            onClick={() => go("hub")}
            style={{ fontSize: "var(--text-label)", padding: "3px 20px", letterSpacing: 1, whiteSpace: "nowrap" }}
          >
            MAIN MENU
          </StoneButton>
        </div>
        </div>
      </div>
    </Backdrop>
  );
}

/**
 * One leaderboard line. `pinned` is the player's own summary row at the foot of
 * the board — it reads "Rank: 2nd" instead of a rank tile, because by then the
 * number matters more than the position in the list.
 */
function RankRow({ p, pinned = false, places, draw }: { draw: boolean; p: RankedPlayer; pinned?: boolean; places: number }) {
  // A free match has no pool, so it has no podium in the paying sense. Showing
  // "+0.00 USDC" beside first place on an unstaked board is worse than showing
  // nothing: it reads as a payout that failed rather than a match that never
  // had one, and the whole point of free play is that money is not involved.
  const paid = p.rank <= places;
  const accent = paid ? RANK_ACCENT[p.rank - 1] : "#5d564c";
  const highlight = pinned || p.isSelf;
  // Gold, silver, bronze — and plain stone below, because the podium is the
  // whole message of this board. Every rank from third down used to wear the
  // bronze plate, so fourth and fifth looked paid while reading "no payout".
  const place = pinned || draw
    ? ""
    : p.rank === 1
      ? "panel--place1"
      : p.rank === 2
        ? "panel--place2"
        : p.rank === 3
          ? "panel--place3"
          : "";

  return (
    <div
      className={`panel ${place} ${highlight ? "gold-frame" : ""}`}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 12,
        padding: "4px 14px 4px 6px",
        // Unpaid places are visibly out of the money, not just blank.
        opacity: paid || highlight ? 1 : 0.72,
        // Set the plate face, not `background` — the shorthand would wipe the
        // cut-corner layers along with the fill.
        ...(pinned
          ? { ["--face" as string]: "linear-gradient(180deg, rgba(38,32,24,0.96), rgba(22,19,15,0.96))" }
          : null),
      }}
    >
      {pinned ? (
        <div
          className="font-display"
          style={{ minWidth: 122, flexShrink: 0, whiteSpace: "nowrap", fontSize: "var(--text-label)", color: "var(--bone)", paddingLeft: 10 }}
        >
          {draw ? "Draw" : "Rank " + ordinal(p.rank)}
        </div>
      ) : (
        <>
          {/* The rank numeral on its own small plate, cut corners and all. It
              was a rounded square with a hairline border, which is the one
              shape nothing else on any screen has. */}
          <div
            className="panel font-display"
            style={{
              width: 38,
              height: 38,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: "var(--text-label)",
              color: "var(--on-gold)",
              flex: "none",
              // The same cast plate at a smaller scale: --bw scales the whole
              // nine-slice frame rather than cropping it, so a 42px tile wears
              // the identical metal as a 580px dialog.
              ["--bw" as string]: "8px",
              ["--plate" as string]: `url("${assetUrl(
                `assets/ui/plate-${
                  draw ? "stone" : p.rank === 1 ? "place1" : p.rank === 2 ? "place2" : p.rank === 3 ? "place3" : "stone"
                }.png`,
              )}")`,
              ["--face" as string]: `linear-gradient(180deg, ${accent}, ${accent}88)`,
            }}
          >
            {draw ? "–" : p.rank}
          </div>
          <div style={{ width: 40, height: 40, flex: "none", overflow: "hidden", display: "flex", alignItems: "flex-end", justifyContent: "center" }}>
            <RatPortrait traits={p.traits ?? defaultTraits()} width={40} animated={false} crop="bust" />
          </div>
        </>
      )}

      <div className="font-display" style={{ flex: 1, display: "flex", alignItems: "center", gap: 6, fontSize: "var(--text-label)", minWidth: 0 }}>
        <span style={{ display: "block", minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
          {p.name}
        </span>
        {p.isSelf && !pinned && (
          <span style={{ flexShrink: 0, whiteSpace: "nowrap", color: "var(--gold-bright)", fontSize: "var(--text-caption)" }}> (you)</span>
        )}
      </div>

      <div className="font-display" style={{ minWidth: "8ch", flexShrink: 0, whiteSpace: "nowrap", fontSize: "var(--text-body)", color: "var(--bone-dim)" }}>
        Kills: {p.kills}
      </div>
      <div className="font-display" style={{ minWidth: "11ch", flexShrink: 0, whiteSpace: "nowrap", fontSize: "var(--text-body)" }}>
        Score: {p.score}
      </div>

      <div
        style={{
          minWidth: "15ch", fontSize: "var(--text-label)", flexShrink: 0, whiteSpace: "nowrap",
          display: "flex",
          alignItems: "center",
          justifyContent: "flex-end",
          gap: 8,
        }}
      >
        {paid ? (
          <>
            <span className="font-display" style={{ fontSize: "var(--text-label)", color: "var(--win)" }}>
              +{p.payout.toFixed(2)} USDC
            </span>
            <Coin size={20} />
          </>
        ) : (
          <span style={{ fontSize: "var(--text-caption)", color: "var(--bone-dim)", letterSpacing: 0.5 }}>
            {places > 0 ? "no payout" : "—"}
          </span>
        )}
      </div>
    </div>
  );
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
      {children}
    </div>
  );
}
