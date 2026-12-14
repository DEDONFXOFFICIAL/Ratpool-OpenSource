import { assetUrl } from "@/assetUrl";

/**
 * The painted weapons (approved 2026-09-24), one image per WEAPONS index.
 * The arena and every menu load the same file, so what you buy in the store
 * is what you hold in a fight.
 *
 * Imported and trimmed by scripts/import-art.sh. Where each gun is
 * gripped and where its barrel runs are in ITEM_ART (src/arena/ratFigure.ts),
 * measured from the artist's own anchor points; the muzzle is the image's
 * right edge, which the trim puts exactly on the barrel tip.
 */
const FILES = ["pistol", "smg", "shotgun", "rifle", "sniper", "bazooka", "cutlass"];
const SOURCES = FILES.map((name) => assetUrl(`assets/items/v2/${name}.png`));

export const weaponArtSrc = (index: number) => SOURCES[index] ?? SOURCES[0];
