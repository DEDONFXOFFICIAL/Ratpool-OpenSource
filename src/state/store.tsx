import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { MockEconomy } from "@/economy/MockEconomy";
import { poolSkulls } from "./skulls";
import { loadSkulls, saveSkulls } from "./leaderboard";
import { readSealed, writeSealed } from "./integrity";
import { loadTierPlays, recordPlay, saveTierPlays, type TierPlays } from "./progression";
import { TERMS_VERSION, hasAcceptedTerms, loadTerms, restoreTerms, saveTerms } from "./terms";
import { profileScope, scopedKey, setProfileScope } from "./profileScope";
import { DB_ENABLED, fetchAccount, fetchMatchState, fetchMySkulls, fetchProfile, saveAccount, saveProfile } from "@/chain/db";
import { claimInvite, fetchInvite, type InviteInfo, type InviteRecord } from "@/chain/db";
import { claimTestUsdc as claimFaucet } from "@/chain/faucet";
import { getSettings, updateSettings, useSettings } from "./settings";
import { isAccountState, mergeAccounts, offeredVersion, sameAccount, termsVersionOf, type AccountState } from "./accountSync";
import { PRIVY_ENABLED, PRIVY_WALLET_NAME, privyActions } from "@/wallet/privy";
import { RoomClient, requestRoom } from "@/net/room";
import { fetchMatchBoard, fetchPurchasedItems } from "@/chain/db";
import { defaultTraits, ratIsCurrent } from "./traits";
import { NET_ENABLED } from "@/net/config";
import { figureLoadout, ownedArsenal, normalizeLoadout, chooseWeapon } from "@/economy/catalog";
import type { RoomMode } from "@/net/protocol";
import { CATALOG, FREE_ITEM_IDS } from "@/economy/catalog";
import {
  clearActiveMatch,
  loadActiveMatch,
  saveActiveMatch,
  settleAbsentMatch,
  type ActiveMatch,
} from "./activeMatch";
import type { EconomyService, EscrowReceipt } from "@/economy/EconomyService";
import { useAnchorWallet, useConnection, useWallet } from "@solana/wallet-adapter-react";
import { ChainEconomy, PURCHASE_RECORDED } from "@/economy/ChainEconomy";
import { PublicKey } from "@solana/web3.js";
import { CHAIN_ENABLED, ESCROW_LIVE } from "@/chain/config";
import { useDemoSession } from "@/wallet/WalletAdapter";
import { PLATFORM_FEE } from "./types";
import type {
  Character,
  Loadout,
  MatchHistoryEntry,
  MatchMode,
  MatchResult,
  PlayerStats,
  PriceTier,
  RankedPlayer,
  Screen,
  StoreCategory,
  StoreItem,
} from "./types";

const CHAR_KEY = "ratpool.character";

/*
 * The wallet session used to live here: a public key written to
 * localStorage on connect and read back on the next visit, so returning to
 * the game dropped the player at the arena select rather than at a connect
 * prompt. That was the right behaviour and the wrong mechanism.
 *
 * A remembered string is not a wallet. It can be read, it can be printed in
 * the corner of the hub, and it can do precisely nothing else — it cannot
 * sign. While the economy was a mock that gap never showed, because nothing
 * ever asked the wallet for a signature. The moment a stake becomes a real
 * transfer, a restored-from-storage key is a hub that greets you by address
 * and then fails at the first tier you tap.
 *
 * So the session belongs to the wallet adapter, which remembers which wallet
 * was chosen and reconnects to it — producing an object that can actually
 * sign, or producing nothing and sending the player back to the picker,
 * which is the honest outcome. See wallet/SolanaProviders.tsx.
 */
const LOADOUT_KEY = "ratpool.loadout";
const GUIDE_KEY = "ratpool.guided";
/**
 * The controls walkthrough, offered once to everyone (2026-10-20; see
 * TutorialOffer), by version: the step-by-step one (2) is offered once more to
 * everyone who answered the first (owner: "everyone will be able to do that
 * again"). Raise it to offer a new walkthrough to everyone.
 */
const TUTORIAL_VERSION = 2;
const TUTORIAL_OFFER_KEY = "ratpool.tutorialOffer";
/** Where 0.4.8.1 kept "the first was offered". */
const TUTORIAL_OFFERED_V1_KEY = "ratpool.tutorialOffered";

/** A brand-new account owns every free item and has them equipped. */
function starterLoadout(): Loadout {
  const equipped: Loadout["equipped"] = {};
  for (const id of FREE_ITEM_IDS) {
    const item = CATALOG.find((i) => i.id === id)!;
    if (!equipped[item.category]) equipped[item.category] = item.id;
  }
  return { owned: [...FREE_ITEM_IDS], equipped, weapons: [...FREE_ITEM_IDS].slice(0, 2) };
}

/**
 * Read the saved loadout, and throw away anything the catalogue no longer sells.
 *
 * Saves outlive the shop. A player who owned a plate carrier and a pair of
 * runner treads before the store was cut back to weapons still has those ids in
 * storage, and left alone they would sit in `owned` forever — invisible in the
 * store, unfindable in the profile, and still returned by owns(). Worse, if one
 * of them was `equipped`, itemById would come back undefined and the rat would
 * silently fall back to the pistol with no explanation.
 *
 * So every id is checked against the catalogue on the way in. This is not a
 * one-off migration to delete later: it is what makes changing the shop safe at
 * all, and it costs one lookup per owned item once per session.
 */
function loadLoadout(): Loadout {
  try {
    // Refused if unsealed. An item in here was paid for; a loadout anyone can
    // type is a shop nobody has to buy from.
    const saved = readSealed<Loadout | null>(LOADOUT_KEY, null, "reject");
    if (!saved) return starterLoadout();
    const base = starterLoadout();
    const real = (id: string | undefined): id is string => !!id && CATALOG.some((i) => i.id === id);

    const owned = Array.from(new Set([...base.owned, ...(saved.owned ?? [])])).filter(real);
    const equipped: Loadout["equipped"] = { ...base.equipped };
    for (const [cat, id] of Object.entries((saved.equipped ?? {}) as Record<string, string>)) {
      // Equipped has to be owned as well as real — an id can survive in storage
      // that this account never bought.
      if (real(id) && owned.includes(id)) equipped[cat as keyof Loadout["equipped"]] = id;
    }
    return normalizeLoadout({ owned, equipped, weapons: saved.weapons });
  } catch {
    return starterLoadout();
  }
}

function loadCharacter(): Character | null {
  try {
    const k = scopedKey(CHAR_KEY);
    let raw = localStorage.getItem(k);
    if (!raw && k !== CHAR_KEY) {
      // A rat made before profiles were per wallet: the first wallet on the
      // device keeps it. Same rule as the sealed records, see integrity.ts.
      raw = localStorage.getItem(CHAR_KEY);
      if (raw) {
        localStorage.setItem(k, raw);
        localStorage.removeItem(CHAR_KEY);
      }
    }
    return raw ? (JSON.parse(raw) as Character) : null;
  } catch {
    return null;
  }
}

interface GameStore {
  // navigation
  screen: Screen;
  go: (s: Screen) => void;

  // wallet
  walletConnected: boolean;
  publicKey: string | null;
  connectWallet: () => Promise<void>;
  disconnectWallet: () => Promise<void>;
  /**
   * Has this player confirmed they are 18 and that the risk is theirs?
   *
   * Gates every route into the game past the wallet. See state/terms.ts.
   */
  termsAccepted: boolean;
  acceptTerms: () => void;

  // character
  character: Character | null;
  /**
   * False while this device has no current rat and the account's saved one is
   * still being fetched: the hub waits rather than offering Create Your Rat
   * to a player whose rat is a moment away.
   */
  characterSettled: boolean;
  lockCharacter: (c: Character) => void;
  /** This player's invite code and who has used it (signed, silent). */
  inviteInfo: (offset?: number) => Promise<InviteInfo>;
  /** A new player names the friend who invited them. */
  redeemInvite: (code: string) => Promise<void>;
  /** Test USDC to this wallet (devnet), asked for in the wallet's own name. */
  claimTestUsdc: () => Promise<void>;

  // store / loadout
  loadout: Loadout;
  owns: (id: string) => boolean;
  buyItem: (item: StoreItem) => Promise<void>;
  equipItem: (item: StoreItem) => void;
  equippedIn: (cat: StoreCategory) => string | undefined;
  selectWeapon: (slot: 0 | 1, id: string) => void;

  // economy
  economy: EconomyService;
  balance: number;
  /** False until the balance has been read for real; show a dash, not 0.00. */
  balanceKnown: boolean;
  refreshBalance: () => Promise<void>;
  deposit: (n: number) => Promise<void>;
  withdraw: (n: number) => Promise<void>;
  /** USDC out of the wallet to an address. Chain build only; returns the signature. */
  sendUsdc: (to: string, amount: number) => Promise<string>;

  // an interrupted match, if there is one to come back to
  activeMatch: ActiveMatch | null;
  beginMatch: (m: ActiveMatch) => void;
  /** Stamp the record as entered, and start the clock from right now. */
  enterMatch: (lengthMs: number) => number;
  updateMatchProgress: (self: ActiveMatch["self"], rivals: ActiveMatch["rivals"]) => void;
  endActiveMatch: () => void;
  /** Forget the saved match if it is this one (a pool left or called off). */
  forgetMatch: (matchId: string | null | undefined) => void;
  /** Settle a match that finished while the player was away. */
  settleAbandoned: () => Promise<void>;
  /**
   * The player walked out of a staked match. Mark the record and leave it
   * running — it is settled when its own clock expires, not now.
   */
  abandonMatch: () => void;

  // match flow
  /** What kind of match the arena should build. See {@link MatchMode}. */
  matchMode: MatchMode;
  setMatchMode: (m: MatchMode) => void;
  /**
   * The room the player is in, on a build with a room server (net/config.ts).
   * Joined from the stakes screen (pools only: Free Play is played on the
   * device), played in the arena, left on the results screen. Null between rooms, and always on a build without
   * a server — every screen checks NET_ENABLED rather than assuming.
   */
  room: RoomClient | null;
  /**
   * Ask the directory for a room and sign into it with the platform wallet —
   * or, given a room id, sign back into that one (a match walked out of).
   */
  joinRoom: (mode: RoomMode, tier?: string, roomId?: string) => Promise<RoomClient>;
  /** Out of the room, for good. */
  leaveRoom: () => void;
  /**
   * Has this player been through the walkthrough?
   *
   * Persisted, because "first time" has to mean first time on this machine and
   * not first time this session — a guide that reappears every reload is worse
   * than no guide at all.
   */
  guideSeen: boolean;
  markGuideSeen: () => void;
  /** The controls walkthrough has been offered, played or skipped (TutorialOffer). */
  tutorialOffered: boolean;
  markTutorialOffered: () => void;
  /** This account's saved state has been read and merged on this device. */
  accountSynced: boolean;
  accountSyncError: string | null;
  retryAccountSync: () => void;
  selectedTier: PriceTier | null;
  selectTier: (t: PriceTier) => void;
  /**
   * Matches entered per price tier — the guide rail's counter.
   *
   * Held here rather than read from storage at the point of use so the lobby
   * re-renders the moment a rung is met, and so there is one copy of it in the
   * app. See state/progression.ts for what it gates and why.
   */
  tierPlays: TierPlays;
  /** A stake has just been collected for this tier: count the match. */
  recordTierPlay: (tierId: string) => void;
  receipt: EscrowReceipt | null;
  setReceipt: (r: EscrowReceipt | null) => void;
  lastResult: MatchResult | null;
  setLastResult: (r: MatchResult | null) => void;

  // profile
  /** Lifetime skulls. Earned every match, spent on nothing — see leaderboard.ts. */
  skulls: number;
  /**
   * Bank the skulls a finishing position is worth, and return how many.
   * Returns 0 for an unfinished or unranked match, so callers can say nothing.
   */
  awardSkulls: (rank: number, entry?: number, stakers?: number) => number;
  stats: PlayerStats;
  history: MatchHistoryEntry[];
  recordMatch: (entry: MatchHistoryEntry, killsThisMatch: number) => void;
  /**
   * A pool that paid after its board was shown: the history row written then
   * from a payout that had not landed is corrected, and the win rate and
   * earnings with it. Idempotent.
   */
  settleRecordedMatch: (matchId: string, payout: number, opts?: { refunded?: boolean }) => void;
}

const Ctx = createContext<GameStore | null>(null);

const STATS_KEY = "ratpool.stats";
const HISTORY_KEY = "ratpool.history";

/**
 * A new account has played nothing, and says so.
 *
 * This was seeded to match the dashboard mockup: 452 kills, 128 matches, a 68%
 * win rate and 2,150 USDC of lifetime earnings, handed to every player the
 * first time they opened their profile, alongside nine invented ledger rows
 * showing wins at stakes they had never entered. It made the screenshot look
 * right and it made the product lie — to a player about their own record, and
 * about the one subject a game settling real money has to be exact on. A
 * profile that starts at zero is worth reading; one that starts at 452 is
 * decoration.
 */
const EMPTY_STATS: PlayerStats = { kills: 0, matchesPlayed: 0, winRate: 0, totalEarnings: 0 };

/**
 * Sealed, and an unsealed record is refused.
 *
 * Nothing here moves money, so this is not the balance — but it is what the
 * leaderboard and the profile assert about a player, and a record anybody can
 * type is a record worth nothing when the same numbers reach a server.
 */
function loadStats(): PlayerStats {
  const s = readSealed<PlayerStats | null>(STATS_KEY, null, "reject");
  if (!s || typeof s !== "object") return { ...EMPTY_STATS };
  const num = (v: unknown, min = 0) =>
    typeof v === "number" && Number.isFinite(v) && v >= min ? v : 0;
  return {
    kills: Math.floor(num(s.kills)),
    matchesPlayed: Math.floor(num(s.matchesPlayed)),
    winRate: Math.min(1, num(s.winRate)),
    totalEarnings: num(s.totalEarnings),
  };
}

function loadHistory(): MatchHistoryEntry[] {
  const h = readSealed<MatchHistoryEntry[] | null>(HISTORY_KEY, null, "reject");
  return Array.isArray(h) ? h.slice(0, 24) : [];
}


export function GameProvider({ children }: { children: React.ReactNode }) {
  // The wallet, straight from the adapter. Not mirrored into state: two
  // copies of whether a wallet is connected is two answers to the question,
  // and the one the game would trust is the one that cannot sign.
  //
  // Unless the chain is off. Then there is no adapter to trust and the
  // session is the demo's: a made-up key, a mock balance, every screen past
  // the door unchanged. That is the build the live site serves and the one
  // arena work runs on; VITE_CHAIN=off is what selects it.
  const wallet = useWallet();
  const demo = useDemoSession();
  const { connection } = useConnection();
  // With the doors on, the game's wallet is the platform's embedded one and
  // nothing else. A Phantom that has just connected is a player proving who
  // they are, not a session: the bridge signs them in with it and the
  // embedded wallet takes over (wallet/privy.ts). Until then the door stays.
  const platform = !PRIVY_ENABLED || wallet.wallet?.adapter.name === PRIVY_WALLET_NAME;
  const walletConnected = CHAIN_ENABLED ? wallet.connected && platform : demo.connected;
  const adapterKey = platform ? wallet.publicKey : null;
  const publicKey = useMemo(
    () => (CHAIN_ENABLED ? (adapterKey?.toBase58() ?? null) : demo.publicKey),
    [adapterKey, demo.publicKey],
  );

  /**
   * Which money layer the game is running on.
   *
   * The chain one is used only when a program is actually deployed to move
   * money with AND a wallet is connected to move it from. Anything else
   * falls back to the mock, which is honest because the mock says what it
   * is everywhere it shows a number — the failure worth designing against
   * is the reverse, a build that believes it is on chain and stakes into
   * an address with nothing behind it.
   */
  const mockRef = useRef<EconomyService>(new MockEconomy());
  // The signing half of the wallet: public key plus signTransaction. The
  // chain economy needs it because the player signs `join` and `leave`
  // themselves; a bare public key can read a balance and nothing more.
  //
  // Plus the adapter's own send, which is how the wallet learns which cluster
  // a transaction is for — see `Signer` in chain/escrow.ts for why a bare
  // signTransaction is not enough.
  const anchorWallet = useAnchorWallet();
  const { sendTransaction } = wallet;
  const chainEconomy = useMemo(
    () =>
      ESCROW_LIVE && anchorWallet && platform
        ? new ChainEconomy(connection, { ...anchorWallet, sendTransaction, signMessage: wallet.signMessage })
        : null,
    [connection, anchorWallet, sendTransaction, wallet.signMessage, platform],
  );
  const economyRef = useRef<EconomyService>(mockRef.current);
  economyRef.current = chainEconomy ?? mockRef.current;

  // Whose profile. Set before the reads below so the first render already
  // belongs to this wallet, and again — with a full re-read — whenever the
  // wallet changes underneath a running app. See profileScope.ts.
  if (profileScope() !== publicKey) setProfileScope(publicKey);

  // Dev only: ?screen=character opens a screen directly, for previews on the character branch.
  const [screen, setScreen] = useState<Screen>(() => (import.meta.env.DEV && (new URLSearchParams(window.location.search).get("screen") as Screen)) || "landing");
  const [character, setCharacter] = useState<Character | null>(() => loadCharacter());
  const [characterSettled, setCharacterSettled] = useState(true);
  const [termsRecord, setTermsRecord] = useState(loadTerms);
  const termsAccepted = termsRecord !== null && termsRecord.publicKey === publicKey;
  // Read by acceptTerms without making it depend on the key: the callback is
  // handed to a screen that lives across a reconnect.
  const publicKeyRef = useRef<string | null>(publicKey);
  publicKeyRef.current = publicKey;
  const [balance, setBalance] = useState(0);
  // Whether `balance` has actually been read from the chain yet. Until it
  // has, screens show a dash: a zero before the first read looked like the
  // money had gone.
  const [balanceKnown, setBalanceKnown] = useState(!ESCROW_LIVE);
  const [selectedTier, setSelectedTier] = useState<PriceTier | null>(null);
  const [receipt, setReceipt] = useState<EscrowReceipt | null>(null);
  const [lastResult, setLastResult] = useState<MatchResult | null>(null);
  // The arena reads this to decide what it is building. Paid unless told otherwise.
  // Dev only: ?mode=free (or tutorial) with ?screen=arena opens a match directly, for probes.
  const [matchMode, setMatchMode] = useState<MatchMode>(() => (import.meta.env.DEV && (new URLSearchParams(window.location.search).get("mode") as MatchMode)) || "pool");
  const [guideSeen, setGuideSeen] = useState<boolean>(() => {
    try {
      return localStorage.getItem(GUIDE_KEY) === "1";
    } catch {
      return false;
    }
  });
  const [tutorialOffer, setTutorialOffer] = useState<number>(() => {
    try {
      const n = Number(localStorage.getItem(TUTORIAL_OFFER_KEY));
      if (Number.isFinite(n) && n > 0) return n;
      return localStorage.getItem(TUTORIAL_OFFERED_V1_KEY) === "1" ? 1 : 0;
    } catch {
      return 0;
    }
  });
  const tutorialOffered = tutorialOffer >= TUTORIAL_VERSION;
  const [loadout, setLoadout] = useState<Loadout>(() => loadLoadout());
  const [activeMatch, setActiveMatch] = useState<ActiveMatch | null>(() => loadActiveMatch());
  const [skulls, setSkulls] = useState<number>(() => loadSkulls());
  const [tierPlays, setTierPlays] = useState<TierPlays>(() => loadTierPlays());
  const [stats, setStats] = useState<PlayerStats>(() => loadStats());
  const [history, setHistory] = useState<MatchHistoryEntry[]>(() => loadHistory());
  /**
   * The history as it is now, kept by every writer below as it writes, for
   * settleRecordedMatch: two payout answers landing before the next render
   * both read the match as still pending from the render's copy and both
   * added its winnings (review, 2026-10-19). Never set from a render, which
   * may run before a queued write.
   */
  const historyRef = useRef(history);
  /** The last account signed in, to tell a different one from the same one back. */
  const lastAccount = useRef<string | null>(null);

  /**
   * Another wallet, another player. Disconnecting one wallet and connecting
   * a second used to carry the first one's rat, skulls and record across —
   * the owner saw it on the first devnet day and called it what it was:
   * mock identity. Everything that describes a player is re-read for the
   * wallet that now owns the session.
   */
  useEffect(() => {
    setProfileScope(publicKey);
    setTermsRecord(loadTerms());
    // A different account (not the same one back after a dropped
    // connection): the last one's match receipt, pool and result go too. Kept,
    // a rejoin compared the new account's match with the old receipt, failed,
    // and wrote the old match's details into the new account's record
    // (review, 2026-10-12).
    if (publicKey && lastAccount.current && publicKey !== lastAccount.current) {
      setReceipt(null);
      setSelectedTier(null);
      setLastResult(null);
    }
    if (publicKey) lastAccount.current = publicKey;
    const local = loadCharacter();
    setCharacter(local);
    setLoadout(loadLoadout());
    setSkulls(loadSkulls());
    setTierPlays(loadTierPlays());
    setStats(loadStats());
    historyRef.current = loadHistory();
    setHistory(historyRef.current);
    setActiveMatch(loadActiveMatch());

    // The database holds the account's rat, from whichever device made it.
    // The newer of the two wins: the saved one replaces this device's copy,
    // or this device's copy — made or changed while offline — is saved.
    if (publicKey && DB_ENABLED) {
      let live = true;
      // Only worth waiting for when this device has no current rat of its own;
      // and never for long, so a slow database cannot hold the hub shut.
      setCharacterSettled(ratIsCurrent(local));
      const giveUp = window.setTimeout(() => { if (live) setCharacterSettled(true); }, 4000);
      void fetchProfile(publicKey).then((saved) => {
        window.clearTimeout(giveUp);
        if (live) setCharacterSettled(true);
        if (!live || saved === undefined) return;
        const localAt = local?.lockedAt ?? 0;
        if (saved && (!local || (saved.lockedAt ?? 0) >= localAt - 60_000)) {
          setCharacter(saved);
          try {
            localStorage.setItem(scopedKey(CHAR_KEY), JSON.stringify(saved));
          } catch {
            /* ignore */
          }
        } else if (local) {
          const key = adapterKeyRef.current;
          const sign = signMessageRef.current;
          if (key && sign) {
            void saveProfile(key, local, sign).catch((e) =>
              console.warn("[profile] not registered:", (e as Error).message),
            );
          }
        }
      });
      return () => {
        live = false;
        window.clearTimeout(giveUp);
      };
    }
    setCharacterSettled(true);
  }, [publicKey]);

  /**
   * Read the balance, and read it again whenever whose balance it is changes.
   *
   * This ran once at mount, which was correct for exactly as long as the
   * balance was a number in local storage that belonged to the browser rather
   * than to anybody. A real wallet connects some seconds after the app starts
   * and may be swapped for another without a reload, and in both cases the
   * figure on screen would otherwise still be the one fetched before there
   * was a wallet to fetch it for.
   *
   * A failed read leaves the previous figure alone rather than writing a zero.
   * A rate-limited RPC is not a balance of nothing, and showing it as one is
   * how a player concludes their money has gone.
   */
  useEffect(() => {
    // On the chain build the economy falls back to the mock until the wallet
    // is ready, and reading it then flashed the ~200 demo balance on screen
    // before the real on-chain figure arrived. Wait for the chain economy;
    // until it exists, show nothing rather than a made-up number.
    if (ESCROW_LIVE && !chainEconomy) {
      setBalance(0);
      setBalanceKnown(false);
      return;
    }
    // Asked again when it fails. Devnet's public RPC turns away bursts, and a
    // sign-in is a burst: one refused read used to leave the balance at zero
    // until the app was restarted (seen on the owner's phone, 2026-09-26).
    let live = true;
    let timer = 0;
    const read = (attempt: number) => {
      economyRef.current
        .getBalance()
        .then((b) => {
          if (!live) return;
          setBalance(b);
          setBalanceKnown(true);
        })
        .catch((err) => {
          console.warn("[economy] balance read failed", err);
          if (live && attempt < 6) timer = window.setTimeout(() => read(attempt + 1), 1500 * 2 ** attempt);
        });
    };
    read(0);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [publicKey, chainEconomy]);

  const go = useCallback((s: Screen) => setScreen(s), []);

  /**
   * Approve the wallet the player already picked.
   *
   * Picking is the screen's job, not the store's — see screens/WalletConnect.
   * With autoConnect on, choosing a wallet usually connects it on its own and
   * this is never called; it exists for the case where that attempt was
   * dismissed and the player wants to try the same wallet again.
   */
  const connectWallet = useCallback(async () => {
    if (CHAIN_ENABLED) await wallet.connect();
    else await demo.connect();
  }, [wallet, demo]);

  /**
   * Record each affirmation against the wallet that made it.
   *
   * Not cleared on disconnect. The person is still eighteen tomorrow, and
   * making somebody re-tick a legal acknowledgement every time they reconnect
   * teaches them to tick without reading — which defeats the point of asking.
   */
  const acceptTerms = useCallback(() => {
    setTermsRecord(saveTerms(publicKeyRef.current));
  }, []);

  // The room. One at a time; a new join leaves the old one first.
  const [room, setRoom] = useState<RoomClient | null>(null);
  const roomRef = useRef<RoomClient | null>(null);
  const characterRef = useRef<Character | null>(character);
  characterRef.current = character;
  const loadoutRef = useRef<Loadout | null>(loadout);
  loadoutRef.current = loadout;

  // Bumped by every leave (and so by every join, which leaves first): a join
  // that finishes connecting after its number has moved on was walked away
  // from, and is closed instead of kept (review 2026-10-08).
  const joinGen = useRef(0);
  const leaveRoom = useCallback(() => {
    joinGen.current++;
    roomRef.current?.leave();
    roomRef.current = null;
    setRoom(null);
  }, []);

  const joinRoom = useCallback(
    async (mode: RoomMode, tier?: string, rejoin?: string) => {
      if (!NET_ENABLED) throw new Error("There is no room server on this build");
      const key = adapterKeyRef.current;
      const sign = signMessageRef.current;
      if (!key || !sign) throw new Error("Sign in first");
      // A stake that can no longer be left is never walked out of into
      // another pool: at the lock a staked player's game joined two other
      // pools and missed its match (tester session, 2026-10-18). That is this
      // game's stake in a pool locking or under way (the room refuses a leave
      // from then on), or a match it already entered. While a pool fills, a
      // player may still leave it, and costs nothing by doing so.
      const cur = roomRef.current;
      const pinned = matchRef.current;
      if (
        !rejoin &&
        mode === "pool" &&
        ((cur?.stakedHere && (cur.phase === "locked" || cur.phase === "countdown" || cur.phase === "live")) ||
          (pinned?.roomId && pinned.enteredAt != null && Date.now() < pinned.endsAt))
      ) {
        throw new Error("You're in a match. Rejoin it from the menu.");
      }
      leaveRoom();
      const gen = joinGen.current;
      const c = characterRef.current;
      const lo = loadoutRef.current;
      const arsenal = lo ? ownedArsenal(lo) : [0];
      const { weapon } = lo ? figureLoadout(lo) : { weapon: 0 };
      const open = (roomId: string) =>
        new RoomClient(roomId, {
          wallet: key.toBase58(),
          signMessage: sign,
          identityToken: PRIVY_ENABLED ? () => privyActions.identityToken?.() ?? Promise.resolve(null) : undefined,
          name: c?.displayName || "You",
          traits: c?.traits ?? defaultTraits(),
          arsenal,
          weapon: arsenal.includes(weapon) ? weapon : arsenal[0],
          gear: lo ? Object.values(lo.equipped).filter((x): x is string => !!x) : [],
        });
      let client = open(rejoin ?? (await requestRoom(mode, tier)));
      try {
        await client.connect();
      } catch (e) {
        // A room that filled while this player was on the way is asked about
        // once more, for another, rather than shown as a failure to tap past
        // (second review of the 9 October change, 2026-10-19).
        if (rejoin || gen !== joinGen.current || !/room is full/i.test((e as Error)?.message ?? "")) throw e;
        client.leave();
        await new Promise((r) => setTimeout(r, 800));
        if (gen !== joinGen.current) throw new Error("Left before the room opened.");
        client = open(await requestRoom(mode, tier));
        await client.connect();
      }
      if (gen !== joinGen.current) {
        client.leave();
        throw new Error("Left before the room opened.");
      }
      roomRef.current = client;
      setRoom(client);
      return client;
    },
    [leaveRoom],
  );

  const disconnectWallet = useCallback(async () => {
    leaveRoom();
    if (CHAIN_ENABLED) {
      // The Google session first, then the wallet. The other way round left a
      // moment where the wallet was gone but the player still signed in, and
      // the Privy bridge — whose job is to connect a signed-in player's wallet
      // — connected it straight back: Disconnect looked like it worked, and
      // the next tap walked into the hub. Signed out first, there is nobody
      // for it to reconnect.
      await privyActions.logout?.().catch(() => {});
      await wallet.disconnect().catch(() => {});
      wallet.select(null);
      try {
        localStorage.removeItem("walletName");
      } catch {
        /* nothing remembered */
      }
    } else await demo.disconnect();
  }, [wallet, demo]);

  const persistLoadout = useCallback((l: Loadout) => {
    const next = normalizeLoadout(l);
    setLoadout(next);
    try {
      writeSealed(LOADOUT_KEY, next);
    } catch {
      /* ignore */
    }
  }, []);

  // What the server recorded as paid for is owned, whatever this device
  // remembers: a payment finished after the app was closed, or bought on
  // another phone, unlocks the item here too, so it is never paid for twice
  // (review 2026-10-07). Read when the wallet is known and whenever a
  // recovered payment is recorded.
  useEffect(() => {
    if (!ESCROW_LIVE || !publicKey) return;
    let alive = true;
    const sync = () =>
      void fetchPurchasedItems(publicKey).then((items) => {
        if (!alive || !items?.length) return;
        setLoadout((cur) => {
          const missing = items.filter((i) => !cur.owned.includes(i) && CATALOG.some((c) => c.id === i));
          if (!missing.length) return cur;
          const next = { ...cur, owned: [...cur.owned, ...missing] };
          try {
            writeSealed(LOADOUT_KEY, next);
          } catch {
            /* ignore */
          }
          return next;
        });
      });
    sync();
    window.addEventListener(PURCHASE_RECORDED, sync);
    return () => {
      alive = false;
      window.removeEventListener(PURCHASE_RECORDED, sync);
    };
  }, [publicKey]);

  const owns = useCallback((id: string) => loadout.owned.includes(id), [loadout]);

  const equipItem = useCallback(
    (item: StoreItem) => {
      persistLoadout(chooseWeapon(loadout, 0, item.id));
    },
    [loadout, persistLoadout],
  );
  const selectWeapon = useCallback((slot: 0 | 1, id: string) => {
    persistLoadout(chooseWeapon(loadout, slot, id));
  }, [loadout, persistLoadout]);

  /**
   * Where a balance read lands: on the account signed in when it was asked,
   * or nowhere. A slow read for one account used to arrive after another
   * had signed in and show its balance there (review, 2026-10-12).
   */
  const balanceFor = useCallback(() => {
    const owner = profileScope();
    return (v: number) => {
      if (profileScope() === owner) setBalance(v);
    };
  }, []);

  /** Store items being paid for right now (buyItem). */
  const buying = useRef(new Set<string>());

  const buyItem = useCallback(
    async (item: StoreItem) => {
      if (loadout.owned.includes(item.id)) return;
      // The same item never paid for twice at once, whatever the screen allows.
      if (buying.current.has(item.id)) throw new Error("That payment is already on its way.");
      buying.current.add(item.id);
      const buyer = profileScope();
      let next: number;
      try {
        next = await economyRef.current.purchase(item.price, item.name, item.id);
      } finally {
        buying.current.delete(item.id);
      }
      // Signed out or switched while it was paying: the item is the buyer's,
      // and their account unlocks it from the purchase record next sign-in.
      if (profileScope() !== buyer) return;
      // Owned first: the payment has landed, and a balance that could not be
      // read must not stand between the player and what they paid for. Merged
      // into the loadout as it is now, not as it was when the purchase began:
      // items unlocked meanwhile (a recovered payment) stay (review 2026-10-07).
      // Purchases grow the collection; the player's chosen combat pair stays.
      setLoadout((cur) => {
        const merged = normalizeLoadout({
          owned: cur.owned.includes(item.id) ? cur.owned : [...cur.owned, item.id],
          equipped: cur.equipped,
          weapons: cur.weapons,
        });
        try {
          writeSealed(LOADOUT_KEY, merged);
        } catch {
          /* ignore */
        }
        return merged;
      });
      if (Number.isFinite(next)) setBalance(next);
      else void economyRef.current.getBalance().then(balanceFor(), () => {});
    },
    [loadout, persistLoadout, balanceFor],
  );

  const equippedIn = useCallback(
    (cat: StoreCategory) => loadout.equipped[cat],
    [loadout],
  );

  // The adapter's message signer, reachable from a callback made once.
  const signMessageRef = useRef(wallet.signMessage);
  signMessageRef.current = wallet.signMessage;
  const adapterKeyRef = useRef(adapterKey);
  adapterKeyRef.current = adapterKey;

  /**
   * Lock the rat in: saved here under the wallet at once, and — on the chain
   * build with a database — registered under the wallet with one message
   * signature, so it is the same rat on the next device. A declined or
   * failed registration keeps the local rat; it is logged, not fatal, and
   * the next lock-in tries again.
   */
  const lockCharacter = useCallback((c: Character) => {
    const locked: Character = { ...c, lockedAt: Date.now() };
    setCharacter(locked);
    try {
      localStorage.setItem(scopedKey(CHAR_KEY), JSON.stringify(locked));
    } catch {
      /* ignore */
    }
    const key = adapterKeyRef.current;
    const sign = signMessageRef.current;
    if (DB_ENABLED && key && sign) {
      void saveProfile(key, locked, sign).catch((e) =>
        console.warn("[profile] not registered:", (e as Error).message),
      );
    }
  }, []);

  /**
   * The site offers a transaction recording this player's invite on chain
   * while it is not there yet: signed and sent in the background, never in
   * the player's way, and only for the inviter the player chose when they
   * claimed (remembered here), so the site cannot choose one for them.
   * Missed now, it is offered again with the invite stats.
   */
  const inviterKey = (w: PublicKey) => `ratpool.inviter:${w.toBase58()}`;
  const recordInvite = useCallback((record?: InviteRecord) => {
    const econ = economyRef.current;
    const key = adapterKeyRef.current;
    if (!record || !key || !(econ instanceof ChainEconomy)) return;
    let chosen: string | null = null;
    try {
      chosen = localStorage.getItem(inviterKey(key));
    } catch {
      /* unknown: not signed */
    }
    if (chosen !== record.referrer) return;
    void econ.recordReferral(record).catch((e) => console.warn("[invite] not recorded on chain yet:", (e as Error).message));
  }, []);

  const inviteInfo = useCallback(async (offset = 0) => {
    const key = adapterKeyRef.current;
    const sign = signMessageRef.current;
    if (!DB_ENABLED || !key || !sign) throw new Error("Sign in to invite friends.");
    const info = await fetchInvite(key, sign, offset);
    recordInvite(info.record);
    return info;
  }, [recordInvite]);

  const redeemInvite = useCallback(async (code: string) => {
    const key = adapterKeyRef.current;
    const sign = signMessageRef.current;
    if (!DB_ENABLED || !key || !sign) throw new Error("Sign in first.");
    const r = await claimInvite(key, code, sign);
    // Who the player chose, remembered: the only inviter the game will sign a record for.
    if (r.referrer) {
      try {
        localStorage.setItem(inviterKey(key), r.referrer);
      } catch {
        /* not remembered: the owner's carry-over records it instead */
      }
    }
    recordInvite(r.record);
  }, [recordInvite]);

  const claimTestUsdc = useCallback(async () => {
    const key = adapterKeyRef.current;
    const sign = signMessageRef.current;
    if (!key || !sign) throw new Error("Sign in first.");
    await claimFaucet(key.toBase58(), sign);
  }, []);

  const refreshBalance = useCallback(async () => {
    const put = balanceFor();
    put(await economyRef.current.getBalance());
  }, [balanceFor]);

  const deposit = useCallback(async (n: number) => {
    const put = balanceFor();
    put(await economyRef.current.deposit(n));
  }, [balanceFor]);

  const sendUsdc = useCallback(async (to: string, amount: number) => {
    const econ = economyRef.current;
    const put = balanceFor();
    if (!(econ instanceof ChainEconomy)) throw new Error("Sending is on the chain build only");
    let dest: PublicKey;
    try {
      dest = new PublicKey(to.trim());
    } catch {
      throw new Error("That is not a Solana address");
    }
    const sig = await econ.transfer(dest, amount);
    // Sent. The balance is read afterwards on its own: a read that failed used
    // to turn a send that went through into an error, and Send was pressed
    // again (review 2026-10-08).
    void econ.getBalance().then(put, () => {});
    return sig;
  }, [balanceFor]);

  const withdraw = useCallback(async (n: number) => {
    const put = balanceFor();
    put(await economyRef.current.withdraw(n));
  }, [balanceFor]);

  const selectTier = useCallback((t: PriceTier) => setSelectedTier(t), []);

  /**
   * Count a match against the guide rail.
   *
   * Called from the one place a stake is actually collected, so the counter
   * measures matches paid for rather than lobbies looked at. Written straight
   * through to storage inside the updater: a player who closes the tab on the
   * loading screen still played the match their money is in.
   */
  const recordTierPlay = useCallback((tierId: string) => {
    setTierPlays((p) => recordPlay(p, tierId));
  }, []);

  const beginMatch = useCallback((m: ActiveMatch) => {
    saveActiveMatch(m);
    setActiveMatch(m);
  }, []);

  // Deliberately writes straight through to storage without a re-render: this
  // fires a few times a second and nothing on screen depends on it.
  const matchRef = useRef<ActiveMatch | null>(activeMatch);
  matchRef.current = activeMatch;
  const updateMatchProgress = useCallback(
    (self: ActiveMatch["self"], rivals: ActiveMatch["rivals"]) => {
      const cur = matchRef.current;
      if (!cur) return;
      // Any frame of real play un-abandons the record. Rejoining a match you
      // had walked out of means taking control of a rat that was standing
      // there, and from that moment it is being played again — so the flag
      // clears itself here rather than in a resume path somebody has to
      // remember to write.
      const next: ActiveMatch = {
        ...cur,
        self: { ...cur.self, ...self },
        rivals,
        savedAt: Date.now(),
        abandonedAt: undefined,
      };
      matchRef.current = next;
      saveActiveMatch(next);
    },
    [],
  );

  /**
   * The arena has opened on this record: stamp it, and start the clock HERE.
   *
   * Returns the instant the match began so the caller measures from exactly the
   * same one. Setting endsAt from this moment is what makes every match the same
   * length however long its lobby took to fill — the clock used to run from the
   * moment the stake was placed, so a slow lobby ate the match.
   */
  const enterMatch = useCallback((lengthMs: number) => {
    const now = Date.now();
    const cur = matchRef.current;
    if (cur && cur.enteredAt == null) {
      const next: ActiveMatch = { ...cur, enteredAt: now, endsAt: now + lengthMs };
      matchRef.current = next;
      saveActiveMatch(next);
      setActiveMatch(next);
      return now;
    }
    return cur?.enteredAt ?? now;
  }, []);
  /**
   * Walked out of, but not over.
   *
   * The record stays exactly where it is — stake in the pool, clock still
   * running — and picks up the instant they left. Nothing is settled here
   * on purpose: settlement happens when the match's own clock expires, on
   * the same road a dropped connection already takes.
   */
  const abandonMatch = useCallback(() => {
    const cur = matchRef.current ?? loadActiveMatch();
    if (!cur) return;
    const next: ActiveMatch = { ...cur, abandonedAt: Date.now(), savedAt: Date.now() };
    matchRef.current = next;
    saveActiveMatch(next);
    setActiveMatch(next);
  }, []);

  const endActiveMatch = useCallback(() => {
    clearActiveMatch();
    matchRef.current = null;
    setActiveMatch(null);
  }, []);

  /**
   * The saved match forgotten, only if it is this one. Read from storage
   * first: a record saved this moment (a stake just approved) has not
   * reached state yet (tester session, 2026-10-18).
   */
  const forgetMatch = useCallback(
    (matchId: string | null | undefined) => {
      if (!matchId) return;
      const cur = loadActiveMatch() ?? matchRef.current;
      if (cur?.matchId === matchId) endActiveMatch();
    },
    [endActiveMatch],
  );

  const recordMatchRef = useRef<(e: MatchHistoryEntry, k: number) => void>(() => {});
  const awardSkullsRef = useRef<(rank: number, entry?: number, stakers?: number) => number>(() => 0);

  const settleAbandoned = useCallback(async () => {
    const m = matchRef.current ?? loadActiveMatch();
    if (!m) return;
    const owner = profileScope();
    let result: MatchResult;
    if (m.roomId) {
      // A room match: the server settled it at the end of the clock and
      // wrote the board. Nothing here may settle; the board is read back.
      const board = await fetchMatchBoard(m.matchId);
      if (!board) {
        // Called off and refunded, not paid: there will never be a board.
        // Said once, and the card lets the record go (ActiveMatchCard).
        const state = await fetchMatchState(m.matchId);
        if (state === "refunded" || state === "cancelled" || state === "closed") {
          const stake = await economyRef.current.stakeStatus?.(m.matchId);
          if (profileScope() !== owner) return;
          if (stake === "collected" || (state === "cancelled" && stake !== "refunded" && stake !== "none" && stake !== "dropped")) {
            throw new Error("Refund pending. Check this match again shortly.");
          }
          void economyRef.current.getBalance().then(balanceFor(), () => {});
          const message = stake === "dropped" || stake === "none" ? "Nothing was charged."
            : stake === "refunded" || (state === "refunded" && m.enteredAt != null) ? "Your stake is back."
            : state === "refunded" ? "All collected entries were refunded." : "Collection closed. Check your wallet history.";
          throw Object.assign(new Error(message), { refunded: true });
        }
        throw new Error("The room has not settled this match yet — check back in a minute.");
      }
      const me = publicKeyRef.current;
      // Saved while the stakes were collected, never entered, and not on the
      // board the match settled with: this player's stake was not taken. No
      // result and no loss for a match they were not in (review, 2026-10-13).
      if (m.enteredAt == null && me && !board.some((r) => r.wallet === me)) {
        throw Object.assign(new Error("You weren't in that match. Nothing was charged."), { refunded: true });
      }
      const players: RankedPlayer[] = board.map((r) => ({
        rank: r.rank,
        name: r.wallet === me ? m.self.name : r.name,
        isSelf: r.wallet === me,
        kills: 0,
        score: 0,
        payout: r.payout,
        wallet: r.wallet,
      }));
      const self = players.find((p) => p.isSelf) ?? { ...players[players.length - 1], isSelf: true, payout: 0 };
      const pool = m.receipt.tier.entry * board.length;
      result = { tier: m.receipt.tier, players, self, pool, fee: +(pool * PLATFORM_FEE).toFixed(6),
        skullsAwarded: board.find((r) => r.wallet === publicKeyRef.current)?.skulls };
    } else {
      const ranked = settleAbsentMatch(m);
      // The receipt's roster, not the record's player count — the record is
      // rewritten several times a second while the match runs, and the receipt is
      // written once when the money moved.
      result = await economyRef.current.settleMatch(m.receipt, ranked);
    }
    if (profileScope() !== owner) return;
    setLastResult(result);
    // Room totals are reconciled from the board by the history effect.
    if (!m.roomId && !result.draw) awardSkullsRef.current(result.self.rank, result.tier.entry, result.players.length);
    if (!result.draw) recordMatchRef.current(
      {
        id: `m_${Date.now().toString(36)}`,
        entry: result.tier.entry,
        won: result.self.payout > 0,
        delta: +(result.self.payout - result.tier.entry).toFixed(2),
      },
      result.self.kills,
    );
    // The match is over whatever the balance read says: a failed read used to
    // leave it standing as the active match (review 2026-10-08).
    void economyRef.current.getBalance().then(balanceFor(), () => {});
    clearActiveMatch();
    matchRef.current = null;
    setActiveMatch(null);
  }, [balanceFor]);

  /**
   * The walkthrough is shown once per machine, and never again.
   *
   * Not sealed like the balance and the loadout: there is nothing to gain by
   * forging it in either direction, and a player who wants to see the guide
   * again by clearing it should be able to.
   */
  const markGuideSeen = useCallback(() => {
    setGuideSeen(true);
    try {
      localStorage.setItem(GUIDE_KEY, "1");
    } catch {
      /* storage unavailable — they will be offered the guide again */
    }
  }, []);
  /** This version offered (or a newer one, from another device). */
  const noteTutorialOffer = useCallback((v: number) => {
    setTutorialOffer((n) => Math.max(n, v));
    try {
      if (v > (Number(localStorage.getItem(TUTORIAL_OFFER_KEY)) || 0)) localStorage.setItem(TUTORIAL_OFFER_KEY, String(v));
    } catch {
      /* storage unavailable: the account still carries it */
    }
  }, []);
  const markTutorialOffered = useCallback(() => noteTutorialOffer(TUTORIAL_VERSION), [noteTutorialOffer]);

  /**
   * Bank a finish.
   *
   * Written through to storage immediately rather than in an effect: the call
   * lands on the results screen, and a player who closes the tab on their own
   * podium must not lose the skulls they just earned.
   */
  const awardSkulls = useCallback((rank: number, entry = 0, stakers = 40) => {
    if (!Number.isFinite(rank) || rank < 1) return 0;
    const won = poolSkulls(rank, entry, stakers);
    setSkulls((s) => {
      const next = s + won;
      saveSkulls(next);
      return next;
    });
    return won;
  }, []);

  awardSkullsRef.current = awardSkulls;

  /**
   * Bank a finished match into the profile.
   *
   * Written through to storage inside the updaters, for the same reason skulls
   * are: this lands on the results screen, and a player who closes the tab
   * looking at their own board must not come back to a record that never
   * happened. The numbers are the player's own history now rather than a
   * mockup's — see EMPTY_STATS.
   */
  const recordMatch = useCallback((entry: MatchHistoryEntry, killsThisMatch: number) => {
    const next = [entry, ...historyRef.current].slice(0, 24);
    historyRef.current = next;
    writeSealed(HISTORY_KEY, next);
    setHistory(next);
    setStats((s) => {
      const matchesPlayed = s.matchesPlayed + 1;
      const wins = Math.round(s.winRate * s.matchesPlayed) + (entry.won ? 1 : 0);
      const next: PlayerStats = {
        kills: s.kills + Math.max(0, killsThisMatch),
        matchesPlayed,
        winRate: wins / matchesPlayed,
        // Earnings, not turnover: what came back beyond the stake. A match that
        // paid less than it cost adds nothing rather than adding its payout.
        totalEarnings: +(s.totalEarnings + Math.max(0, entry.delta)).toFixed(2),
      };
      writeSealed(STATS_KEY, next);
      return next;
    });
  }, []);

  const settleRecordedMatch = useCallback(
    (matchId: string, payout: number, opts: { refunded?: boolean } = {}) => {
      const old = historyRef.current.find((e) => e.matchId === matchId);
      if (!old) return;
      // A refund is the stake back: no win, nothing lost.
      const won = !opts.refunded && payout > 0;
      const delta = opts.refunded ? 0 : +(payout - old.entry).toFixed(2);
      if (old.won === won && old.delta === delta && !old.pending) return;
      // Corrected at once where the next answer looks, before any render.
      const corrected = historyRef.current.map((e) => (e.matchId === matchId ? { ...e, won, delta, pending: undefined } : e));
      historyRef.current = corrected;
      writeSealed(HISTORY_KEY, corrected);
      setHistory(corrected);
      setStats((s) => {
        const wins = Math.round(s.winRate * s.matchesPlayed) + (won ? 1 : 0) - (old.won ? 1 : 0);
        const next: PlayerStats = {
          ...s,
          winRate: s.matchesPlayed ? Math.min(1, Math.max(0, wins) / s.matchesPlayed) : 0,
          totalEarnings: +(s.totalEarnings - Math.max(0, old.delta) + Math.max(0, delta)).toFixed(2),
        };
        writeSealed(STATS_KEY, next);
        return next;
      });
    },
    [],
  );

  // Late payouts, wherever the player is. A match that ended before its
  // payout was known is recorded as the board stood (pending); the results
  // screen corrected it only while it stayed open, so a player who left it
  // kept a loss for a match they had won (review, 2026-10-12). Checked every
  // minute while signed in, for two days, at most five at a time.
  useEffect(() => {
    if (!publicKey || !DB_ENABLED) return;
    const due = history
      .filter((e) => e.pending && e.matchId && Date.now() - (parseInt(e.id.slice(2), 36) || 0) < 48 * 3600_000)
      .slice(0, 5);
    if (!due.length) return;
    const owner = profileScope();
    let live = true;
    const check = async () => {
      for (const e of due) {
        const board = await fetchMatchBoard(e.matchId!);
        if (!live || profileScope() !== owner) return;
        if (board) {
          const result = board.find((r) => r.wallet === publicKey);
          if (result) settleRecordedMatch(e.matchId!, result.payout);
          continue;
        }
        const state = await fetchMatchState(e.matchId!);
        if (!live || profileScope() !== owner) return;
        if (state === "refunded") settleRecordedMatch(e.matchId!, e.entry, { refunded: true });
      }
    };
    void check();
    const t = window.setInterval(() => void check(), 60_000);
    return () => {
      live = false;
      window.clearInterval(t);
    };
  }, [publicKey, history, settleRecordedMatch]);

  // ------------------------------------------------ one account, every device
  //
  // See state/accountSync.ts. On sign-in: read the saved account, merge it
  // with this device's, keep the merge here and save it back. After that,
  // every change is saved a moment after it happens — silently, with a
  // message signature from the player's own wallet.
  const settingsNow = useSettings();
  const PREFS_AT_KEY = "ratpool.prefsAt";
  const sync = useRef<{ last: AccountState | null; prefsAt: number; pushing: boolean }>({
    last: null,
    prefsAt: 0,
    pushing: false,
  });
  const [syncedFor, setSyncedFor] = useState<string | null>(null);
  const [accountSyncError, setAccountSyncError] = useState<string | null>(null);
  const [syncAttempt, setSyncAttempt] = useState(0);
  const retryAccountSync = useCallback(() => setSyncAttempt((n) => n + 1), []);
  const [saveAttempt, setSaveAttempt] = useState(0);
  // Nothing to read where there is no account database (a local demo build).
  const accountSynced = !DB_ENABLED || (!!publicKey && syncedFor === publicKey);

  const localAccount = useCallback(
    (): AccountState => ({
      v: 1,
      prefsAt: sync.current.prefsAt,
      settings: getSettings(),
      termsAt: termsAccepted ? termsRecord.acceptedAt : null,
      ...(termsAccepted ? { termsVersion: TERMS_VERSION } : {}),
      guideSeen,
      tutorialOffer,
      // As 0.4.8.1 reads it, so that app does not offer its walkthrough again.
      tutorialOffered: tutorialOffer >= 1,
      loadout,
      skulls,
      tierPlays,
      stats,
      history,
    }),
    [termsAccepted, termsRecord, guideSeen, tutorialOffer, loadout, skulls, tierPlays, stats, history],
  );
  const localAccountRef = useRef(localAccount);
  localAccountRef.current = localAccount;

  const setPrefsAt = useCallback((t: number) => {
    sync.current.prefsAt = t;
    try {
      localStorage.setItem(scopedKey(PREFS_AT_KEY), String(t));
    } catch {
      /* ignore */
    }
  }, []);

  /** Make this device hold `s`: state for the screens, storage for next time. */
  const applyAccount = useCallback(
    (s: AccountState) => {
      setPrefsAt(s.prefsAt);
      if (s.settings && JSON.stringify(s.settings) !== JSON.stringify(getSettings())) updateSettings(s.settings);
      // Only an acceptance of these terms: one of older ones asks again.
      if (s.termsAt != null && termsVersionOf(s) === TERMS_VERSION && !hasAcceptedTerms()) {
        setTermsRecord(restoreTerms(publicKeyRef.current, s.termsAt));
      }
      if (s.guideSeen) markGuideSeen();
      const offered = offeredVersion(s);
      if (offered > 0) noteTutorialOffer(offered);
      persistLoadout(s.loadout);
      // Paid skulls are independent of account preferences and sync only from the board.
      saveTierPlays(s.tierPlays);
      setTierPlays(s.tierPlays);
      writeSealed(STATS_KEY, s.stats);
      setStats(s.stats);
      writeSealed(HISTORY_KEY, s.history);
      historyRef.current = s.history;
      setHistory(s.history);
    },
    [persistLoadout, setPrefsAt, markGuideSeen, noteTutorialOffer],
  );

  // Sign-in (or a change of account): read, merge, keep.
  useEffect(() => {
    setSyncedFor(null);
    setAccountSyncError(null);
    let at = 0;
    try {
      at = Number(localStorage.getItem(scopedKey(PREFS_AT_KEY))) || 0;
    } catch {
      /* ignore */
    }
    sync.current = { last: null, prefsAt: at, pushing: false };
    if (!publicKey || !DB_ENABLED) return;
    let live = true;
    let timer: number | undefined;
    let busy = false;
    let complete = false;
    let failures = 0;
    const restore = async () => {
      if (!live || busy || complete) return;
      window.clearTimeout(timer);
      busy = true;
      try {
        const key = adapterKeyRef.current;
        const got = key?.toBase58() === publicKey ? await fetchAccount(key, signMessageRef.current) : undefined;
        if (!live || profileScope() !== publicKey) return;
        if (got !== undefined) {
          const local = { ...localAccountRef.current() };
          if (got && !isAccountState(got.state)) throw new Error("Invalid saved account");
          // Restore preferences immediately; a separate leaderboard read must
          // not delay the controls or the transaction history.
          if (got && isAccountState(got.state)) {
            const merged = mergeAccounts(local, got.state);
            if (!sameAccount(merged, local) || merged.prefsAt !== local.prefsAt) applyAccount(merged);
            sync.current.last = got.state;
          }
          complete = true;
          setAccountSyncError(null);
          setSyncedFor(publicKey);
          return;
        }
      } catch (error) {
        console.warn("[account] restore failed:", (error as Error).message);
      } finally {
        busy = false;
        if (live && !complete) {
          setAccountSyncError("Could not restore your account yet. Check your connection. Retrying automatically…");
          timer = window.setTimeout(() => void restore(), Math.min(20_000, 3000 * ++failures));
        }
      }
    };
    const online = () => void restore();
    window.addEventListener("online", online);
    void restore();
    return () => {
      live = false;
      window.clearTimeout(timer);
      window.removeEventListener("online", online);
    };
  }, [publicKey, applyAccount, syncAttempt]);

  // Replace the cached total, including downward corrections. One reader
  // per account prevents a slow refresh overwriting a newer result.
  useEffect(() => {
    if (!publicKey || !DB_ENABLED) return;
    let live = true;
    let busy = false;
    const reconcile = async () => {
      if (!live || busy || document.hidden) return;
      busy = true;
      try {
        const total = await fetchMySkulls(publicKey);
        if (!live || publicKey !== profileScope() || total === undefined || !Number.isSafeInteger(total) || total < 0) return;
        if (total !== localAccountRef.current().skulls) {
          saveSkulls(total);
          setSkulls(total);
        }
      } finally {
        busy = false;
      }
    };
    void reconcile();
    const timer = window.setInterval(reconcile, 60_000);
    window.addEventListener("online", reconcile);
    document.addEventListener("visibilitychange", reconcile);
    return () => {
      live = false;
      window.clearInterval(timer);
      window.removeEventListener("online", reconcile);
      document.removeEventListener("visibilitychange", reconcile);
    };
  }, [publicKey, history, syncedFor]);

  // Failed preference saves must retry even when the player changes nothing.
  useEffect(() => {
    const retry = () => setSaveAttempt((n) => n + 1);
    const timer = window.setInterval(retry, 20_000);
    window.addEventListener("online", retry);
    return () => { window.clearInterval(timer); window.removeEventListener("online", retry); };
  }, []);

  // Any change after that: save it, a moment later.
  useEffect(() => {
    if (!publicKey || syncedFor !== publicKey) return;
    const s = sync.current;
    const local = localAccount();
    if (s.last) {
      const prefsMoved =
        JSON.stringify(local.settings) !== JSON.stringify(s.last.settings) ||
        JSON.stringify(local.loadout.equipped) !== JSON.stringify(s.last.loadout.equipped) ||
        JSON.stringify(local.loadout.weapons) !== JSON.stringify(s.last.loadout.weapons);
      if (sameAccount(local, s.last) && local.prefsAt === s.last.prefsAt) return;
      if (prefsMoved && local.prefsAt <= s.last.prefsAt) setPrefsAt(Date.now());
    }
    const t = window.setTimeout(async () => {
      const key = adapterKeyRef.current;
      const sign = signMessageRef.current;
      if (!key || !sign || s.pushing || key.toBase58() !== publicKey) return;
      s.pushing = true;
      try {
        // Whatever another device saved since, merged in before saving over it.
        const got = await fetchAccount(key, sign);
        // Signed out, or into another account, while that was on its way:
        // applied now, this account's progress would land in the other's
        // storage (or the unscoped kind the next new account adopts).
        if (profileScope() !== publicKey || sync.current !== s) return;
        if (got === undefined) throw new Error("Could not read the latest saved account; will retry.");
        // Include choices made while the read was in flight.
        let next = localAccountRef.current();
        if (got && isAccountState(got.state)) {
          const merged = mergeAccounts(next, got.state);
          if (!sameAccount(merged, next)) applyAccount(merged);
          next = merged;
        }
        await saveAccount(key, next, sign);
        if (profileScope() === publicKey && sync.current === s) s.last = next;
      } catch (e) {
        console.warn("[account] not saved:", (e as Error).message);
      } finally {
        s.pushing = false;
      }
    }, 1500);
    return () => window.clearTimeout(t);
  }, [publicKey, syncedFor, localAccount, settingsNow, applyAccount, setPrefsAt, saveAttempt]);

  const value = useMemo<GameStore>(
    () => ({
      screen,
      go,
      walletConnected,
      publicKey,
      connectWallet,
      disconnectWallet,
      termsAccepted,
      acceptTerms,
      character,
      characterSettled,
      lockCharacter,
      inviteInfo,
      redeemInvite,
      claimTestUsdc,
      loadout,
      owns,
      buyItem,
      equipItem,
      equippedIn,
      selectWeapon,
      economy: economyRef.current,
      balance,
      balanceKnown,
      refreshBalance,
      deposit,
      withdraw,
      sendUsdc,
      room,
      joinRoom,
      leaveRoom,
      activeMatch,
      beginMatch,
      enterMatch,
      updateMatchProgress,
      endActiveMatch,
      forgetMatch,
      settleAbandoned,
      abandonMatch,
      matchMode,
      setMatchMode,
      guideSeen,
      markGuideSeen,
      tutorialOffered,
      markTutorialOffered,
      accountSynced,
      accountSyncError,
      retryAccountSync,
      selectedTier,
      selectTier,
      tierPlays,
      recordTierPlay,
      receipt,
      setReceipt,
      lastResult,
      setLastResult,
      skulls,
      awardSkulls,
      stats,
      history,
      recordMatch,
      settleRecordedMatch,
    }),
    [
      screen,
      go,
      walletConnected,
      publicKey,
      connectWallet,
      disconnectWallet,
      termsAccepted,
      acceptTerms,
      character,
      characterSettled,
      lockCharacter,
      inviteInfo,
      redeemInvite,
      claimTestUsdc,
      loadout,
      owns,
      buyItem,
      equipItem,
      equippedIn,
      selectWeapon,
      balance,
      balanceKnown,
      refreshBalance,
      deposit,
      withdraw,
      sendUsdc,
      room,
      joinRoom,
      leaveRoom,
      activeMatch,
      beginMatch,
      enterMatch,
      updateMatchProgress,
      endActiveMatch,
      forgetMatch,
      settleAbandoned,
      abandonMatch,
      matchMode,
      setMatchMode,
      guideSeen,
      markGuideSeen,
      tutorialOffered,
      markTutorialOffered,
      accountSynced,
      accountSyncError,
      retryAccountSync,
      selectedTier,
      selectTier,
      tierPlays,
      recordTierPlay,
      receipt,
      lastResult,
      skulls,
      awardSkulls,
      stats,
      history,
      recordMatch,
      settleRecordedMatch,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useGame(): GameStore {
  const v = useContext(Ctx);
  if (!v) throw new Error("useGame must be used within GameProvider");
  return v;
}
