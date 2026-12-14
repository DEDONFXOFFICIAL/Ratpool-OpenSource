import { useEffect, useMemo, useState } from "react";
import { useGame } from "@/state/store";
import { Backdrop } from "@/ui/Backdrop";
import { Panel, StoneButton, ScreenHeader, Balance, ScrollArea, UIState } from "@/ui/widgets";
import { CATALOG, CATEGORY_LABEL, CATEGORY_ORDER, selectedWeapons } from "@/economy/catalog";
import type { StoreCategory, StoreItem } from "@/state/types";
import { Icon } from "@/ui/icons";
import { ItemArt } from "@/ui/ItemArt";
import { sfx } from "@/audio/sfx";
import { music } from "@/audio/music";

/**
 * The store. Everything here is bought with real USDC out of the same balance
 * that stakes matches — there is no second currency and no loot box.
 *
 * One weapon, one vest, one pair of boots and one throwable are free and already
 * owned, so a player who never spends is still equipped for every pool.
 */
export function Store() {
  const { go, balance, balanceKnown, loadout, owns, buyItem, refreshBalance } = useGame();
  const [tab, setTab] = useState<StoreCategory>("weapon");
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  useEffect(() => {
    music.play("menu");
    // Read the balance fresh on arrival: minting or a match may have moved it
    // since the last screen, and a stale figure here reads as "you can't afford
    // this" for money the player actually has.
    void refreshBalance();
  }, [refreshBalance]);

  const items = useMemo(() => CATALOG.filter((i) => i.category === tab), [tab]);

  const onBuy = async (item: StoreItem) => {
    // One payment at a time: with a second under way, the first item's
    // button came back while its payment was still being made, and a tap
    // paid for it twice (review, 2026-10-12).
    if (busy) return;
    setError(null);
    if (balance < item.price) {
      setError("Not enough USDC. Top up in Profile.");
      sfx.play("lose");
      return;
    }
    setBusy(item.id);
    try {
      await buyItem(item);
      sfx.play("coin");
      setFlash(item.id);
      window.setTimeout(() => setFlash(null), 900);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Backdrop dim={0.56} badge={false} className="field-surface">
      <div className="screen fade-in">
        <ScreenHeader
          title="Store"
          onBack={() => go("hub")}
          right={<Balance amount={balanceKnown ? balance : null} />}
        />

        {/* category tabs */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
          {CATEGORY_ORDER.map((c) => (
            <StoneButton
              key={c}
              variant={c === tab ? "gold" : "stone"}
              aria-pressed={c === tab}
              onClick={() => {
                sfx.play("click");
                setTab(c);
                setError(null);
              }}
              style={{ fontSize: "var(--text-body)", padding: "8px 18px" }}
            >
              {CATEGORY_LABEL[c]}
            </StoneButton>
          ))}
          <div style={{ whiteSpace: "nowrap", flexShrink: 0, marginLeft: "auto", alignSelf: "center", fontSize: "var(--text-caption)", color: "var(--bone-dim)" }}>
            {loadout.owned.length} of {CATALOG.length} items owned
          </div>
        </div>

        <ScrollArea
          style={{
            flex: 1,
            display: "grid",
            gridTemplateColumns: "repeat(3, minmax(0, 1fr))",
            gap: 12,
            // `safe` matters: centred, a category with more rows than fit would
            // push its first row above the scroll origin and out of reach. safe
            // centring falls back to start the moment the grid overflows, so
            // short categories sit in the middle of the room and long ones
            // still scroll from the top.
            alignContent: "safe center",
            minHeight: 0,
            paddingRight: 4,
          }}
        >
          {items.map((item) => {
            const ownedItem = owns(item.id);
            const equipped = selectedWeapons(loadout).includes(item.id);
            return (
              <Panel
                key={item.id}
                className={`store-item ${equipped ? "store-item--equipped" : ""}`}
                style={{
                  minWidth: 0,
                  padding: 13,
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                  outline: flash === item.id ? "2px solid var(--win)" : "none",
                  transition: "outline 0.2s",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                  {/* The weapon's own art, the same file the rat carries into
                      the arena. A shop that illustrates its stock with generic
                      glyphs is a shop where you find out what you bought after
                      you have paid for it. */}
                  <ItemArt kind={item.weaponKind} height={40} maxWidth={96} className="store-item__art" />
                  <div style={{ minWidth: 0, flex: 1 }}>
                    <div className="font-display" style={{ fontSize: "var(--text-label)", lineHeight: 1.1, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {item.name}
                    </div>
                    <div style={{ fontSize: "var(--text-caption)", color: "var(--gold-bright)", whiteSpace: "nowrap" }}>
                      {/* Two decimals always. A ladder that reads 0.1, 0.45,
                          0.85, 1.2 looks like four different kinds of number;
                          money has a shape and prices should keep it. */}
                      {item.price === 0 ? "Included free" : `${item.price.toFixed(2)} USDC`}
                    </div>
                  </div>
                </div>

                <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  {/* Every card is a weapon now, so the bars mean the same
                      three things on all of them — the old label switching
                      existed only because boots and armour shared this card. */}
                  <StatBar label="Damage" value={item.stats.dmg} />
                  <StatBar label="Fire rate" value={item.stats.rof} />
                  <StatBar label="Range" value={item.stats.range} />
                </div>

                {ownedItem ? (
                  <StoneButton
                    variant={equipped ? "gold" : "stone"}
                    onClick={() => {
                      sfx.play("select");
                      go("profile");
                    }}
                    style={{ fontSize: "var(--text-body)", padding: "9px 8px", whiteSpace: "nowrap" }}
                  >
                    {equipped ? (
                      <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                        <Icon name="check" size={14} /> In loadout · Manage
                      </span>
                    ) : (
                      "Choose in Profile"
                    )}
                  </StoneButton>
                ) : (
                  <StoneButton
                    variant="primary"
                    disabled={busy !== null}
                    onClick={() => onBuy(item)}
                    style={{ fontSize: "var(--text-body)", padding: "9px 8px", whiteSpace: "nowrap" }}
                  >
                    {busy === item.id ? "Paying…" : `Buy, ${item.price.toFixed(2)} USDC`}
                  </StoneButton>
                )}
              </Panel>
            );
          })}
        </ScrollArea>

        <div style={{ minHeight: 20, marginTop: 6, textAlign: "center", fontSize: "var(--text-caption)" }}>
          {error && <UIState kind="error">{error}</UIState>}
        </div>
      </div>
    </Backdrop>
  );
}

function StatBar({ label, value }: { label: string; value: number }) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
      <span style={{ fontSize: "var(--text-caption)", letterSpacing: 1, width: "5em", flexShrink: 0, whiteSpace: "nowrap", color: "var(--bone-dim)" }}>{label}</span>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.max(0, Math.min(100, value))}
        style={{
          flex: 1,
          height: 6,
          background: "var(--surface-inset)",
          borderRadius: 4,
          overflow: "hidden",
          border: "1px solid var(--stone-edge)",
        }}
      >
        <div
          style={{
            height: "100%",
            width: `${Math.max(0, Math.min(100, value))}%`,
            background: "linear-gradient(90deg,var(--blood-bright),var(--gold))",
          }}
        />
      </div>
    </div>
  );
}
