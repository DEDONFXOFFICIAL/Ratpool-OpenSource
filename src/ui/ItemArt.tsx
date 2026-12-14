import type { StoreItem } from "@/state/types";

import { weaponArtSrc } from "@/art/weaponArt";

// Inventory and arena load the same painted weapon images.
export type WeaponKind = NonNullable<StoreItem["weaponKind"]>;
const ART: Record<WeaponKind, number> = { PISTOL: 0, SMG: 1, SHOTGUN: 2, RIFLE: 3, SNIPER: 4, ROCKET: 5, MELEE: 6 };
export const itemArtSrc = (kind: WeaponKind | undefined): string => weaponArtSrc(ART[kind ?? "PISTOL"] ?? 0);

export function ItemArt({
  kind,
  height,
  maxWidth,
  className,
  style,
}: {
  kind: WeaponKind | undefined;
  /** Drawn height in design px. Width follows the art. */
  height: number;
  /** Cap for the long guns, so a bazooka cannot push a row out of shape. */
  maxWidth?: number;
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <img
      src={itemArtSrc(kind)}
      alt=""
      draggable={false}
      className={className}
      style={{
        height,
        maxWidth: maxWidth ?? height * 3.2,
        width: "auto",
        objectFit: "contain",
        // A small contact shadow separates metal from the stone panel.
        filter: "drop-shadow(0 2px 3px rgba(0,0,0,0.7))",
        flex: "none",
        ...style,
      }}
    />
  );
}
