import { getSettings } from "@/state/settings";

/**
 * How much of the screen's resolution the arena draws at.
 *
 * On "low" graphics the arena is drawn at 70% and the canvas is stretched to
 * the screen (Phaser's scale zoom). Measured on a budget Android (2026-09-26)
 * the game was fill-rate bound — the CPU sat two-thirds idle at 17 fps — and
 * 70% is half the pixels. On a phone at arm's length the difference is hard
 * to see; the difference in smoothness is not. The camera zooms by the same
 * factor, so the view of the arena is unchanged.
 *
 * Read once per match: changing it mid-match would resize the world's canvas
 * under the fight.
 */
export function renderScale(): number {
  if (getSettings().quality !== "low") return 1;
  return weakDevice() ? 0.55 : 0.7;
}

/**
 * A phone that could not hold a smooth frame rate in a match (ArenaScene's
 * perf sample) draws its next matches at 55%: a third of the pixels instead
 * of a half, where the 2026-09-26 measurement found the cost (owner,
 * 2026-10-06: smoothness on budget phones). Kept on the device.
 */
const WEAK_KEY = "ratpool.weakDevice";
export function weakDevice(): boolean {
  try {
    return localStorage.getItem(WEAK_KEY) === "1";
  } catch {
    return false;
  }
}
export function markWeakDevice(): void {
  try {
    localStorage.setItem(WEAK_KEY, "1");
  } catch {
    /* storage unavailable: the next match starts at the usual resolution */
  }
}
