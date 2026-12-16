import { useEffect, useRef, useState } from "react";
import { useWallet } from "@solana/wallet-adapter-react";
import Phaser from "phaser";
import { useGame } from "@/state/store";
import { ArenaScene, GRAVITY, type ArenaConfig, type FighterSpec } from "@/arena/ArenaScene";
import { botSpec } from "@/arena/roster";
import { HUD } from "@/arena/HUD";
import { Coach } from "@/arena/Coach";
import {
  arenaInput,
  GRENADES_START,
  hudStore,
  JETPACK_MAX,
  MATCH_SECONDS,
  matchSecondsFor,
  MAX_FIGHTERS,
  PLAYER_HP,
  resetInput,
  START_LIVES,
  WEAPONS,
} from "@/arena/shared";
import { STAGE_RESIZE, stageSize } from "@/ui/Stage";
import { renderScale } from "@/arena/renderScale";
import { plainGraphics, reloadForGraphics } from "@/arena/graphicsLoss";
import { defaultTraits } from "@/state/traits";
import { figureLoadout, ownedArsenal } from "@/economy/catalog";
import { ARENA_YARDS } from "@/arena/arenas";
import { isRejoinable } from "@/state/activeMatch";
import { auditMatch, type MatchReport } from "@/state/integrity";
import { sfx } from "@/audio/sfx";
import { music } from "@/audio/music";
import { getSettings } from "@/state/settings";
import { PRICE_TIERS, type CharacterTraits, type RankedPlayer } from "@/state/types";
import { NET_ENABLED } from "@/net/config";
import type { RoomClient } from "@/net/room";
import { beginFreePlay, createFreeSession, finishFreePlay, type FreeSession } from "@/state/freePlay";
import { profileScope } from "@/state/profileScope";
import { saveProfile } from "@/chain/db";
import { Backdrop } from "@/ui/Backdrop";
import { Panel, ScreenHeader, StoneButton, UIState } from "@/ui/widgets";

function resetHud(weaponIndex: number, timeLeft: number) {
  const weapon = WEAPONS[weaponIndex];
  Object.assign(hudStore, {
    hp: PLAYER_HP,
    maxHp: PLAYER_HP,
    fuel: JETPACK_MAX,
    maxFuel: JETPACK_MAX,
    lowFuel: false,
    weapon: weapon.name,
    weaponKind: weapon.kind,
    mag: weapon.kind === "MELEE" ? -1 : weapon.magazine,
    reserve: weapon.kind === "MELEE" ? -1 : weapon.reserve,
    reloading: false,
    timeLeft,
    tip: undefined,
    score: 0,
    kills: 0,
    streak: undefined,
    selfKO: undefined,
    lives: START_LIVES,
    maxLives: START_LIVES,
    grenades: GRENADES_START,
    zoneLabel: "No Zone",
    zonePercent: 0,
    killFeed: [],
    alive: true,
    respawnIn: 0,
  });
}

/**
 * Build the player plus the rest of the pooled roster.
 *
 * The count is how many rats actually staked, not a fixed number of bots. The
 * pool is that many entry fees, so settling a ten-rat pool across an eight-rat
 * board would quietly invent two stakes — which is exactly what used to happen,
 * because the lobby needed ten to form and the arena always spawned eight.
 *
 * The cap is stated rather than hidden: a fifty-rat lobby is a rendering
 * question as well as an economic one, and if the two ever have to disagree it
 * should be a decision someone made on purpose.
 */
function buildFighterSpecs(
  playerName: string,
  playerTraits: CharacterTraits,
  playerWeapon: number,
  playerArsenal: number[],
  roster: number,
  passive = false,
): FighterSpec[] {
  const specs: FighterSpec[] = [
    {
      name: playerName,
      isPlayer: true,
      traits: playerTraits,
      weaponIndex: playerWeapon,
      arsenal: playerArsenal,
    },
  ];

  // What the other rats bring is decided in arena/roster.ts, which the room
  // server shares, so a bot here and a bot in a networked room are the same rat.
  const bots = Math.max(1, Math.min(MAX_FIGHTERS, roster) - 1);
  for (let i = 0; i < bots; i++) {
    const b = botSpec(i);
    specs.push({
      name: b.name,
      isPlayer: false,
      // The tutorial's rats are dummies: they walk, they can be shot, and they
      // never fire back. See FighterSpec.passive.
      passive,
      traits: b.traits,
      arsenal: b.arsenal,
      weaponIndex: b.weapon,
    });
  }
  return specs;
}

/**
 * The roster of a room: the player first, then every other seat in the
 * room's order, each carrying its seat number so the scene can match what
 * the wire says to the rat it means. Bots are seats too — the host's
 * browser simulates them, everyone else's draws them.
 */
function roomFighterSpecs(room: RoomClient, playerWeapon: number, playerArsenal: number[]): FighterSpec[] {
  const me = room.seats.get(room.you);
  const specs: FighterSpec[] = [
    {
      name: me?.name ?? "You",
      isPlayer: true,
      traits: me?.traits ?? defaultTraits(),
      weaponIndex: me?.weapon ?? playerWeapon,
      arsenal: me?.arsenal ?? playerArsenal,
      slot: room.you,
      human: true,
    },
  ];
  for (const s of [...room.seats.values()].sort((a, b) => a.slot - b.slot)) {
    if (s.slot === room.you) continue;
    specs.push({
      name: s.name,
      isPlayer: false,
      traits: s.traits,
      arsenal: s.arsenal,
      weaponIndex: s.weapon,
      gear: s.gear,
      slot: s.slot,
      human: !s.bot,
    });
  }
  return specs;
}

export function Arena() {
  const { matchMode, publicKey } = useGame();
  return matchMode === "free" ? <FreePlayArena key={publicKey} /> : <MatchArena />;
}

function FreePlayArena() {
  const { go, publicKey, character } = useGame();
  const wallet = useWallet();
  const signer = wallet.publicKey?.toBase58() === publicKey ? wallet.signMessage : undefined;
  const [attempt, setAttempt] = useState(0);
  const [session, setSession] = useState<FreeSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [candidate] = useState(() => createFreeSession(publicKey));
  const registration = useRef<Promise<FreeSession> | null>(null);

  useEffect(() => {
    let current = true;
    let timer: number | undefined;
    const retry = () => {
      if (current) setAttempt((previous) => previous + 1);
    };
    // Do not cache a failed attempt made before the signer became ready.
    registration.current ??= beginFreePlay(publicKey, signer, candidate).catch(async (reason: unknown) => {
      // A rat created offline may exist only on this installation. Register
      // that signed profile before retrying its first ranked session.
      if ((reason as { status?: number }).status === 400 && (reason as Error).message === "Create your player profile first." &&
          wallet.publicKey && signer && character && profileScope() === publicKey) {
        await saveProfile(wallet.publicKey, character, signer);
        return beginFreePlay(publicKey, signer, candidate);
      }
      throw reason;
    });
    const pending = registration.current;
    void pending.then((result) => {
      if (current) { setError(null); setSession(result); }
    }).catch((reason: unknown) => {
      if (registration.current === pending) registration.current = null;
      if (!current) return;
      setError(reason instanceof Error ? reason.message : "Could not connect to Free Play rankings.");
      timer = window.setTimeout(retry, 5000);
    });
    window.addEventListener("online", retry);
    return () => {
      current = false;
      window.clearTimeout(timer);
      window.removeEventListener("online", retry);
    };
  }, [attempt, publicKey, signer, candidate, character, wallet.publicKey]);

  if (session?.ranked) return <MatchArena freeSession={session} />;

  const retryRankings = () => {
    setAttempt((previous) => previous + 1);
  };

  return (
    <Backdrop dim={0.55} badge={false} className="field-surface">
      <div className="screen fade-in">
        <ScreenHeader title="Free Play" onBack={() => go("hub")} />
        <div style={{ flex: 1, display: "grid", placeItems: "center" }}>
          <Panel style={{ width: 520, maxWidth: "100%", padding: 20, textAlign: "center" }}>
            {error ? (
              <>
                <UIState kind="error">{error} Retrying automatically. Your Free Play match will earn leaderboard skulls once connected.</UIState>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 10, justifyContent: "center" }}>
                  <StoneButton variant="primary" onClick={retryRankings}>Retry now</StoneButton>
                </div>
              </>
            ) : <UIState kind="loading">Getting Free Play ready…</UIState>}
          </Panel>
        </div>
      </div>
    </Backdrop>
  );
}

function MatchArena({ freeSession }: { freeSession?: FreeSession }) {
  const game = useGame();
  const hostRef = useRef<HTMLDivElement>(null);
  const gameRef = useRef<Phaser.Game | null>(null);
  const endedRef = useRef(false);
  // The room this match is played in: pools only. Free Play and the tutorial
  // are played on the device against bots (owner, 2026-10-08: a match that
  // earns nothing should cost no server time).
  const room = NET_ENABLED && game.matchMode === "pool" ? game.room : null;

  // What kind of match this is, decided once and read everywhere below.
  //
  // The three differ in almost everything a player can see — the level, the
  // sky, the number of rats, whether the rats shoot back, whether there is a
  // clock worth respecting, and whether any of it is worth money — so it is
  // read from the store rather than inferred from whether a receipt happens to
  // exist. Inferring it is how a free match ends up settling a pool.
  //
  // Component scope rather than inside the build effect, because the settlement
  // handler below needs it too, and a match that builds itself as free and
  // settles itself as paid is the worst bug this file could have.
  const mode = game.matchMode;
  const training = mode === "tutorial";
  const unpaid = mode !== "pool";
  const [openingSeconds] = useState(() => {
    if (unpaid) return MATCH_SECONDS;
    if (room?.startsAt && room.endsAt && room.endsAt > room.startsAt) {
      const now = Math.max(room.toLocal(room.startsAt), Date.now());
      return Math.max(0, Math.ceil((room.toLocal(room.endsAt) - now) / 1000));
    }
    const count = room?.seats.size || game.receipt?.roster || game.activeMatch?.receipt?.roster;
    return count && count >= 2 ? matchSecondsFor(game.selectedTier?.id, count) : -1;
  });
  const [{ startingWeapon, arsenal }] = useState(() => {
    const selected = figureLoadout(game.loadout).weapon;
    const seat = room?.seats.get(room.you);
    const owned = seat?.arsenal ?? ownedArsenal(game.loadout);
    const armed = training ? [0, WEAPONS.findIndex((w) => w.kind === "MELEE")] : owned;
    const equipped = training ? 0 : seat?.weapon ?? selected;
    return { startingWeapon: armed.includes(equipped) ? equipped : armed[0] ?? 0, arsenal: armed };
  });

  const endHandlerRef = useRef<(ranked: RankedPlayer[], report: MatchReport) => void>(
    () => {},
  );
  /**
   * Out of a room match without its board (ArenaScene onLost): back to the
   * menu with the match kept, so its Rejoin card takes the player straight
   * back to the same seat. Nothing is recorded, awarded or settled here; the
   * room still has the match (tester session, 2026-10-18).
   */
  const lostHandlerRef = useRef<() => void>(() => {});
  lostHandlerRef.current = () => {
    if (endedRef.current) return;
    endedRef.current = true;
    game.leaveRoom();
    game.go("hub");
  };
  endHandlerRef.current = async (ranked: RankedPlayer[], report: MatchReport) => {
    if (endedRef.current) return;
    endedRef.current = true;
    const { receipt, economy, setLastResult, setReceipt, recordMatch, refreshBalance, go, endActiveMatch, awardSkulls } = game;
    // Settled for real now: there is nothing left to resume. Only a pool owns
    // that record; a Free Play match played after walking out of a pool must
    // leave it for the Rejoin card.
    if (!unpaid && room?.ending?.draw !== "pending") endActiveMatch();

    // In a room the server ranked the match, settled the pool and told us the
    // payouts: the board it sent is the board. Nothing here settles anything.
    if (room) {
      const self = ranked.find((r) => r.isSelf) ?? ranked[ranked.length - 1];
      const ending = room.ending;
      game.leaveRoom();
      if (mode === "pool" && receipt) {
        // Live totals come from confirmed result rows, including after a late payout.
        const skullsAwarded = ending?.draw || !ending?.signature ? 0 : undefined;
        if (!ending?.draw) recordMatch(
          {
            id: `m_${Date.now().toString(36)}`,
            entry: receipt.tier.entry,
            matchId: receipt.matchId || undefined,
            won: self.payout > 0,
            delta: +(self.payout - receipt.tier.entry).toFixed(2),
            // Not paid yet when the board came: corrected later (store.tsx).
            ...(ending?.signature ? {} : { pending: true }),
          },
          self.kills,
        );
        setLastResult({
          skullsAwarded,
          tier: receipt.tier,
          players: ranked,
          self,
          draw: ending?.draw,
          pool: ending?.pool ? ending.pool / 1e6 : receipt.tier.entry * ranked.length,
          fee: (ending?.fee ?? 0) / 1e6,
          unsettled: !ending?.draw && !ending?.signature,
          matchId: ending?.matchId ?? receipt.matchId ?? undefined,
        });
        setReceipt(null);
        await refreshBalance().catch(() => undefined); // the board matters more than the balance
        if (!ending?.draw && ending?.signature) sfx.play(self.payout > 0 ? "win" : "lose");
      } else {
        setLastResult({
          tier: { id: "t0", entry: 0, label: "FREE", room: "The Yards", blurb: "No stake, no pool.", tint: "#8fa6d8" },
          players: ranked,
          self,
          pool: 0,
          fee: 0,
        });
        sfx.play(self.payout > 0 ? "win" : "lose");
      }
      go("results");
      return;
    }

    // Was this a match a person could have played?
    //
    // Measured while it was played, not reconstructed from the board — see
    // state/integrity.ts, including the part about what this can and cannot
    // do while the fight is simulated on the player's own machine.
    const verdict = auditMatch(report);
    const flagged = verdict.ok ? undefined : verdict.reason;

    // `!unpaid` as well as `receipt`, and the mode is the one that decides.
    // A stale receipt left behind by a settlement that threw part-way would
    // otherwise make the next FREE match settle a pool — paying out real money
    // for a game nobody staked on, off a board built in the Yards.
    if (!unpaid && receipt) {
      // A flagged match is settled but not paid. The board is still produced —
      // the player is owed the reason and the scores it was thrown out over —
      // and nothing is credited, because the money is what a cheat is for.
      const result = await economy.settleMatch(receipt, ranked, { credit: !flagged });
      const skullsAwarded = flagged || result.draw ? 0 : awardSkulls(result.self.rank, receipt.tier.entry, receipt.stakers);
      setLastResult({ ...result, flagged, skullsAwarded });
      const self = result.self;
      // The receipt's tier, not the one the store happens to be holding.
      // `selectedTier` is null after a reload and stale after any other match,
      // and it was deciding what the ledger recorded as the stake — so a
      // resumed match wrote a row claiming the whole payout as profit.
      const paid = flagged ? 0 : self.payout;
      if (!result.draw) recordMatch(
        {
          id: `m_${Date.now().toString(36)}`,
          entry: result.tier.entry,
          matchId: receipt.matchId || undefined,
          won: paid > 0,
          delta: +(paid - result.tier.entry).toFixed(2),
        },
        self.kills,
      );
      setReceipt(null);
      await refreshBalance().catch(() => undefined); // the board matters more than the balance
      if (!result.draw) sfx.play(self.payout > 0 ? "win" : "lose");
    } else {
      const self = ranked.find((r) => r.isSelf)!;
      // Submit just this player, preserving their placement among all bots.
      // Early quits and tutorials cannot farm completion awards.
      const session = mode === "free" ? freeSession : undefined;
      if (session && profileScope() !== session.owner) return;
      const freeCredit = session ? finishFreePlay(session, self.rank, report.elapsedMs, !flagged, report.aimReview) : undefined;
      setLastResult({
        ...(session ? { freePlay: { sessionId: session.id, rewardVersion: session.rewardVersion ?? 1, eligible: freeCredit !== "practice" } } : {}),
        // Unstaked: there is no pool and no room, so the board says so rather
        // than borrowing a real tier's name and implying money was in it. Note
        // this ignores selectedTier entirely — it can still be holding the tier
        // from the last paid match, and labelling a free result "$10 Sewer"
        // would be a lie about the one subject this game cannot lie about.
        tier: {
          id: "t0",
          entry: 0,
          label: unpaid ? "FREE" : "0",
          room: mode === "tutorial" ? "Training" : "The Yards",
          blurb: "No stake, no pool.",
          tint: "#8fa6d8",
        },
        players: ranked,
        self,
        pool: 0,
        fee: 0,
        flagged,
      });
      sfx.play(self.payout > 0 ? "win" : "lose");
    }
    go("results");
  };

  // Each arena has its own rhythm under the action.
  useEffect(() => {
    music.play(game.matchMode === "pool" ? "arena" : "yards");
    return () => {
      sfx.stopAnnouncement();
      music.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (gameRef.current || !hostRef.current) return;
    // A pool on a build with a room server is played in its room, always. With
    // no room in hand this used to open a local match against bots, bot names
    // in the kill feed and all, in a pool the player had staked on (testers,
    // 28 Sep). The way back into a room is the hub's Rejoin card.
    if (NET_ENABLED && mode === "pool" && !room) {
      game.go("hub");
      return;
    }
    resetInput();
    resetHud(startingWeapon, openingSeconds);
    arenaInput.zoom = getSettings().defaultZoom; // start at the player's preferred zoom
    endedRef.current = false;
    sfx.unlock();

    // The Yards for both of the unpaid modes. It is the map that teaches, and
    // the map you go and practise on afterwards is deliberately the same one.
    const level = unpaid ? ARENA_YARDS : undefined;

    // A tutorial is six dummies, so a first-timer can find one. Free play is a
    // full house — forty, exactly as the owner asked, because learning to fight
    // in a quiet room teaches you nothing about fighting in a busy one.
    const roster = training
      ? 7
      : mode === "free"
        ? MAX_FIGHTERS
        : (game.receipt?.roster ?? game.activeMatch?.receipt?.roster ?? 8);

    const specs = room
      ? roomFighterSpecs(room, startingWeapon, arsenal)
      : buildFighterSpecs(
          game.character?.displayName || "You",
          game.character?.traits || defaultTraits(),
          startingWeapon,
          arsenal,
          roster,
          training,
        );

    // Coming back to a match that is still running? Pick it up where it was.
    //
    // Two things have to be true before that counts as a rejoin, and getting
    // either wrong is how a player ends up dropped into somebody else's match:
    //
    //   * the record must have been PLAYED (isRejoinable) — a staked record that
    //     never opened an arena is a match about to begin, not one to rejoin;
    //   * it must be THIS match. A fresh stake carries a fresh matchId, so a
    //     leftover record from the last round is not ours to resume no matter
    //     how much time it still has on it. Without this check the new match
    //     inherited the old one's clock, ran out on its first frame, and
    //     announced a winner off an all-zero board.
    //
    // A reload loses the in-memory receipt entirely, and that case is still a
    // real rejoin — hence the "no receipt" arm.
    // Only a paid match is ever rejoined. There is nothing at stake in the other
    // two, so a leftover record from a pool match must not reach in and wind a
    // free one's clock forward.
    const saved = game.activeMatch;
    // Its room saying the match is on counts as much as the estimated end:
    // a record whose estimate had passed was opened as a fresh, free match
    // and lost its receipt (tester session, 2026-10-18).
    const roomSaysOn = !!saved && !!room && saved.roomId === room.roomId && (room.phase === "live" || room.phase === "countdown");
    const resuming =
      !unpaid &&
      !!saved &&
      saved.enteredAt != null &&
      (isRejoinable(saved) || roomSaysOn) &&
      (!game.receipt || saved.matchId === game.receipt.matchId);

    // The single clock everything else is measured against. A rejoin measures
    // from when the arena actually opened; a fresh match stamps that instant
    // now, through the store, so the record and the scene agree on it and the
    // match is the same length however long the lobby took to fill.
    const matchStartedAt = resuming ? saved.enteredAt ?? saved.startedAt : Date.now();

    // A reload loses the in-memory receipt and tier, but the stake is real and
    // already in the pool — restore both from the saved record, or the match
    // would settle as if nothing had been staked.
    if (resuming) {
      const tier = PRICE_TIERS.find((t) => t.id === saved.tierId);
      if (tier) game.selectTier(tier);
      if (!game.receipt) game.setReceipt(saved.receipt);
    }

    // Staked and collected, then the app closed before this arena opened: the
    // lobby's record (staked, not yet entered, LobbySelect) brings the receipt
    // and the pool back, and the match begins here as a fresh one. Before,
    // the record existed only once this arena had opened, so a player whose
    // app closed in between could not get back into the match they had paid
    // for (review, 2026-10-12). Only for the room that record names.
    const stakedOnly =
      !unpaid &&
      !resuming &&
      !!saved &&
      saved.enteredAt == null &&
      !!room &&
      saved.roomId === room.roomId &&
      (!game.receipt || saved.matchId === game.receipt.matchId);
    const receiptNow = game.receipt ?? (stakedOnly ? saved.receipt : null);
    const tierNow = game.selectedTier ?? (stakedOnly ? (PRICE_TIERS.find((t) => t.id === saved.tierId) ?? null) : null);
    if (stakedOnly) {
      if (!game.selectedTier && tierNow) game.selectTier(tierNow);
      if (!game.receipt) game.setReceipt(saved.receipt);
    }

    const cfg: ArenaConfig = {
      fighters: specs,
      training,
      arena: level,
      // Daylight for the Yards. Without this a match with no price tier falls
      // through to the $1 room's palette, and the free map would be the sewer
      // wearing a different floor plan.
      paletteId: unpaid ? "yards" : undefined,
      // The walkthrough is not a match and should not feel like one: it runs
      // until its steps are done (owner, 2026-10-20: "it's not going to be a
      // timing stuff"), its clock not shown; an hour, for a player who leaves
      // the phone on it.
      // A pool uses its confirmed roster (a networked room's clock comes
      // from the server and overrides this).
      matchSeconds: training ? 3600 : unpaid ? undefined : matchSecondsFor(resuming ? saved.tierId : tierNow?.id, specs.length),
      tierId: unpaid ? undefined : resuming ? saved.tierId : tierNow?.id,
      resume: resuming
        ? {
            // Clamped: a clock that has somehow overrun should hand the scene a
            // finished match to settle, never a negative or absurd elapsed time.
            elapsedMs: Math.max(0, Math.min(matchSecondsFor(saved.tierId, specs.length) * 1000, Date.now() - matchStartedAt)),
            self: saved.self,
            rivals: saved.rivals,
          }
        : undefined,
      // Progress belongs to the pool's record; Free Play keeps none, and must
      // not write over one left by a pool the player walked out of.
      onSnapshot: unpaid ? undefined : (s) =>
        game.updateMatchProgress(
          { name: game.character?.displayName || "You", ...s.self },
          s.rivals.map((r) => ({
            ...r,
            // Rate is what lets an absent player's final placing be projected
            // honestly instead of guessed.
            rate: r.score / Math.max(5, (Date.now() - matchStartedAt) / 1000),
          })),
        ),
      onEnd: (ranked, report) => endHandlerRef.current(ranked, report),
      onLost: () => lostHandlerRef.current(),
      net: room ? { room } : undefined,
    };

    // A fresh match starts its own crash-survivable record, stamped as entered
    // from this instant. Overwriting any older record here is deliberate: that
    // match is over as far as this player is concerned, and leaving it behind is
    // what let a stale clock leak into a new round.
    if (!unpaid && !resuming && receiptNow && tierNow) {
      const now = matchStartedAt;
      game.beginMatch({
        matchId: receiptNow.matchId,
        roomId: room?.roomId,
        tierId: tierNow.id,
        tierLabel: tierNow.label,
        receipt: receiptNow,
        startedAt: now,
        // The room's own end when it is known: a staked record recovered late
        // must not be given a fresh full clock (review, 2026-10-13).
        endsAt: room?.endsAt ? room.toLocal(room.endsAt) : now + matchSecondsFor(tierNow.id, specs.length) * 1000,
        enteredAt: now,
        playerCount: specs.length,
        self: { name: game.character?.displayName || "You", score: 0, kills: 0 },
        rivals: specs.slice(1).map((s) => ({ name: s.name, score: 0, kills: 0, rate: 0 })),
        savedAt: now,
      });
    } else if (resuming) {
      // Rejoin: make sure the record knows it has been played, without moving
      // the clock. enterMatch is a no-op on an already-entered record.
      game.enterMatch(matchSecondsFor(saved.tierId, specs.length) * 1000);
    }

    // The stage's real size, so the arena fills the screen edge to edge —
    // drawn at renderScale() of it and stretched back up (see renderScale.ts).
    const rs = renderScale();
    const host = hostRef.current;
    const make = (type: number) =>
      new Phaser.Game({
        type,
        parent: host,
        width: Math.round(stageSize().w * rs),
        height: Math.round(stageSize().h * rs),
        backgroundColor: "#0b0a09",
        scale: { mode: Phaser.Scale.NONE, autoCenter: Phaser.Scale.NO_CENTER, zoom: 1 / rs },
        physics: { default: "arcade", arcade: { gravity: { x: 0, y: GRAVITY }, debug: false } },
        // The game's sound is its own (audio/sfx.ts): no Web Audio context per match.
        audio: { noAudio: true },
        scene: [],
      });
    // Plain drawing once this session has lost its graphics (graphicsLoss.ts),
    // or when the phone will not give a new game any: WebGL that fails to
    // start throws rather than falling back.
    let g: Phaser.Game;
    try {
      g = make(plainGraphics() ? Phaser.CANVAS : Phaser.AUTO);
    } catch (e) {
      console.warn("[arena] graphics unavailable; drawing without them", e);
      g = make(Phaser.CANVAS);
    }
    if (g.config.renderType === Phaser.CANVAS) room?.sendGraphics("canvas");
    g.scene.add("arena", ArenaScene, true, cfg);
    gameRef.current = g;
    // A rotated phone or a resized window mid-match: resize the canvas, and
    // Phaser resizes the cameras with it.
    const onStageResize = () => g.scale.resize(Math.round(stageSize().w * rs), Math.round(stageSize().h * rs));
    window.addEventListener(STAGE_RESIZE, onStageResize);

    // Lost graphics (owner, 2026-10-07: the picture went white mid-match, the
    // HUD carrying on). The browser usually gives the context back and Phaser
    // picks up from there. Not back in three seconds, with the screen showing:
    // reload and go back in (graphicsLoss.ts). Reported to the room, counted.
    const canvas = g.canvas;
    canvas.tabIndex = 0;
    canvas.setAttribute("aria-label", "RatPool arena");
    let lostTimer: number | undefined;
    const reloadIfStillLost = () => {
      lostTimer = undefined;
      if (gameRef.current !== g || endedRef.current) return;
      if (!(g.renderer as Phaser.Renderer.WebGL.WebGLRenderer | null)?.gl?.isContextLost()) return;
      if (document.visibilityState !== "visible") {
        document.addEventListener("visibilitychange", reloadIfStillLost, { once: true });
        return;
      }
      room?.sendGraphics("reloaded");
      // A staked match is taken straight back up after the reload; Free Play
      // and the walkthrough start again, as after the app was closed.
      reloadForGraphics(mode === "pool" ? room?.roomId : null);
    };
    const stopWaiting = () => {
      window.clearTimeout(lostTimer);
      lostTimer = undefined;
      document.removeEventListener("visibilitychange", reloadIfStillLost);
    };
    const onLost = () => {
      room?.sendGraphics("lost");
      stopWaiting();
      lostTimer = window.setTimeout(reloadIfStillLost, 3000);
    };
    const onRestored = () => {
      stopWaiting();
      room?.sendGraphics("restored");
    };
    canvas?.addEventListener("webglcontextlost", onLost);
    canvas?.addEventListener("webglcontextrestored", onRestored);

    return () => {
      window.removeEventListener(STAGE_RESIZE, onStageResize);
      stopWaiting();
      canvas?.removeEventListener("webglcontextlost", onLost);
      canvas?.removeEventListener("webglcontextrestored", onRestored);
      // Give the graphics back once Phaser has finished with them. Phaser makes
      // a new WebGL canvas for every game and only drops its reference to the
      // old one, so match after match they held graphics memory until the
      // browser got round to collecting them. Not before Phaser is done: a
      // context lost under a game still shutting down threw inside it and left
      // the dead canvas on screen.
      const gl = (g.renderer as Phaser.Renderer.WebGL.WebGLRenderer | null)?.gl;
      if (gl) g.events.once(Phaser.Core.Events.DESTROY, () => window.setTimeout(() => gl.getExtension("WEBGL_lose_context")?.loseContext(), 0));
      g.destroy(true);
      if (gameRef.current === g) gameRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * Out of the arena. What that means depends entirely on whether money is in.
   *
   * A STAKED match does not end because one player left, and their rank is not
   * frozen at the moment of the press. It used to be exactly that: the board
   * was ranked on the scores everyone held at that instant, so a player sitting
   * in first at minute three could press Quit and bank the top share of the
   * pool without ever defending the lead. Leaving was the safest thing a leader
   * could do, which is the wrong way round — and it made a deliberate quit
   * strictly better than a dead battery, since a dropped connection has always
   * been settled honestly at the real end of the clock.
   *
   * So a quit now takes the same road a dropped connection takes. The record
   * stays open, the clock keeps running, the rat is left standing in the arena
   * where anyone can kill it, and the match settles when it genuinely ends —
   * see settleAbsentMatch. Third place that survives the remaining minutes is
   * still paid as third; first place that gets overtaken is not.
   *
   * They can come back, too. The record is live until its clock expires, so
   * rejoining is picking the same rat back up.
   *
   * Quitting an unstaked round just returns to the hub.
   */
  const leave = () => {
    if (!unpaid) game.abandonMatch();
    endedRef.current = true;
    music.stop();
    if (room) game.leaveRoom();
    game.go("hub");
  };

  /**
   * Out of the walkthrough and into the real thing.
   *
   * The scene is torn down by the effect's cleanup when this component
   * unmounts, and remounting it in "free" mode builds the Yards again with
   * forty rats who do shoot back. Going through the store's mode rather than a
   * flag here keeps one answer to "what is the arena running".
   */
  const intoTheYards = () => {
    game.setMatchMode("free");
    // A remount is what rebuilds the scene, and React will not remount a
    // component that is already mounted on the same screen — so bounce off the
    // hub for a frame. It is never seen.
    game.go("hub");
    window.setTimeout(() => game.go("arena"), 30);
  };

  return (
    <div data-arena-game className="field-surface" style={{ position: "absolute", inset: 0, overflow: "hidden", background: "#0b0a09" }}>
      <div ref={hostRef} data-arena-world style={{ position: "absolute", inset: 0 }} />
      <HUD onLeave={leave} startingWeapon={startingWeapon} openingSeconds={openingSeconds} staked={!unpaid} practice={game.matchMode === "tutorial"} />
      {game.matchMode === "tutorial" && <Coach onDone={intoTheYards} onFinish={game.markGuideSeen} />}
    </div>
  );
}
