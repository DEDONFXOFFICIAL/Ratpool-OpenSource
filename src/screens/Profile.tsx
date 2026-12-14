import { useEffect, useMemo, useState } from "react";
import { useGame } from "@/state/store";
import { Backdrop } from "@/ui/Backdrop";
import { Panel, StoneButton, Coin, ScreenHeader, Balance, ScrollArea } from "@/ui/widgets";
import { RatPortrait } from "@/ui/RatPortrait";
import { defaultTraits, BODY_FRAMES, FUR_COLORS, EYE_COLORS } from "@/state/traits";
import { figureLoadout } from "@/economy/catalog";
import { PRICE_TIERS } from "@/state/types";
import { Icon } from "@/ui/icons";
import { ActiveMatchCard } from "@/ui/ActiveMatchCard";
import { WeaponLoadout } from "@/ui/WeaponLoadout";
import { Sheet } from "@/ui/Sheet";
import { DepositSheet } from "@/ui/DepositSheet";
import { WalletTransferMethods, type WalletTransferMethod } from "@/ui/WalletTransferMethods";
import { InviteSheet } from "@/ui/InviteSheet";
import { Collection } from "./Collection";
import { music } from "@/audio/music";
import { sfx } from "@/audio/sfx";
import { CLUSTER, ESCROW_LIVE, USDC } from "@/chain/config";
import { FAUCET_AVAILABLE, FAUCET_CLAIM } from "@/chain/faucet";
import { DB_ENABLED } from "@/chain/db";
import { activityConnection, activityLabel, cachedActivity, refreshActivity, type Activity } from "@/state/activity";
import { PublicKey } from "@solana/web3.js";


/**
 * Profile — the player's own page: the rat they built, what it is carrying,
 * what they have staked and how it has gone.
 *
 * The badge here is deliberately small and pinned in the header row rather than
 * floated over the layout; at its old size it sat on top of the match list.
 */
export function Profile() {
  const { balance, balanceKnown, deposit, withdraw, sendUsdc, stats, history, character, go, publicKey, refreshBalance, loadout, skulls, claimTestUsdc } =
    useGame();
  const [amt, setAmt] = useState(50);
  const [moneyError, setMoneyError] = useState<string | null>(null);
  const [claiming, setClaiming] = useState(false);
  const [showcase, setShowcase] = useState(false);
  // The wallet's own sheets: the address to receive at, the form to send from.
  const [sheet, setSheet] = useState<"deposit" | "withdraw" | "invite" | null>(null);
  const [copyFeedback, setCopyFeedback] = useState<{ address: string; ok: boolean } | null>(null);
  const copied = copyFeedback?.address === publicKey && copyFeedback.ok;
  const copyFailed = copyFeedback?.address === publicKey && !copyFeedback.ok;
  const copyAddress = async () => {
    if (!publicKey) return;
    setCopyFeedback(null);
    try {
      await navigator.clipboard.writeText(publicKey);
      const result = { address: publicKey, ok: true };
      setCopyFeedback(result);
      sfx.play("select");
      window.setTimeout(() => setCopyFeedback(current => current === result ? null : current), 1600);
    } catch {
      setCopyFeedback({ address: publicKey, ok: false });
      if (sheet !== "deposit") setMoneyError("Open Deposit and choose From Crypto to copy the address manually.");
    }
  };

  // On chain there is no house balance to top up or draw down: the USDC in
  // the corner is the wallet's own. What a devnet tester needs instead is a
  // way to get some, so the two mock-era buttons become one faucet button.
  const onChain = ESCROW_LIVE && !!publicKey;

  const claim = async () => {
    if (!publicKey || claiming) return;
    setMoneyError(null);
    setClaiming(true);
    try {
      await claimTestUsdc();
      sfx.play("select");
      await refreshBalance();
    } catch (e) {
      setMoneyError((e as Error).message);
      sfx.play("lose");
    } finally {
      setClaiming(false);
    }
  };

  /**
   * Move money, and say so when it will not move.
   *
   * Withdrawing more than the balance used to be silently clamped to zero:
   * the button reported success, the balance emptied, and nothing said what
   * had happened. It refuses now — which means these calls reject, and an
   * unhandled rejection is a button that does nothing at all. So the refusal
   * is caught here and shown, because "you cannot withdraw more than your
   * balance" is the entire point of refusing.
   */
  const move = async (fn: (n: number) => Promise<void>) => {
    setMoneyError(null);
    try {
      await fn(amt);
    } catch (e) {
      setMoneyError((e as Error).message);
      sfx.play("lose");
    }
  };

  useEffect(() => {
    music.play("menu");
    void refreshBalance();
  }, [refreshBalance]);

  const traits = character?.traits ?? defaultTraits();

  const look = useMemo(() => {
    const name = (list: { label: string; value: string }[], v: string) =>
      list.find((o) => o.value === v)?.label ?? "—";
    return {
      frame: name(BODY_FRAMES, traits.bodyFrame),
      fur: name(FUR_COLORS, traits.furColor),
      eyes: name(EYE_COLORS, traits.eyeColor),
    };
  }, [traits]);

  // One History (owner, 2026-10-06): the matches this device played, and
  // everything the chain says moved in or out of the player's USDC account
  // (src/state/activity.ts). What was read before shows at once; the new is
  // fetched now and again whenever the balance changes.
  const [chain, setChain] = useState<Activity[]>(() => (publicKey && USDC ? cachedActivity(publicKey, USDC) : []));
  const [activityState, setActivityState] = useState<"loading" | "ready" | "error">("loading");
  useEffect(() => {
    if (!ESCROW_LIVE || !publicKey || !USDC) { setChain([]); setActivityState("ready"); return; }
    setChain(cachedActivity(publicKey, USDC));
    setActivityState("loading");
    let live = true;
    let pending = false;
    const refresh = async () => {
      if (!live || pending) return;
      pending = true;
      try {
        const rows = await refreshActivity(activityConnection(), new PublicKey(publicKey), new PublicKey(USDC as string));
        if (live) {
          setChain(rows);
          setActivityState("ready");
        }
      } catch {
        if (live) setActivityState("error");
      } finally { pending = false; }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 20_000);
    const online = () => void refresh();
    window.addEventListener("online", online);
    return () => {
      live = false;
      window.clearInterval(timer);
      window.removeEventListener("online", online);
    };
  }, [publicKey, balance]);
  const timeline = useMemo(() => {
    const at = (id: string) => parseInt(id.slice(2), 36) || 0;
    const pool = (a: Activity) => a.kind === "stake" || a.kind === "payout";
    // A match played here shows as one row, and its stake and payout on chain
    // fold into it. A match recorded before its id was kept is matched to its
    // stake by amount and time; one that cannot be matched stays as it is.
    // Ids already on a record are never handed to an older one.
    const claimed = new Set<string>(history.map((h) => h.matchId).filter((m): m is string => !!m));
    const idFor = (h: (typeof history)[number]): string | undefined => {
      if (h.matchId) return h.matchId;
      const t = at(h.id);
      const stake = chain.find(
        (a) => a.kind === "stake" && a.match && !claimed.has(a.match) && Math.abs(a.amount + h.entry) < 1e-6 && a.at <= t + 120_000 && a.at >= t - 20 * 60_000,
      );
      if (stake?.match) claimed.add(stake.match);
      return stake?.match;
    };
    const matches = history.map((h) => {
      const match = idFor(h);
      // What the chain says the match came to, once it has said it: a payout
      // that landed after the result screen corrects the row (review 2026-10-06).
      const moved = match ? chain.filter((a) => pool(a) && a.match === match) : [];
      const settled = moved.some((a) => a.kind === "payout") || (moved.length > 0 && !h.won);
      // A payout read before its stake: the entry still came out of the balance.
      const staked = moved.some((a) => a.kind === "stake");
      const delta = settled ? +(moved.reduce((n, a) => n + a.amount, 0) - (staked ? 0 : h.entry)).toFixed(4) : h.delta;
      const won = settled ? moved.some((a) => a.kind === "payout") : h.won;
      return { match, h: { ...h, delta, won } };
    });
    const folded = new Set(matches.map((m) => m.match).filter(Boolean));
    const rows = [
      ...matches.map(({ h }) => ({ kind: "match" as const, t: at(h.id), key: h.id, h })),
      ...chain.filter((a) => !(pool(a) && a.match && folded.has(a.match))).map((a) => ({ kind: "chain" as const, t: a.at, key: a.id, a })),
    ];
    return rows.sort((a, b) => b.t - a.t);
  }, [history, chain]);

  // How this player's staking actually breaks down, straight from the ledger.
  const stakes = useMemo(() => {
    return PRICE_TIERS.map((t) => {
      const rows = history.filter((h) => h.entry === t.entry);
      const net = rows.reduce((a, h) => a + h.delta, 0);
      return { tier: t, played: rows.length, net: +net.toFixed(2) };
    }).filter((s) => s.played > 0);
  }, [history]);

  return (
    <Backdrop dim={0.55} badge={false} className="field-surface">
      <div className="screen fade-in">
        {/* header row — shared with every other screen, crest in the flow at the
            far right so it cannot cover a thing */}
        <ScreenHeader
          title="Profile"
          onBack={() => go("hub")}
          right={<Balance amount={balanceKnown ? balance : null} />}
        />

        <ActiveMatchCard compact />

        <div style={{ flex: 1, display: "grid", gridTemplateColumns: "252px 1fr 290px", gap: 14, minHeight: 0 }}>
          {/* left: the rat itself, alive */}
          <div style={{ display: "flex", flexDirection: "column", gap: 10, minHeight: 0 }}>
            <Panel style={{ padding: 8, display: "flex", justifyContent: "center" }}>
              <RatPortrait traits={traits} width={198} animated {...figureLoadout(loadout)} />
            </Panel>
            <Panel style={{ padding: "9px 12px", textAlign: "center" }}>
              <div className="font-display" style={{ fontSize: "var(--text-label)" }}>
                {character?.displayName ?? "Unnamed Rat"}
              </div>
              <div style={{ fontSize: "var(--text-caption)", color: "var(--bone-dim)", marginTop: 2 }}>
                {publicKey ? `${publicKey.slice(0, 4)}…${publicKey.slice(-4)}` : "not connected"}
              </div>
              <div style={{ fontSize: "var(--text-caption)", color: "var(--gold-bright)", marginTop: 5 }}>
                {look.frame}, {look.fur}, {look.eyes} eyes
              </div>
              {/* Only the public address belongs in the sharing controls. */}
              {onChain ? (
                <div style={{ display: "flex", gap: 6, marginTop: 8, justifyContent: "center" }}>
                  <StoneButton onClick={copyAddress} style={{ fontSize: "var(--text-caption)", padding: "5px 10px" }}>
                    {copied ? "Copied" : "Copy address"}
                  </StoneButton>
                </div>
              ) : null}
              {/* Invites live here, behind one button, and nowhere else: not
                  in the lobby, the arena or the menus (owner, 2026-09-29). */}
              {onChain && DB_ENABLED ? (
                <StoneButton variant="gold" onClick={() => setSheet("invite")} style={{ fontSize: "var(--text-caption)", padding: "5px 10px", marginTop: 6 }}>
                  Invite friends
                </StoneButton>
              ) : null}
            </Panel>
          </div>

          {/* centre: money, loadout, stats */}
          <ScrollArea style={{ display: "flex", flexDirection: "column", gap: 11, minHeight: 0 }}>
            <Panel className="gold-frame" style={{ padding: "12px 16px", display: "flex", alignItems: "center", gap: 12 }}>
              <Coin size={28} />
              <div>
                <div style={{ fontSize: "var(--text-caption)", color: "var(--bone-dim)" }}>Balance</div>
                <div className="font-display" style={{ fontSize: "var(--text-heading)" }}>
                  {balanceKnown ? balance.toFixed(2) : "–"}{" "}
                  <span style={{ fontSize: "var(--text-body)", color: "var(--gold-bright)" }}>USDC</span>
                </div>
              </div>
              <div style={{ marginLeft: "auto", display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
                {onChain ? (
                  <>
                    {FAUCET_AVAILABLE ? (
                      <StoneButton
                        variant="gold"
                        onClick={claim}
                        disabled={claiming}
                        style={{ fontSize: "var(--text-caption)", padding: "8px 13px" }}
                      >
                        {claiming ? "Claiming…" : `Claim ${FAUCET_CLAIM} test USDC`}
                      </StoneButton>
                    ) : null}
                    <StoneButton onClick={() => {
                      setCopyFeedback(null);
                      setSheet("deposit");
                    }} style={{ fontSize: "var(--text-caption)", padding: "8px 13px" }}>
                      Deposit
                    </StoneButton>
                    <StoneButton onClick={() => setSheet("withdraw")} style={{ fontSize: "var(--text-caption)", padding: "8px 13px" }}>
                      Withdraw
                    </StoneButton>
                  </>
                ) : (
                  <>
                    <StoneButton variant="gold" onClick={() => move(deposit)} style={{ fontSize: "var(--text-caption)", padding: "8px 13px" }}>
                      Deposit
                    </StoneButton>
                    <StoneButton onClick={() => move(withdraw)} style={{ fontSize: "var(--text-caption)", padding: "8px 13px" }}>
                      Withdraw
                    </StoneButton>
                  </>
                )}
              </div>
            </Panel>

            {/* The amount had a cast plate of its own, sitting directly under the
                plate holding the two buttons it feeds. Two frames, one job: you
                set a number here and spend it there, and nothing about that is
                two separate objects. Pulled up tight against the balance card so
                it reads as the bottom of it. */}
            {onChain ? null : (
            <Panel style={{ padding: "8px 13px", display: "flex", alignItems: "center", gap: 10, marginTop: -4 }}>
              <span style={{ fontSize: "var(--text-caption)", color: "var(--bone-dim)" }}>Amount</span>
              <input
                type="range"
                min={5}
                max={500}
                step={5}
                value={amt}
                onChange={(e) => setAmt(Number(e.target.value))}
                style={{ flex: 1, accentColor: "var(--gold)" }}
              />
              <span
                className="font-display"
                style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 5, width: 78 }}
              >
                <Coin size={13} />
                {amt}
              </span>
            </Panel>
            )}

            {moneyError && (
              <div style={{ fontSize: "var(--text-caption)", color: "var(--loss)", padding: "0 4px" }}>{moneyError}</div>
            )}

            {/* what this rat carries into the arena */}
            <Panel style={{ padding: "10px 13px" }}>
              <div style={{ display: "flex", alignItems: "center", marginBottom: 7 }}>
                <span className="font-display" style={{ fontSize: "var(--text-body)" }}>
                  Arsenal
                </span>
                <StoneButton
                  variant="gold"
                  onClick={() => {
                    sfx.play("select");
                    setShowcase(true);
                  }}
                  style={{ marginLeft: "auto", fontSize: "var(--text-caption)", padding: "5px 11px" }}
                >
                  Collection
                </StoneButton>
                <StoneButton
                  onClick={() => go("store")}
                  style={{ marginLeft: 6, fontSize: "var(--text-caption)", padding: "5px 11px" }}
                >
                  Store
                </StoneButton>
              </div>
              <WeaponLoadout />
            </Panel>

            {/* One plate, five readings — not five plates.

                Each of these numbers used to sit on its own cast stone card, the
                same weight of frame the balance gets, and the loadout, and the
                match history. Five more of them turned the middle column into a
                stack of identical boxes with nothing to say which mattered, and
                spent about 150px of height on five short numbers. A record card
                is one object with rules ruled across it, which is what a record
                card has always been. Skulls lead because they are the only
                figure here the player carries between matches regardless of how
                they placed. */}
            <Panel style={{ padding: "4px 2px" }}>
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "repeat(auto-fit, minmax(104px, 1fr))",
                }}
              >
                <Stat label="Skulls" value={skulls.toLocaleString()} />
                <Stat label="Kills" value={stats.kills.toLocaleString()} />
                <Stat label="Played" value={stats.matchesPlayed.toLocaleString()} />
                <Stat label="Win Rate" value={`${Math.round(stats.winRate * 100)}%`} />
                <Stat
                  label="Earned"
                  value={stats.totalEarnings.toLocaleString()}
                  unit="USDC"
                />
              </div>
            </Panel>

            {/* stakes, broken down by pool */}
            <Panel style={{ padding: "10px 13px" }}>
              <div className="font-display" style={{ fontSize: "var(--text-body)", marginBottom: 7 }}>
                Stakes by Pool
              </div>
              {stakes.length === 0 && (
                <div style={{ fontSize: "var(--text-caption)", color: "var(--bone-dim)" }}>No matches staked yet.</div>
              )}
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                {stakes.map((s) => (
                  <div
                    key={s.tier.id}
                    style={{ display: "flex", alignItems: "center", gap: 10, fontSize: "var(--text-caption)" }}
                  >
                    <span
                      className="font-display"
                      style={{ width: 58, display: "flex", alignItems: "center", gap: 4 }}
                    >
                      <Coin size={12} />
                      {s.tier.label}
                    </span>
                    <span style={{ color: "var(--bone-dim)", width: 78 }}>{s.played} played</span>
                    <div
                      style={{
                        flex: 1,
                        height: 8,
                        background: "var(--surface-inset)",
                        borderRadius: 5,
                        overflow: "hidden",
                        border: "1px solid var(--stone-edge)",
                      }}
                    >
                      <div
                        style={{
                          height: "100%",
                          width: `${Math.min(100, (s.played / Math.max(1, history.length)) * 100)}%`,
                          background: "linear-gradient(90deg,var(--blood-bright),var(--gold))",
                        }}
                      />
                    </div>
                    <span
                      style={{ width: 82, textAlign: "right", color: s.net >= 0 ? "var(--win)" : "var(--loss)" }}
                    >
                      {s.net >= 0 ? "+" : ""}
                      {s.net} USDC
                    </span>
                  </div>
                ))}
              </div>
            </Panel>

            <StoneButton
              variant="primary"
              splat
              onClick={() => go("lobby")}
              className="profile-start-game"
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 8 }}>
                <Icon name="play" size={17} /> Start Game
              </span>
            </StoneButton>
          </ScrollArea>

          {/* right: match history */}
          <Panel style={{ padding: 0, display: "flex", flexDirection: "column", overflow: "hidden", minHeight: 0 }}>
            <div
              className="font-display"
              style={{ padding: "9px 13px", borderBottom: "1px solid var(--stone-edge)", fontSize: "var(--text-body)" }}
            >
              History
            </div>
            <ScrollArea
              style={{ flex: 1, padding: 9, display: "flex", flexDirection: "column", gap: 6 }}
            >
              {activityState !== "ready" && <div className="ui-state" role="status">
                {activityState === "loading" ? "Loading transaction history…" : "Could not load transaction history. Retrying automatically…"}
              </div>}
              {timeline.length === 0 && activityState === "ready" && <div className="ui-state" role="status">Nothing yet.</div>}
              {timeline.map((row) => row.kind === "chain" ? (
                <div
                  key={row.key}
                  className="panel"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "7px 11px",
                    fontSize: "var(--text-caption)",
                  }}
                >
                  <span>{activityLabel(row.a)}</span>
                  <span style={{ color: row.a.amount >= 0 ? "var(--win)" : "var(--loss)" }}>
                    {row.a.amount >= 0 ? `+${+row.a.amount.toFixed(4)}` : +row.a.amount.toFixed(4)}
                  </span>
                </div>
              ) : (
                <div
                  key={row.key}
                  className="panel"
                  style={{
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "7px 11px",
                    fontSize: "var(--text-caption)",
                  }}
                >
                  <span>{row.h.entry} USDC</span>
                  <span style={{ fontWeight: 700, color: row.h.won ? "var(--win)" : "var(--loss)" }}>
                    {row.h.won ? "WIN" : "LOSS"}
                  </span>
                  <span style={{ color: row.h.delta >= 0 ? "var(--win)" : "var(--loss)" }}>
                    {row.h.delta >= 0 ? `+${row.h.delta}` : row.h.delta}
                  </span>
                </div>
              ))}
            </ScrollArea>
          </Panel>
        </div>
      </div>

      {sheet === "deposit" && publicKey ? (
        <DepositSheet key={publicKey} address={publicKey} copied={copied} copyFailed={copyFailed} onCopy={copyAddress} onClose={() => setSheet(null)} />
      ) : null}

      {sheet === "withdraw" && publicKey ? (
        <WithdrawSheet key={publicKey} balance={balance} send={sendUsdc} onClose={() => setSheet(null)} />
      ) : null}

      {sheet === "invite" ? <InviteSheet onClose={() => setSheet(null)} /> : null}

      {showcase && <Collection onClose={() => setShowcase(false)} />}
    </Backdrop>
  );
}

/**
 * USDC out. An address, an amount, one button — and the platform pays the
 * fee, so the wallet needs no SOL for this either (api/wallet/transfer.ts).
 */
function WithdrawSheet({
  balance,
  send,
  onClose,
}: {
  balance: number;
  send: (to: string, amount: number) => Promise<string>;
  onClose: () => void;
}) {
  const [method, setMethod] = useState<WalletTransferMethod>("bank");
  const [to, setTo] = useState("");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const n = Number(amount);
  const ok = to.trim().length >= 32 && Number.isFinite(n) && n > 0 && n <= balance;

  const go = async () => {
    if (!ok || busy) return;
    setBusy(true);
    setError(null);
    try {
      const sig = await send(to, n);
      setSent(sig);
      sfx.play("select");
    } catch (e) {
      setError((e as Error).message);
      sfx.play("lose");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Sheet title="Withdraw" onClose={onClose} width={580}>
      {!sent && <WalletTransferMethods direction="withdraw" method={method} onChange={setMethod} disabled={busy} />}
      {sent ? (
        <>
          <div className="font-display" style={{ fontSize: "var(--text-label)", textAlign: "center" }}>
            Sent {n} USDC
          </div>
          <div style={{ fontSize: "var(--text-caption)", color: "var(--bone-dim)", textAlign: "center", wordBreak: "break-all" }}>
            {sent.slice(0, 8)}…{sent.slice(-8)}
          </div>
          <StoneButton variant="gold" onClick={onClose} style={{ fontSize: "var(--text-body)", padding: "10px 16px" }}>
            Done
          </StoneButton>
        </>
      ) : method === "bank" ? (
        <section className="wallet-transfer-details" aria-label="Bank withdrawal preview">
          <h3 className="font-display">Bank transfer with PAJ</h3>
          <p>Cash out USDC to your local bank.</p>
          <ol className="wallet-transfer-steps">
            <li>Verify with PAJ</li>
            <li>Choose your bank account</li>
            <li>Confirm payout</li>
          </ol>
          <p className="wallet-transfer-status">Preview only. Bank withdrawals are unavailable.</p>
        </section>
      ) : (
        <section className="wallet-transfer-details" aria-label="Crypto withdrawal">
          <h3 className="font-display">Send USDC to a Solana wallet</h3>
          {CLUSTER !== "mainnet-beta" && <p>RatPool test USDC on {CLUSTER}.</p>}
          <input
            className="field"
            value={to}
            onChange={(e) => setTo(e.target.value)}
            aria-label="Solana address"
            placeholder="Solana address"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            style={{ fontSize: "var(--text-body)", padding: "10px 12px", fontFamily: "ui-monospace, Menlo, Consolas, monospace" }}
          />
          <div className="withdraw-amount">
            <input
              className="field"
              value={amount}
              onChange={(e) => setAmount(e.target.value.replace(/[^\d.]/g, ""))}
              aria-label="Amount in USDC"
              placeholder="Amount"
              inputMode="decimal"
              style={{ fontSize: "var(--text-body)", padding: "10px 12px", minWidth: 0 }}
            />
            <StoneButton onClick={() => setAmount(String(balance))} style={{ fontSize: "var(--text-caption)", padding: "8px 11px" }}>
              Max {balance.toFixed(2)}
            </StoneButton>
          </div>
          {error ? <div style={{ fontSize: "var(--text-caption)", color: "var(--loss)" }}>{error}</div> : null}
          <StoneButton variant="gold" onClick={go} disabled={!ok || busy} style={{ fontSize: "var(--text-body)", padding: "10px 16px" }}>
            {busy ? "Sending…" : "Send"}
          </StoneButton>
        </section>
      )}
    </Sheet>
  );
}

/**
 * One reading on the record card.
 *
 * A cell, not a card. The hairline down its left edge is what separates it
 * from the next one, and `.stat-cell:first-child` drops that rule so it never
 * runs along the plate's own rim. Enough to group five numbers without
 * spending a cast frame on each of them.
 */
function Stat({ label, value, unit }: { label: string; value: string; unit?: string }) {
  return (
    <div className="stat-cell" style={{ padding: "8px 14px" }}>
      <div style={{ fontSize: "var(--text-caption)", color: "var(--bone-dim)", letterSpacing: 0.4 }}>{label}</div>
      <div
        className="font-display"
        style={{
          fontSize: "var(--text-title)",
          color: "var(--gold-bright)",
          display: "flex",
          alignItems: "baseline",
          gap: 4,
          fontVariantNumeric: "tabular-nums",
        }}
      >
        {value}
        {unit ? <span style={{ fontSize: "var(--text-caption)", color: "var(--bone-dim)" }}>{unit}</span> : null}
      </div>
    </div>
  );
}
