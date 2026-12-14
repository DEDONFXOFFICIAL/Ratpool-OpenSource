import { useRef, useState } from "react";
import { useGame } from "@/state/store";
import { CATALOG, selectedWeapons } from "@/economy/catalog";
import { Collection } from "@/screens/Collection";
import { ItemArt } from "./ItemArt";

/** Ownership is unlimited; combat carries at most two chosen weapons. */
export function WeaponLoadout() {
  const { loadout } = useGame();
  const [picking, setPicking] = useState<0 | 1 | null>(null);
  const opener = useRef<HTMLButtonElement | null>(null);
  const selected = selectedWeapons(loadout);
  const owned = CATALOG.filter(item => loadout.owned.includes(item.id));
  const close = () => {
    setPicking(null);
    opener.current?.focus();
  };
  return <section aria-label="Combat loadout">
    <div style={{ display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 10 }}>
      {([0, 1] as const).map(slot => {
        const item = owned.find(item => item.id === selected[slot]);
        return <button key={slot} type="button" className="panel arsenal-slot" aria-haspopup="dialog"
          aria-label={`Weapon slot ${slot + 1}: ${item?.name ?? "Empty"}`}
          onClick={(event) => { opener.current = event.currentTarget; setPicking(slot); }}>
          <span className="arsenal-slot__label">{slot === 0 ? "Starting weapon" : "Backup weapon"}</span>
          <span className="arsenal-slot__art">{item ? <ItemArt kind={item.weaponKind} height={38} maxWidth={116} /> : "Empty slot"}</span>
          <span className="font-display arsenal-slot__name">{item?.name ?? "Choose weapon"}</span>
        </button>;
      })}
    </div>
    <p style={{ margin: "8px 0 0", fontSize: "var(--text-caption)", color: "var(--bone-dim)" }}>
      {owned.length} owned · {selected.length}/2 equipped
    </p>
    {picking !== null && <Collection slot={picking} onClose={close} />}
  </section>;
}
