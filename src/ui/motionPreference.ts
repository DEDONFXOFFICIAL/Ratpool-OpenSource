let preference: MediaQueryList | undefined;

/** Phaser effects read the live OS preference without installing a listener per
 * fighter or allocating a new media query every animation frame. */
export function prefersReducedMotion(): boolean {
  preference ??= window.matchMedia("(prefers-reduced-motion: reduce)");
  return preference.matches;
}
