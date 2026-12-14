import { useEffect, useState } from "react";
import { useGame } from "@/state/store";
import { Backdrop } from "@/ui/Backdrop";
import { Panel, StoneButton } from "@/ui/widgets";
import { Icon } from "@/ui/icons";
import { sfx } from "@/audio/sfx";
import { PAID_RANKS } from "@/state/payout";
import { STAKE_WORD } from "@/chain/config";
import { IN_APP } from "@/native/appShell";

/**
 * The site's terms and privacy pages. In the app a plain link leaves for the
 * phone's browser (only /app-auth is the app's own); in a browser, a new tab.
 */
function Doc({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a href={href} target={IN_APP ? undefined : "_blank"} rel="noopener" style={{ color: "var(--bone)", textUnderlineOffset: 3 }}>
      {children}
    </a>
  );
}

/**
 * The gate between connecting a wallet and seeing a pool.
 *
 * It is deliberately the plainest screen in the game. Everywhere else RatPool
 * is stone plates and blood splatter; here the job is to be read, and anything
 * that makes this look like part of the entertainment works against the one
 * thing it is for.
 *
 * The age, stake and transaction confirmations are each required.
 *
 *   * eighteen — the age at which wagering is lawful in most places that allow
 *     it at all. A tick box does not verify anybody's age and nothing here
 *     pretends it does; what it does is make the claim explicit rather than
 *     assumed, and record that it was asked.
 *   * responsibility — that entering a pool is their decision and the result is
 *     theirs too. Said in the same breath as the thing that makes it true:
 *     on settlement, finishing outside the paid places costs the entry.
 *     If nobody scores or gets a kill, every entry is refunded.
 *
 * The button stays disabled until all are ticked, and there is a way out that
 * disconnects rather than a dead end — somebody who cannot agree must be able
 * to leave without their wallet still attached to the app.
 */
export function AgeGate() {
  const { acceptTerms, disconnectWallet, go, termsAccepted } = useGame();
  const [age, setAge] = useState(false);

  // Accepted on another device: the account says so a moment after sign-in
  // (state/accountSync.ts), often after this screen has already opened on a
  // fresh install. Move on rather than ask a second time.
  useEffect(() => {
    if (termsAccepted) go("modeselect");
  }, [termsAccepted, go]);
  const [risk, setRisk] = useState(false);
  const [transactions, setTransactions] = useState(false);
  const ready = age && risk && transactions;

  const accept = () => {
    if (!ready) return;
    sfx.play("select");
    acceptTerms();
    go("modeselect");
  };

  const decline = async () => {
    sfx.play("click");
    await disconnectWallet();
    go("landing");
  };

  return (
    <Backdrop dim={0.66} badge={false} className="field-surface">
      <div
        className="fade-in"
        style={{
          position: "absolute",
          inset: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        <Panel className="age-gate" style={{ width: 640, maxHeight: "94%", padding: 0, overflowY: "auto" }}>
          <Panel header className="blood-splat" style={{ padding: "14px 0" }}>
            <div
              className="font-display"
              style={{ textAlign: "center", fontSize: "var(--text-title)", letterSpacing: 2 }}
            >
              Before You Play
            </div>
          </Panel>

          <div style={{ padding: "20px 26px 22px", display: "flex", flexDirection: "column", gap: 14 }}>
            <p style={{ margin: 0, fontSize: "var(--text-body)", lineHeight: 1.6, color: "var(--bone-dim)" }}>
              {STAKE_WORD.charAt(0).toUpperCase() + STAKE_WORD.slice(1)} stakes. 2–40 players. Up to {PAID_RANKS} share 90% of the pot. If everyone ends with zero points and zero kills, all entries are refunded.
            </p>

            <Check checked={age} onChange={setAge}>
              I am <b>18 or older</b> and may legally play where I live.
            </Check>

            <Check checked={risk} onChange={setRisk}>
              I can lose my stake. <b>Quitting does not trigger a refund.</b> I will only risk what I can afford to lose.
            </Check>

            <Check checked={transactions} onChange={setTransactions}>
              I allow RatPool to <b>collect the stake I approve</b> when the pool starts and process payouts or refunds when due. RatPool covers the network fees.
            </Check>

            <p style={{ margin: 0, fontSize: "var(--text-caption)", lineHeight: 1.55, color: "var(--bone-dim)" }}>
              Free Play is always open. Entering accepts our <Doc href="https://www.ratpool.example/terms/">Terms</Doc> and{" "}
              <Doc href="https://www.ratpool.example/privacy/">Privacy Policy</Doc>.
            </p>

            <div style={{ display: "flex", gap: 12, marginTop: 2 }}>
              <StoneButton onClick={decline} style={{ fontSize: "var(--text-body)", padding: "12px 20px" }}>
                Not Now
              </StoneButton>
              <StoneButton
                variant="primary"
                onClick={accept}
                disabled={!ready}
                style={{ flex: 1, fontSize: "var(--text-label)", padding: "12px 0", opacity: ready ? 1 : 0.45 }}
              >
                Agree &amp; Enter RatPool
              </StoneButton>
            </div>
          </div>
        </Panel>
      </div>
    </Backdrop>
  );
}

/** A tick box big enough for a thumb, with the whole line as its target. */
function Check({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (v: boolean) => void;
  children: React.ReactNode;
}) {
  return (
    <button
      // .reads, because this is a button only in the sense that you tap it.
      // Without it .btn casts the sentence in Anton and forces it uppercase.
      className="btn reads"
      role="checkbox"
      aria-checked={checked}
      onClick={() => {
        sfx.play("click");
        onChange(!checked);
      }}
      style={{
        display: "flex",
        alignItems: "flex-start",
        gap: 12,
        padding: "11px 14px",
        textAlign: "left",
        fontSize: "var(--text-caption)",
        lineHeight: 1.5,
        fontWeight: 400,
        ["--key" as string]: checked ? "var(--gold-bright)" : undefined,
      }}
    >
      <span
        style={{
          flex: "none",
          width: 22,
          height: 22,
          marginTop: 1,
          borderRadius: 5,
          border: "2px solid var(--stone-edge)",
          background: checked ? "var(--gold-deep)" : "rgba(0,0,0,0.35)",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
        }}
      >
        {checked && <Icon name="check" size={14} />}
      </span>
      <span style={{ color: "var(--bone)" }}>{children}</span>
    </button>
  );
}
