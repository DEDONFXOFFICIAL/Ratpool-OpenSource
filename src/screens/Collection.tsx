import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useGame } from "@/state/store";
import { CATALOG, selectedWeapons } from "@/economy/catalog";
import { ItemArt } from "@/ui/ItemArt";
import { StoneButton } from "@/ui/widgets";
import { Icon } from "@/ui/icons";
import { sfx } from "@/audio/sfx";
import type { StoreItem } from "@/state/types";

/**
 * The collection: every weapon in the game on a lit plinth, the ones you own in
 * the light and the rest as silhouettes waiting to be earned.
 *
 * A showcase rather than a list, on the owner's ask: one piece at a time, big,
 * turning slowly under a spotlight, with the shelf of the whole set below it.
 * Opened from the profile. Swipe, the arrows, or the keyboard to browse; a tap
 * on a shelf case goes straight to that piece.
 */
export function Collection({ onClose, slot }: { onClose: () => void; slot?: 0 | 1 }) {
  const { loadout, selectWeapon, go } = useGame();
  const owned = (i: StoreItem) => loadout.owned.includes(i.id);
  const selected = selectedWeapons(loadout);
  const picking = slot !== undefined;
  const set = CATALOG.filter((i) => i.category === "weapon" && (!picking || owned(i)));
  const equipped = picking ? selected[slot] : loadout.equipped.weapon;
  const start = Math.max(0, set.findIndex((i) => equipped === i.id));
  const [at, setAt] = useState(start);
  const [dir, setDir] = useState(1);
  const touchX = useRef<number | null>(null);
  const piece = set[at] ?? set[0];
  const mine = owned(piece);
  const carried = selected.includes(piece.id);
  const count = set.filter(owned).length;
  const title = slot === 0 ? "Choose starting weapon" : slot === 1 ? "Choose backup weapon" : "Collection";
  const startingOnly = slot === 1 && selected.length === 1 && selected[0] === piece.id;

  const show = (i: number) => {
    const next = (i + set.length) % set.length;
    if (next === at) return;
    setDir(next > at ? 1 : -1);
    setAt(next);
    sfx.play("click");
  };

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") show(at + 1);
      if (e.key === "ArrowLeft") show(at - 1);
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });

  const view = (
    <div
      className="collection field-surface fade-in"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onTouchStart={(e) => (touchX.current = e.touches[0].clientX)}
      onTouchEnd={(e) => {
        if (touchX.current === null) return;
        const dx = e.changedTouches[0].clientX - touchX.current;
        touchX.current = null;
        if (Math.abs(dx) > 40) show(at + (dx < 0 ? 1 : -1));
      }}
    >
      <div className="collection__light" aria-hidden="true" />
      <div className="collection__dust" aria-hidden="true" />

      <header className="collection__head">
        <div>
          <div className="font-display collection__title">{title}</div>
          <div className="collection__count">
            {picking ? <><b>{count}</b> owned</> : <><b>{count}</b> / {set.length} collected</>}
          </div>
        </div>
        <StoneButton onClick={onClose} style={{ fontSize: "var(--text-caption)", padding: "8px 18px" }}>
          Close
        </StoneButton>
      </header>

      <div className="collection__stage">
        <div className="collection__info" key={`i${piece.id}`} style={{ ["--dir" as string]: dir }}>
          <div className={`collection__tag ${mine ? "is-owned" : ""}`}>{carried ? "Carried" : mine ? "Owned" : "Locked"}</div>
          <h2 className="font-display collection__name">{piece.name}</h2>
          <p className="collection__blurb">{piece.blurb}</p>
          <Meter label="Damage" v={piece.stats.dmg} />
          <Meter label="Fire rate" v={piece.stats.rof} />
          <Meter label="Range" v={piece.stats.range} />
          <div className="collection__actions">
            {picking ? (
              <>
                <StoneButton variant="gold" disabled={startingOnly} onClick={() => { selectWeapon(slot, piece.id); onClose(); }} style={{ padding: "10px 16px" }}>
                  {startingOnly ? "Equipped as starting weapon" : equipped === piece.id ? "Keep equipped" : "Equip weapon"}
                </StoneButton>
                {slot === 1 && selected[1] && <StoneButton onClick={() => { selectWeapon(1, ""); onClose(); }} style={{ padding: "10px 16px" }}>
                  Clear backup
                </StoneButton>}
              </>
            ) : mine ? (
              <>
                <StoneButton variant="gold" onClick={() => selectWeapon(0, piece.id)} style={{ padding: "10px 16px" }}>Use in slot 1</StoneButton>
                <StoneButton onClick={() => selectWeapon(1, piece.id)} style={{ padding: "10px 16px" }}>Use in slot 2</StoneButton>
              </>
            ) : (
              <StoneButton
                variant="gold"
                onClick={() => {
                  onClose();
                  go("store");
                }}
                style={{ padding: "10px 22px" }}
              >
                Get it · {piece.price.toFixed(2)} USDC
              </StoneButton>
            )}
          </div>
        </div>

        <div className="collection__plinth">
          <button className="collection__arrow" aria-label="Previous" onClick={() => show(at - 1)}>
            <span aria-hidden="true">‹</span>
          </button>
          <div className={`collection__piece ${mine ? "" : "is-locked"}`} key={`p${piece.id}`} style={{ ["--dir" as string]: dir }}>
            <ItemArt kind={piece.weaponKind} height={210} maxWidth={600} style={{ filter: "none" }} />
          </div>
          <div className="collection__pedestal" aria-hidden="true" />
          <button className="collection__arrow" aria-label="Next" onClick={() => show(at + 1)}>
            <span aria-hidden="true">›</span>
          </button>
        </div>
      </div>

      <div className="collection__shelf" role="tablist" aria-label="The set">
        {set.map((item, i) => (
          <button
            key={item.id}
            role="tab"
            aria-selected={i === at}
            aria-label={item.name}
            className={`collection__case ${owned(item) ? "" : "is-locked"} ${i === at ? "is-on" : ""}`}
            onClick={() => show(i)}
          >
            <ItemArt kind={item.weaponKind} height={30} maxWidth={96} style={{ filter: "none" }} />
            {!owned(item) && <Icon name="lock" size={12} className="collection__lock" />}
          </button>
        ))}
      </div>
    </div>
  );

  const stage = document.querySelector(".stage");
  return stage ? createPortal(view, stage) : view;
}

function Meter({ label, v }: { label: string; v: number }) {
  return (
    <div className="collection__meter">
      <span>{label}</span>
      <i style={{ ["--v" as string]: `${Math.max(6, v)}%` }} />
    </div>
  );
}
