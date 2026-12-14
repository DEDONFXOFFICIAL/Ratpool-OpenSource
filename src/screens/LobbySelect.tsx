import { assetUrl } from "@/assetUrl";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useGame } from "@/state/store";
import { Backdrop } from "@/ui/Backdrop";
import { Panel, StoneButton, Coin, Badge, ScreenHeader, Balance, ScrollArea, UIState } from "@/ui/widgets";
import { RatPortrait } from "@/ui/RatPortrait";
import { MAX_PLAYERS, MIN_PLAYERS, PLATFORM_FEE, PRICE_TIERS, type PriceTier } from "@/state/types";
import { COUNTDOWN_SECONDS, MATCH_SECONDS, matchSecondsFor } from "@/arena/shared";
import { payoutSplit } from "@/economy/EconomyService";
import { lockReason, tierStatus, type TierStatus } from "@/state/progression";
import {
  LOBBY_WINDOW_SECONDS,
  extendLobby,
  joinLobby,
  leaveLobby,
  startJoinedLobby,
  tierActivity,
  useLobbies,
  type LobbyServer,
} from "@/state/matchmaker";
import { defaultTraits, randomTraits } from "@/state/traits";
import { NET_ENABLED } from "@/net/config";
import { CHAIN_ENABLED } from "@/chain/config";
import { ChainEconomy } from "@/economy/ChainEconomy";
import { fetchLobbies, type RoomClient, type RoomEvent } from "@/net/room";
import type { LobbyListing } from "@/net/protocol";
import { sfx } from "@/audio/sfx";
import { Icon } from "@/ui/icons";
import { music } from "@/audio/music";
import { poolSkullMultiplier, poolSkulls, skullsForRank } from "@/state/skulls";
import { PAID_RANKS, POOL_BRACKETS, grossShares } from "@/state/payout";

/**
 * The lobby — reached only through Start Game, and the one place stakes are
 * chosen.
 *
 * Two rules shape it:
 *
 * *Nothing is charged for choosing.* A stake is collected only once a lobby has
 * actually reached {@link MIN_PLAYERS}, so backing out of one that never filled
 * costs nothing — there is no escrow to refund and no window where a balance is
 * wrong. The flip side is that pooling is the point of no return: once stakes
 * are being collected there is deliberately no exit, because a pool that players
 * can walk out of mid-collection is a pool that cannot be settled fairly.
 *
 * *A tier is many lobbies, not one queue.* Each fills in parallel with its own
 * {@link LOBBY_WINDOW_SECONDS} window, so a busy tier runs several fifty-rat
 * matches at once instead of stacking everyone behind one game.
 */
/**
 * The directory's answer for a tier, in the shape the card draws. On a
 * build with a room server this replaces the simulated population: these
 * are rooms that exist, with people in them.
 */
function roomActivity(tierId: string, listing: LobbyListing): ReturnType<typeof tierActivity> {
  let waiting = 0;
  let inMatch = 0;
  let openLobbies = 0;
  let liveLobbies = 0;
  for (const r of listing.rooms) {
    if (r.mode !== "pool" || r.tier !== tierId) continue;
    if (r.phase === "filling") {
      waiting += r.humans;
      openLobbies++;
    } else if (r.phase === "countdown" || r.phase === "live") {
      inMatch += r.humans;
      liveLobbies++;
    }
  }
  return { waiting, inMatch, openLobbies, liveLobbies };
}

function poolMessage(error: unknown, fallback: string): string {
  const message = error instanceof Error ? error.message : String(error);
  if (/not enough USDC|no USDC in this wallet/i.test(message)) return "You need more USDC to enter this pool.";
  if (/you cancelled|user rejected/i.test(message)) return "Entry cancelled.";
  if (/dynamic pools are updating/i.test(message)) return "Pools are updating. Please try again shortly.";
  if (/pool entry changed/i.test(message)) return "The entry price changed. Rejoin to approve it.";
  if (/update RatPool/i.test(message)) return "Update RatPool to join this pool.";
  if (/too many requests/i.test(message)) return "Please wait a moment and try again.";
  if (/already in|no longer open|rejoin the pool|not in this pool/i.test(message)) return "Choose your pool again to get a seat.";
  console.warn("[pools] action failed", error);
  return fallback;
}

export function LobbySelect() {
  const { balance, balanceKnown, go, tierPlays, economy, joinRoom } = useGame();
  // Each card's prize follows the escrow's fee: read it again on the way in.
  useEffect(() => {
    if (CHAIN_ENABLED) ChainEconomy.refreshFee();
  }, []);
  const lobbies = useLobbies();
  const [pending, setPending] = useState<{ tier: PriceTier; serverId: string } | null>(null);
  const [roomPending, setRoomPending] = useState<{ tier: PriceTier; room: RoomClient } | null>(null);
  // Tapped a pool the balance cannot cover (owner, 2026-10-14: "balance
  // low, top up", and nothing more).
  const [lowBalance, setLowBalance] = useState(false);
  // The directory, polled while this screen is up. Null until it answers.
  const [listing, setListing] = useState<LobbyListing | null>(null);
  const [directoryFailed, setDirectoryFailed] = useState(false);
  useEffect(() => {
    if (!NET_ENABLED) return;
    let alive = true;
    let polling = false;
    const poll = async () => {
      if (polling) return;
      polling = true;
      try {
        const result = await fetchLobbies();
        if (!alive) return;
        setDirectoryFailed(!result);
        if (result) setListing(result);
      } catch {
        if (alive) setDirectoryFailed(true);
      } finally {
        polling = false;
      }
    };
    poll();
    const iv = window.setInterval(poll, 3000);
    return () => {
      alive = false;
      window.clearInterval(iv);
    };
  }, []);
  const [error, setError] = useState<string | null>(null);
  // Between the tap and the seat: on chain that is a wallet prompt, and a
  // second tap while it is open would open a second one.
  const [seating, setSeating] = useState(false);

  useEffect(() => {
    music.play("menu");
  }, []);

  const onSelect = async (tier: PriceTier) => {
    if (seating) return;
    if (CHAIN_ENABLED && !NET_ENABLED) {
      setError("Matchmaking is unavailable right now.");
      return;
    }
    setError(null);

    // The guide rail. Checked here as well as on the card, because a disabled
    // button is a hint and this is the rule — see state/progression.ts.
    const locked = lockReason(tier.id, tierPlays);
    if (locked) {
      setError(`${locked}.`);
      sfx.play("lose");
      return;
    }

    // Checked up front as a courtesy — nothing is debited until the pool forms.
    // Against a real balance: before it had loaded this read 0, and a player
    // with money was told they had none (testers, 28 Sep: "a warning I
    // didn't expect"). Not loaded yet means ask the wallet now.
    const known = balanceKnown ? balance : await economy.getBalance().catch(() => null);
    if (known !== null && known < tier.entry) {
      console.warn("[pools] entry refused:", tier.id, "balance", known);
      setLowBalance(true);
      sfx.play("lose");
      return;
    }
    sfx.play("select");

    // A room, on a build with a room server: the directory picks it, the
    // wallet signs in, and the stake is approved once the room has opened
    // the on-chain match — see RoomMatchmaking.
    if (NET_ENABLED) {
      setSeating(true);
      try {
        const room = await joinRoom("pool", tier.id);
        setRoomPending({ tier, room });
      } catch (e) {
        setError(poolMessage(e, "Couldn’t join this pool. Try again."));
        sfx.play("lose");
      } finally {
        setSeating(false);
      }
      return;
    }

    // Take the seat. On the mock this returns at once; on chain it is the
    // one wallet prompt of the whole flow — an approval, not a payment — and
    // a player who declines it simply has not joined.
    setSeating(true);
    try {
      await economy.enterLobby(tier);
    } catch (e) {
      setError(poolMessage(e, "Couldn’t join this pool. Try again."));
      sfx.play("lose");
      return;
    } finally {
      setSeating(false);
    }
    const server = joinLobby(tier.id);
    setPending({ tier, serverId: server.id });
  };

  return (
    <Backdrop dim={0.5} badge={false} className="field-surface">
      <div className="screen fade-in">
        <ScreenHeader
          title="Choose Your Stakes"
          onBack={() => go("hub")}
          right={<Balance amount={balanceKnown ? balance : null} />}
        />

        <ScrollArea
          style={{
            flex: 1,
            display: "grid",
            gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
            // Content-sized rows preserve room for larger phone type.
            gridAutoRows: "max-content",
            gap: 14,
            alignContent: "safe center",
            minHeight: 0,
          }}
        >
          {PRICE_TIERS.map((tier) => (
            <TierCard
              key={tier.id}
              tier={tier}
              activity={NET_ENABLED ? (listing ? roomActivity(tier.id, listing) : null) : CHAIN_ENABLED ? null : tierActivity(tier.id, lobbies)}
              activityError={directoryFailed}
              unavailable={CHAIN_ENABLED && !NET_ENABLED}
              affordable={balance >= tier.entry}
              status={tierStatus(tier.id, tierPlays)}
              onClick={() => onSelect(tier)}
            />
          ))}
        </ScrollArea>

        <div style={{ textAlign: "center", marginTop: 8, fontSize: "var(--text-caption)", minHeight: 19 }}>
          {CHAIN_ENABLED && !NET_ENABLED ? (
            <UIState kind="error">Matchmaking is unavailable right now.</UIState>
          ) : error ? (
            <UIState kind="error">{error}</UIState>
          ) : NET_ENABLED && directoryFailed && listing ? (
            <UIState kind="error">Could not refresh lobbies.</UIState>
          ) : (
            <span style={{ color: "var(--bone-dim)" }}>
              {MIN_PLAYERS}–{MAX_PLAYERS} players · {LOBBY_WINDOW_SECONDS}s to fill · 10% platform fee · Scoreless draws refunded
            </span>
          )}
        </div>
      </div>

      {lowBalance && (
        <div
          className="fade-in"
          onClick={() => setLowBalance(false)}
          style={{ position: "absolute", inset: 0, zIndex: 40, display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(8,7,6,0.66)" }}
        >
          <Panel onClick={(e) => e.stopPropagation()} style={{ padding: "22px 26px", display: "flex", flexDirection: "column", alignItems: "center", gap: 16, minWidth: 360 }}>
            <div className="font-display" style={{ fontSize: "var(--text-heading)", letterSpacing: 1 }}>
              Balance low. Top up.
            </div>
            <div style={{ display: "flex", gap: 12 }}>
              <StoneButton onClick={() => setLowBalance(false)} style={{ fontSize: "var(--text-body)", padding: "11px 20px" }}>
                Close
              </StoneButton>
              <StoneButton variant="gold" onClick={() => go("profile")} style={{ fontSize: "var(--text-body)", padding: "11px 22px" }}>
                Top up
              </StoneButton>
            </div>
          </Panel>
        </div>
      )}

      {!CHAIN_ENABLED && pending && (
        <Matchmaking
          tier={pending.tier}
          serverId={pending.serverId}
          onExit={() => setPending(null)}
          onStart={() => go("arena")}
        />
      )}
      {roomPending && (
        <RoomMatchmaking
          tier={roomPending.tier}
          room={roomPending.room}
          onExit={() => setRoomPending(null)}
          onStart={() => go("arena")}
        />
      )}
    </Backdrop>
  );
}

function TierCard({
  tier,
  activity,
  activityError,
  unavailable,
  affordable,
  status,
  onClick,
}: {
  tier: PriceTier;
  activity: ReturnType<typeof tierActivity> | null;
  activityError: boolean;
  unavailable: boolean;
  affordable: boolean;
  status: TierStatus;
  onClick: () => void;
}) {
  const locked = !status.unlocked;
  // What a full lobby is actually worth, after the platform's cut. This is the
  // number the decision is really made on, so it belongs on the card rather than
  // being left for the player to work out from a percentage.
  const fullPool = tier.entry * MAX_PLAYERS;
  const topPrize = fullPool * (1 - PLATFORM_FEE) * payoutSplit(MAX_PLAYERS)[0];

  return (
    <button
      className="btn stake-pool-card"
      onClick={onClick}
      // Locked cards stay pressable on purpose. A dead button tells a player
      // nothing about why, and "why can't I play the big one" is precisely the
      // question the rail exists to answer — tapping it says so in words. A
      // pool the balance cannot cover too: switched off, a tap on it did
      // nothing at all (owner, 2026-10-14); now it says to top up.
      disabled={unavailable}
      style={{
        minWidth: 0,
        opacity: locked || !affordable ? 0.6 : 1,
        display: "flex",
        flexDirection: "column",
        alignItems: "stretch",
        gap: 0,
        padding: "14px 20px",
        textAlign: "left",
        // Each pool wears its room's colour, so the card and the place it drops
        // you into are recognisably the same world. --key paints it inside the
        // bevel; a border-left drew a rectangle straight across both cut
        // corners, which is the fault the plate outline itself used to have.
        ["--key" as string]: tier.tint,
        position: "relative",
        overflow: "hidden",
      }}
    >
      {/* The room itself behind the card: its key art, darkened toward the
          text so the stake and the numbers stay readable. */}
      <span
        aria-hidden="true"
        style={{
          position: "absolute",
          inset: 0,
          zIndex: 0,
          pointerEvents: "none",
          backgroundImage: `linear-gradient(90deg, rgba(10,9,8,0.9) 0%, rgba(10,9,8,0.72) 48%, rgba(10,9,8,0.4) 100%), url(${assetUrl(`assets/lobbies/${ROOM_ART[tier.id] ?? "drain"}.webp`)})`,
          backgroundSize: "cover",
          backgroundPosition: "center",
        }}
      />
      <div style={{ position: "relative", zIndex: 1, flex: 1, display: "flex", flexDirection: "column" }}>
      {/* headline: the stake, and where it is fought */}
      <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
        <Coin size={34} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div className="font-display" style={{ fontSize: "var(--text-heading)", whiteSpace: "nowrap", lineHeight: 1 }}>
            {tier.label}
          </div>
          <div style={{ fontSize: "var(--text-caption)", color: tier.tint, marginTop: 3, letterSpacing: 0.4 }}>
            {tier.room}
          </div>
        </div>
        <div style={{ textAlign: "right", flexShrink: 0, whiteSpace: "nowrap" }}>
          <div style={{ fontSize: "var(--text-caption)", color: "var(--bone-dim)", letterSpacing: 0.6 }}>WIN UP TO</div>
          <div
            className="font-display"
            style={{
              fontSize: "var(--text-title)",
              lineHeight: 1.1,
              color: "var(--gold-bright)",
              display: "flex",
              alignItems: "center",
              justifyContent: "flex-end",
              gap: 5,
            }}
          >
            <Coin size={16} />
            {topPrize >= 100 ? Math.round(topPrize) : topPrize.toFixed(2)}
          </div>
        </div>
      </div>

      {/* A locked pool says what opens it, and how far along you are. The
          activity numbers are replaced rather than added to: how many rats are
          waiting in a room you cannot enter is not information, it is an
          advert. */}
      <div style={{ fontSize: "var(--text-caption)", color: "var(--gold-bright)", marginTop: 6 }}>
        {poolSkullMultiplier(tier.entry)}× skulls · 1st up to +{skullsForRank(1, tier.entry)}
      </div>
      {locked && status.requires ? (
        <div
          style={{
            marginTop: "auto",
            paddingTop: 10,
            borderTop: "1px solid rgba(255,255,255,0.07)",
            display: "flex",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
            fontSize: "var(--text-caption)",
          }}
        >
          <Icon name="lock" size={15} />
          <span style={{ flex: "1 0 auto", whiteSpace: "nowrap", color: "var(--bone-dim)", lineHeight: 1.35 }}>
            Play {status.need} matches at {status.requires.label} USDC
          </span>
          <span className="font-display" style={{ color: "var(--gold-bright)", fontSize: "var(--text-body)" }}>
            {status.done}/{status.need}
          </span>
        </div>
      ) : !activity ? (
        <div style={{ marginTop: "auto", paddingTop: 10, color: "var(--bone-dim)", fontSize: "var(--text-caption)" }}>
          {unavailable ? null : <UIState kind={activityError ? "error" : "loading"}>
            {activityError ? "Could not load lobbies." : "Loading lobbies…"}
          </UIState>}
        </div>
      ) : (
      /* live activity, pushed to the foot so the card reads top-to-bottom */
      <div
        style={{
          marginTop: "auto",
          display: "flex",
          alignItems: "center",
          gap: 16,
          flexWrap: "wrap",
          paddingTop: 10,
          borderTop: "1px solid rgba(255,255,255,0.07)",
          fontSize: "var(--text-caption)",
        }}
      >
        <span style={{ display: "flex", alignItems: "center", gap: 6, color: "var(--bone-dim)" }}>
          <Icon name="players" size={13} />
          {activity.waiting} waiting, {activity.openLobbies}{" "}
          {activity.openLobbies === 1 ? "lobby" : "lobbies"}
        </span>
        {activity.liveLobbies > 0 ? (
          <span style={{ display: "flex", alignItems: "center", gap: 6, color: "var(--gold-bright)" }}>
            <Icon name="live" size={12} />
            {activity.liveLobbies} live, {activity.inMatch} rats playing
          </span>
        ) : (
          <span style={{ color: "var(--bone-dim)", opacity: 0.7 }}>No live matches</span>
        )}
        <span style={{ marginLeft: "auto", color: "var(--bone-dim)", opacity: 0.8 }}>
          Up to {PAID_RANKS} paid
        </span>
      </div>
      )}
      </div>
    </button>
  );
}

// ---- Matchmaking → pooling → launch ----

/** Each pool's painted room art, by tier id (public/assets/lobbies). */
const ROOM_ART: Record<string, string> = { t1: "drain", t2: "sewer-works", t3: "furnace", t4: "vault" };

type Phase = "filling" | "stalled" | "pooling" | "launching";

function Matchmaking({
  tier,
  serverId,
  onExit,
  onStart,
}: {
  tier: PriceTier;
  serverId: string;
  onExit: () => void;
  onStart: () => void;
}) {
  const { character, economy, setReceipt, selectTier, refreshBalance, recordTierPlay } = useGame();
  const lobbies = useLobbies();
  const [phase, setPhase] = useState<Phase>("filling");
  const [pooled, setPooled] = useState(0); // stakes collected so far
  const [poolError, setPoolError] = useState<string | null>(null);
  const [lockedCount, setLockedCount] = useState(0); // roster size when the pool formed

  const server: LobbyServer | undefined = lobbies.find((s) => s.id === serverId);
  const joined = server?.players ?? 0;
  const countdown = Math.max(0, server?.secondsLeft ?? 0);

  const selfTraits = character?.traits ?? defaultTraits();
  const otherTraits = useMemo(() => Array.from({ length: 5 }, () => randomTraits()), []);

  const onStartRef = useRef(onStart);
  onStartRef.current = onStart;

  const committed = phase === "pooling" || phase === "launching";

  // Whoever leaves this screen without committing gives their seat back —
  // the lobby's seat and, on chain, the approval that came with it.
  const committedRef = useRef(false);
  committedRef.current = committed;
  const economyRef = useRef(economy);
  economyRef.current = economy;
  useEffect(() => {
    return () => {
      if (!committedRef.current) {
        leaveLobby();
        void economyRef.current.leaveLobby().catch(() => {});
      }
    };
  }, []);

  // The judgement. A lobby that fills to capacity does not wait out its window;
  // otherwise the window expiring is what decides between pooling and failure.
  //
  // If the lobby beneath us went live or was retired while we sat in it, we are
  // not following it into a match that has already started — that is the one
  // thing this screen must never do. It reports the lobby as failed instead;
  // nothing was charged, and the next one is a tap away.
  useEffect(() => {
    if (phase !== "filling") return;
    if (!server || server.state === "live") {
      setPhase("stalled");
      return;
    }
    if (joined >= MAX_PLAYERS || countdown <= 0) {
      if (joined >= MIN_PLAYERS) {
        setLockedCount(joined);
        setPhase("pooling");
      } else {
        setPhase("stalled");
      }
    }
  }, [phase, joined, countdown, server]);

  /** Stalled because the lobby beneath us started or was retired, not because it was empty. */
  const lobbyGone = !server || server.state === "live";

  // Pooling — the only moment money moves, and the point of no return.
  useEffect(() => {
    if (phase !== "pooling") return;
    let dead = false;
    let tick = 0;
    const roster = lockedCount;
    const iv = window.setInterval(() => {
      tick += 1 + Math.floor(Math.random() * 3);
      if (!dead) setPooled(Math.min(roster, tick));
    }, 70);

    (async () => {
      try {
        const receipt = await economy.joinMatch(tier, roster);
        if (dead) return;
        selectTier(tier);
        setReceipt(receipt);
        // The stake is taken: this match counts towards opening the pool above.
        // Counted here rather than at the results screen so that a player who
        // is disconnected, or who leaves, still gets credit for the match they
        // paid for — the rail measures exposure, not endurance.
        recordTierPlay(tier.id);
        await refreshBalance();
        window.setTimeout(() => {
          if (dead) return;
          setPooled(roster);
          startJoinedLobby();
          setPhase("launching");
        }, 900);
      } catch (e) {
        if (!dead) setPoolError((e as Error).message);
      }
    })();

    return () => {
      dead = true;
      window.clearInterval(iv);
    };
  }, [phase, tier, lockedCount, economy, selectTier, setReceipt, refreshBalance, recordTierPlay]);

  // The drop has to live in its own effect. Scheduling it from inside the
  // pooling effect looked fine but could never work: flipping the phase changes
  // that effect's dependencies, React tears it down, its cleanup marks the work
  // dead, and the nested timer quietly does nothing — leaving the player parked
  // on "Dropping In" with their stake already taken.
  useEffect(() => {
    if (phase !== "launching") return;
    const t = window.setTimeout(() => onStartRef.current(), 900);
    return () => window.clearTimeout(t);
  }, [phase]);

  const keepWaiting = () => {
    sfx.play("click");
    extendLobby(30);
    setPhase("filling");
  };

  const leave = () => {
    sfx.play("click");
    leaveLobby();
    onExit();
  };

  const title =
    phase === "launching"
      ? "Dropping In"
      : phase === "pooling"
        ? "Pooling Stakes"
        : phase === "stalled"
          ? "Lobby Didn't Fill"
          : "Finding Rats…";

  return (
    <div className="scrim">
      {/* The dialog cannot clip its own overhang, so the head is a sibling
          positioned against this wrapper rather than a child of the plate. */}
      <div style={{ position: "relative" }} className="fade-in">
        {/* The official crest, not a rat. This was RatHead, which draws a
            *default-traits* portrait cropped to the head — so the one dialog a
            player stares at for a full minute was topped by a generic grey rat
            that is neither the game's logo nor their own character. The crest
            is the mark, and it is the same one every other screen wears. */}
        <Badge
          size={74}
          style={{ position: "absolute", top: -12, left: 8, zIndex: 2 }}
        />
      <Panel style={{ width: 740, maxWidth: "100%", padding: 0, overflow: "hidden" }}>
        <Panel header className="blood-splat" style={{ padding: "12px 0" }}>
          <div className="font-display title-distressed" style={{ textAlign: "center", fontSize: "var(--text-title)" }}>
            {title.toUpperCase()}
          </div>
        </Panel>

        <div style={{ padding: "20px 26px 24px", textAlign: "center" }}>
          {committed ? (
            <Pooling
              tier={tier}
              roster={lockedCount}
              pooled={pooled}
              launching={phase === "launching"}
              error={poolError}
            />
          ) : (
            <>
              <div style={{ fontSize: "var(--text-caption)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", letterSpacing: 2, color: "var(--bone-dim)" }}>
                {tier.label} USDC per player
              </div>
              <div className="font-display" style={{ fontSize: "var(--text-hero)", color: "var(--gold-bright)", lineHeight: 1.1, whiteSpace: "nowrap" }}>
                {joined}/{MAX_PLAYERS}
              </div>
              <div style={{ color: "var(--bone-dim)", marginTop: 2, fontSize: "var(--text-body)" }}>
                {phase === "stalled"
                  ? lobbyGone
                    ? "Lobby started. Nothing charged."
                    : `${joined} rats joined. Nothing charged.`
                  : `Pool forms in ${countdown}s, seats ${joined}/${MAX_PLAYERS}`}
              </div>

              {/* the rats already in — yours first, and alive */}
              <div
                style={{
                  display: "flex",
                  justifyContent: "center",
                  alignItems: "flex-end",
                  gap: 4,
                  height: 100,
                  marginTop: 10,
                  overflow: "hidden",
                }}
              >
                {Array.from({ length: Math.min(Math.max(joined, 1), 6) }).map((_, i) => (
                  <div
                    key={i}
                    style={{
                      filter: i === 0 ? "drop-shadow(0 0 8px rgba(99,194,106,0.75))" : "none",
                      opacity: i === 0 ? 1 : 0.8,
                    }}
                  >
                    <RatPortrait
                      traits={i === 0 ? selfTraits : otherTraits[(i - 1) % otherTraits.length]}
                      width={70} crop="bust"
                      animated={i === 0}
                    />
                  </div>
                ))}
                {joined > 6 && (
                  <div
                    className="font-display"
                    style={{ alignSelf: "center", color: "var(--bone-dim)", fontSize: "var(--text-label)", marginLeft: 6 }}
                  >
                    +{joined - 6}
                  </div>
                )}
              </div>

              <FillBar value={joined} max={MAX_PLAYERS} />
              <PoolPreview tier={tier} count={joined} />

              {phase === "stalled" ? (
                <div style={{ display: "flex", gap: 12, justifyContent: "center", marginTop: 18 }}>
                  <StoneButton variant="primary" onClick={leave} style={{ fontSize: "var(--text-body)" }}>
                    {lobbyGone ? "Find Another Lobby" : "Leave Lobby"}
                  </StoneButton>
                  {/* Waiting on a lobby that has started is not waiting, it is
                      hanging — there is nothing left to fill. */}
                  {!lobbyGone && (
                    <StoneButton variant="gold" onClick={keepWaiting} style={{ fontSize: "var(--text-body)" }}>
                      Keep Waiting
                    </StoneButton>
                  )}
                </div>
              ) : (
                <StoneButton onClick={leave} style={{ fontSize: "var(--text-caption)", padding: "6px 14px", marginTop: 14 }}>
                  Leave Lobby
                </StoneButton>
              )}
            </>
          )}
        </div>
      </Panel>
      </div>
    </div>
  );
}

function Pooling({
  tier,
  roster,
  pooled,
  launching,
  error,
}: {
  tier: PriceTier;
  roster: number;
  pooled: number;
  launching: boolean;
  error: string | null;
}) {
  const total = +(tier.entry * pooled).toFixed(2);
  return (
    <>
      <div style={{ fontSize: "var(--text-caption)", color: "var(--bone-dim)", letterSpacing: 2 }}>
        {launching ? "POOL LOCKED" : "COLLECTING STAKES"}
      </div>
      <div className="font-display" style={{ fontSize: "var(--text-hero)", color: "var(--gold-bright)", lineHeight: 1.1, whiteSpace: "nowrap" }}>
        {total} <span style={{ fontSize: "var(--text-title)" }}>USDC</span>
      </div>
      <div style={{ color: "var(--bone-dim)", fontSize: "var(--text-body)", marginTop: 2 }}>
        {pooled} of {roster} rats staked, {tier.label} USDC each
      </div>

      <div style={{ display: "flex", justifyContent: "center", gap: 4, flexWrap: "wrap", margin: "14px 0 4px" }}>
        {Array.from({ length: Math.min(roster, 30) }).map((_, i) => (
          <Coin key={i} size={18} style={{ opacity: i < pooled ? 1 : 0.18, transition: "opacity 0.2s" }} />
        ))}
      </div>

      <FillBar value={pooled} max={roster} />
      {launching && <PoolPreview tier={tier} count={roster} final />}

      {error ? (
        <div style={{ overflowWrap: "anywhere", color: "var(--loss)", fontSize: "var(--text-caption)" }}>{error}</div>
      ) : (
        <div style={{ fontSize: "var(--text-caption)", color: "var(--bone-dim)" }}>
          {launching
            ? "Dropping into the arena…"
            : "Collecting stakes..."}
        </div>
      )}

      {/* No exit from here. Said plainly, so it reads as a rule and not a bug. */}
      <div
        style={{
          marginTop: 14,
          padding: "8px 12px",
          borderRadius: 8,
          border: "1px solid rgba(216,173,78,0.35)",
          background: "rgba(216,173,78,0.08)",
          color: "var(--gold-bright)",
          fontSize: "var(--text-caption)",
          letterSpacing: 0.4,
        }}
      >
        Stakes locked
      </div>
    </>
  );
}

/**
 * The lobby, when the lobby is a room on the server.
 *
 * The same dialog as Matchmaking, driven by the room instead of the
 * simulated population. The steps, in order: the room opens the on-chain
 * match (its id arrives in a welcome); the wallet approves one entry to it
 * (the sponsored join, no fee); the room checks the chain and counts the
 * seat; when enough seats are staked and the window is up — or every seat
 * is — the room collects, and everyone drops in together. Leaving before
 * that revokes the approval; nothing is ever charged for waiting.
 */
function RoomMatchmaking({
  tier,
  room,
  onExit,
  onStart,
}: {
  tier: PriceTier;
  room: RoomClient;
  onExit: () => void;
  onStart: () => void;
}) {
  const { character, economy, setReceipt, selectTier, refreshBalance, recordTierPlay, leaveRoom, beginMatch, forgetMatch } = useGame();
  const [, bump] = useState(0);
  const [stakeState, setStakeState] = useState<"waiting" | "signing" | "staked" | "failed">("waiting");
  const [note, setNote] = useState<string | null>(null);
  const [stalled, setStalled] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);
  const stakeRun = useRef<Promise<unknown> | null>(null);
  const started = useRef(false);
  const collectionSeen = useRef(room.phase === "locked");
  const onStartRef = useRef(onStart);
  onStartRef.current = onStart;

  const selfTraits = character?.traits ?? defaultTraits();
  const humans = [...room.seats.values()].filter((s) => !s.bot);
  const joined = humans.length;
  const present = humans.filter((s) => s.connected);
  const fillLeft = room.fillEndsAt ? Math.max(0, Math.ceil((room.toLocal(room.fillEndsAt) - Date.now()) / 1000)) : null;

  // Redraw on anything the room says, and once a second for the clock.
  useEffect(() => {
    const off = room.on((e: RoomEvent) => {
      bump((n) => n + 1);
      if (e.type === "error") setNote(poolMessage(e.msg, "Couldn’t confirm your seat. Try again."));
      if (room.phase === "locked") collectionSeen.current = true;
      if (room.phase === "filling") collectionSeen.current = false;
      if (e.type === "closed" && !started.current) setStalled(collectionSeen.current
        ? "Room closed during collection. Check your wallet and match status."
        : "Room closed. Nothing charged.");
    });
    const iv = window.setInterval(() => bump((n) => n + 1), 1000);
    return () => {
      off();
      window.clearInterval(iv);
    };
  }, [room]);

  // The way back, saved from the stake below (saveWayBack is defined further on).
  const saveWayBackRef = useRef<() => void>(() => {});
  // Set once the player has left this pool, so an approval landing after it pins nothing.
  const leftRef = useRef(false);
  const ticket = room.admit;
  // Stake, once the room has a match to stake into.
  useEffect(() => {
    if (stakeState !== "waiting" || !room.matchId || room.phase !== "filling" || ticket?.match !== room.matchId) return;
    if (!economy.stakeInto) return;
    setStakeState("signing");
    const matchId = room.matchId;
    const run = economy
      .stakeInto(matchId, tier, ticket)
      .then(() => {
        // Landed after the player left this pool: nothing to pin, and the
        // leave revokes it (see leave()).
        if (leftRef.current) return;
        setStakeState("staked");
        setNote(null);
        room.markStaked();
        // Pinned the moment the stake is in, not at the lock: a player who
        // stepped away before it was walked into another pool (store.tsx).
        saveWayBackRef.current();
      })
      .catch((e) => {
        if (leftRef.current) return;
        setStakeState("failed");
        setNote(poolMessage(e, "Couldn’t approve your entry. Try again."));
      })
      .finally(() => {
        if (stakeRun.current === run) stakeRun.current = null;
      });
    stakeRun.current = run;
  }, [stakeState, room, room.matchId, room.phase, ticket, economy, tier]);

  /**
   * The way back into this pool's match: staked, not yet entered (the arena
   * enters it). Written when the count starts, and already when the pool
   * locks, while the stakes are being collected, so an app closed at any
   * point after its stake could be taken still finds its match (review,
   * 2026-10-12 and 13). Recovery asks the chain whether the stake really was
   * taken before it offers the match (ActiveMatchCard).
   */
  const saveWayBack = useCallback((atLock = false) => {
    if (!room.matchId) return;
    const stakers = [...room.seats.values()].filter((s) => !s.bot).length;
    const receipt = { matchId: room.matchId, tier, held: tier.entry, roster: stakers, stakers };
    const now = Date.now();
    beginMatch({
      matchId: room.matchId,
      roomId: room.roomId,
      tierId: tier.id,
      tierLabel: tier.label,
      receipt,
      startedAt: now,
      // Allow for collection and the longest possible match until the
      // confirmed roster arrives with the authoritative room deadline.
      endsAt: room.endsAt ? room.toLocal(room.endsAt)
        : now + (COUNTDOWN_SECONDS + (atLock ? MATCH_SECONDS + 60 : matchSecondsFor(tier.id, stakers))) * 1000,
      playerCount: stakers,
      self: { name: character?.displayName || "You", score: 0, kills: 0 },
      rivals: [],
      savedAt: now,
    });
  }, [room, tier, beginMatch, character]);
  saveWayBackRef.current = () => saveWayBack();

  // Locked with this stake approved: collection is under way. It replaces
  // any older record, as the count and the arena always have: a match walked
  // out of is over as far as this player is concerned, and waiting for the
  // count left this one with no way back (review, 2026-10-13).
  const lockSaved = useRef(false);
  useEffect(() => {
    // Reopened after a collection that came up short: the next lock writes
    // it again, with that lock's time.
    if (room.phase === "filling") lockSaved.current = false;
    if (lockSaved.current || started.current || room.phase !== "locked" || stakeState !== "staked" || !room.matchId) return;
    lockSaved.current = true;
    saveWayBack(true);
  }, [room.phase, room.matchId, stakeState, saveWayBack]);

  // The room is going: everyone's stake is collected, the count is on.
  useEffect(() => {
    if (started.current) return;
    if (room.phase === "countdown" || room.phase === "live") {
      started.current = true;
      const stakers = [...room.seats.values()].filter((s) => !s.bot).length;
      const receipt = { matchId: room.matchId ?? "", tier, held: tier.entry, roster: stakers, stakers };
      selectTier(tier);
      setReceipt(receipt);
      saveWayBack();
      recordTierPlay(tier.id);
      (economy as { markCollected?: () => void }).markCollected?.();
      void refreshBalance();
      window.setTimeout(() => onStartRef.current(), 650);
    } else if (room.phase === "cancelled") {
      setStalled(collectionSeen.current ? "Pool cancelled. Any collected stakes will be returned." : "Pool cancelled. Nothing charged.");
      void economy.unstake?.(room.matchId ?? undefined).catch(() => {});
      // Retain the recovery card until the collection outcome is confirmed.
      leftRef.current = true;
      if (!collectionSeen.current) forgetMatch(room.matchId);
    }
  }, [room.phase, room, tier, joined, selectTier, setReceipt, recordTierPlay, refreshBalance, economy, saveWayBack, forgetMatch]);

  // Out for real before the screen closes (owner, 2026-09-29): an approval
  // still on its way is waited for, the stake comes off the chain, then the
  // room's word that the seat is gone. A revoke that fails no longer keeps
  // anyone here (2026-10-05): the room collects only the wallets still
  // seated in it, so an approval left behind is never spent.
  const leave = async () => {
    if (leaving) return;
    sfx.play("click");
    setLeaving(true);
    setNote(null);
    // The seat goes first, the approval after, in the background. Waiting on
    // the chain first (up to 15 s on a slow network) left the seat in the
    // room, which could lock and collect the stake of a player who had
    // tapped Leave (review, 2026-10-12). The room collects only wallets still
    // seated, so an approval left behind is never spent; a stake still on
    // its way is revoked once it lands.
    const matchId = room.matchId ?? undefined;
    const pending = stakeRun.current;
    const unstake = () =>
      void (async () => {
        if (pending) await Promise.race([pending.catch(() => {}), new Promise((r) => setTimeout(r, 20000))]);
        await economy.unstake?.(matchId);
      })().catch(() => {});
    if (stalled || room.closed) {
      leftRef.current = true;
      unstake();
      if (!collectionSeen.current) forgetMatch(matchId);
      leaveRoom();
      onExit();
      return;
    }
    try {
      const answer = await room.requestLeave();
      if (answer !== true) {
        setNote(answer);
        setLeaving(false);
        return;
      }
    } catch (e) {
      setNote(poolMessage(e, "Couldn’t confirm that you left. Try again."));
      setLeaving(false);
      return;
    }
    leftRef.current = true;
    unstake();
    forgetMatch(matchId);
    leaveRoom();
    onExit();
  };

  const locked = room.phase === "locked";
  const launching = room.phase === "countdown" || room.phase === "live";
  const collecting = !stalled && (locked || launching);
  const title = stalled ? "Pool Closed" : launching ? "Dropping In" : locked ? "Collecting Stakes" : "Finding Rats…";
  const min = MIN_PLAYERS;

  return (
    <div className="scrim">
      <div style={{ position: "relative" }} className="fade-in">
        <Badge size={74} style={{ position: "absolute", top: -12, left: 8, zIndex: 2 }} />
        <Panel style={{ width: 740, padding: 0, overflow: "hidden" }}>
          <Panel header className="blood-splat" style={{ padding: "12px 0" }}>
            <div className="font-display title-distressed" style={{ textAlign: "center", fontSize: "var(--text-title)" }}>
              {title.toUpperCase()}
            </div>
          </Panel>
          <div style={{ padding: "20px 26px 24px", textAlign: "center" }}>
            <div style={{ fontSize: "var(--text-caption)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", letterSpacing: 2, color: "var(--bone-dim)" }}>
              {tier.label} USDC per player
            </div>
            {collecting ? (
              <StakeCollection tier={tier} target={launching ? joined : room.staked}
                confirmed={launching ? joined : room.collected} launching={launching} />
            ) : <>
              <div className="font-display pool-progress__total">{present.length}/{MAX_PLAYERS} here</div>
              <div className="pool-progress__status">
                {stalled ?? (fillLeft === null ? "Opening lobby…" : `Next pool check in ${fillLeft}s`)}
              </div>

            <div style={{ display: "flex", justifyContent: "center", alignItems: "flex-end", gap: 4, height: 100, marginTop: 10, overflow: "hidden" }}>
              {present.slice(0, 6).map(s => (
                <div
                  key={s.slot}
                  style={{
                    filter: s.slot === room.you ? "drop-shadow(0 0 8px rgba(99,194,106,0.75))" : "none",
                    opacity: s.slot === room.you ? 1 : 0.8,
                  }}
                >
                  <RatPortrait traits={s.slot === room.you ? selfTraits : s.traits} width={70} crop="bust" animated={s.slot === room.you} />
                </div>
              ))}
              {present.length > 6 && (
                <div className="font-display" style={{ alignSelf: "center", color: "var(--bone-dim)", fontSize: "var(--text-label)", marginLeft: 6 }}>
                  +{present.length - 6}
                </div>
              )}
            </div>

            <FillBar value={present.length} max={MAX_PLAYERS} />
            <PoolPreview tier={tier} count={present.length} />

            <div style={{ fontSize: "var(--text-caption)", color: "var(--bone-dim)" }}>
              {!stalled && (stakeState === "signing"
                ? <><span className="pool-progress__spinner" aria-hidden="true" /> Confirming your entry…</>
                : stakeState === "failed"
                  ? (note ?? "The stake was not approved.")
                  : stakeState === "staked"
                    ? room.staked >= min ? `Ready · ${room.staked} entries approved` : `Waiting for ${min} approved entries`
                    : <><span className="pool-progress__spinner" aria-hidden="true" /> Preparing your entry…</>)}
            </div>
            </>}
            {note && stakeState !== "failed" && stakeState !== "signing" ? (
              <div style={{ overflowWrap: "anywhere", fontSize: "var(--text-caption)", color: "var(--loss)", marginTop: 4 }}>{note}</div>
            ) : null}

            {stalled ? (
              <div style={{ display: "flex", gap: 12, justifyContent: "center", marginTop: 18 }}>
                <StoneButton variant="primary" onClick={leave} style={{ fontSize: "var(--text-body)" }}>
                  Back to the Pools
                </StoneButton>
              </div>
            ) : collecting ? null : (
              <div style={{ display: "flex", gap: 10, justifyContent: "center", marginTop: 14 }}>
                {stakeState === "failed" ? (
                  <StoneButton variant="gold" onClick={() => { setNote(null); setStakeState("waiting"); }} style={{ fontSize: "var(--text-caption)", padding: "6px 14px" }}>
                    Try again
                  </StoneButton>
                ) : stakeState === "staked" && note ? (
                  // Approved here, not yet counted by the room: it looks again,
                  // nothing is staked twice (review 2026-10-07).
                  <StoneButton variant="gold" onClick={() => { setNote(null); room.markStaked(); }} style={{ fontSize: "var(--text-caption)", padding: "6px 14px" }}>
                    Check again
                  </StoneButton>
                ) : null}
                <StoneButton onClick={leave} disabled={leaving} style={{ fontSize: "var(--text-caption)", padding: "6px 14px" }}>
                  {leaving ? "Leaving…" : "Leave Lobby"}
                </StoneButton>
              </div>
            )}
          </div>
        </Panel>
      </div>
    </div>
  );
}

function PoolPreview({ tier, count, final = false }: { tier: PriceTier; count: number; final?: boolean }) {
  const prizes = grossShares(count);
  const next = POOL_BRACKETS.find(bracket => bracket.min > count);
  const pot = count * tier.entry;
  if (!prizes.length) return <div className="pool-preview">2 players needed · No entry collected yet</div>;
  return (
    <div className="pool-preview">
      <div>{final ? "Confirmed" : "Estimated"} · {pot} USDC · {matchSecondsFor(tier.id, count) / 60} min · {prizes.length} {prizes.length === 1 ? "prize" : "prizes"}</div>
      <div className="pool-preview__prizes">
        {prizes.map((percent, index) => <span key={index}>#{index + 1} <b>{(pot * percent / 100).toFixed(2)}</b></span>)}
      </div>
      <div>1st +{poolSkulls(1, tier.entry, count)} skulls{!final && next ? ` · Next prize at ${next.min} players` : ""}</div>
    </div>
  );
}

function StakeCollection({ tier, target, confirmed, launching }: {
  tier: PriceTier; target: number; confirmed: number; launching: boolean;
}) {
  return (
    <div className="pool-progress" role="status">
      <div className="font-display pool-progress__total">
        {(confirmed * tier.entry).toFixed(2)} <small>USDC</small>
      </div>
      <div className="pool-progress__status">
        {launching ? "Stakes confirmed" : <><span className="pool-progress__spinner" aria-hidden="true" /> {confirmed} of {target} stakes confirmed</>}
      </div>
      <div className="pool-progress__coins" aria-hidden="true">
        {Array.from({ length: target }, (_, i) => (
          <span key={i} className={i < confirmed ? "is-confirmed" : ""} style={{ animationDelay: `${(i % 10) * 28}ms` }}>
            <Coin size={20} />
          </span>
        ))}
      </div>
      <FillBar value={confirmed} max={target} />
      {launching && <PoolPreview tier={tier} count={confirmed} final />}
    </div>
  );
}

function FillBar({ value, max }: { value: number; max: number }) {
  return (
    <div
      style={{
        height: 12,
        margin: "14px auto 6px",
        width: "80%",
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
