import { useLayoutEffect, type RefObject } from "react";
import { gsap } from "gsap";

/**
 * The hub's plates slide in once, as the hub mounts.
 *
 * It used to wait for the 3D room to finish loading, and a `from` tween
 * snaps its targets to the start state the moment it is made, so plates that
 * were already on screen vanished as the room appeared and then faded back
 * in: the "create your rat, then it reloads" flicker the owner saw
 * (2026-09-29). Now the start state is set in a layout effect, before the
 * first paint, and the plates never depend on the room.
 */
export function useLobbyText(root: RefObject<HTMLDivElement>, key: unknown) {
  useLayoutEffect(() => {
    const media = gsap.matchMedia();
    media.add("(prefers-reduced-motion: no-preference)", () => {
      const plates = root.current?.querySelectorAll(".board-plate");
      if (!plates?.length) return;
      const tween = gsap.fromTo(plates,
        { y: 14, opacity: 0 },
        { y: 0, opacity: 1, duration: 0.4, stagger: 0.06, ease: "power2.out", clearProps: "transform,opacity" });
      return () => { tween.kill(); gsap.set(plates, { clearProps: "transform,opacity" }); };
    });
    return () => media.revert();
  }, [root, key]);
}
