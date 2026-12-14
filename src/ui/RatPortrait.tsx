import { bakedReady, preloadBakedRat } from "@/arena/bakedRat";
import { drawFront, frontBounds, frontReady, preloadFrontRat } from "@/arena/frontRat";
import { useEffect, useRef, useState } from "react";
import type { CharacterTraits } from "@/state/types";
import { buildFigureCanvases, drawFigure, figureBounds, FIGURE_SS } from "@/arena/ratFigure";
import { useReducedMotion } from "./useReducedMotion";

void preloadFrontRat();

/**
 * The drawn rat. Menus show it facing the screen, arms at its sides (owner,
 * 2026-09-28); `view="side"` shows it as it stands in a match. No stand-in
 * while the art loads.
 */
export function RatPortrait({
  traits, width = 300, animated = true, className, crop = "full", view = "front",
}: {
  traits: CharacterTraits;
  width?: number;
  animated?: boolean;
  /** Accepted for loadout callers; portraits use an unarmed pose. */
  weapon?: number;
  gear?: string[];
  className?: string;
  crop?: "full" | "bust";
  view?: "front" | "side";
}) {
  const front = view === "front";
  const isReady = () => (front ? frontReady() : bakedReady());
  const [baked, setBaked] = useState(isReady);
  useEffect(() => {
    let active = true;
    setBaked(isReady());
    void (front ? preloadFrontRat() : preloadBakedRat()).then(() => { if (active) setBaked(true); });
    return () => { active = false; };
  }, [front]);
  const ref = useRef<HTMLCanvasElement>(null);
  const reducedMotion = useReducedMotion();
  const animate = animated && !reducedMotion;

  useEffect(() => {
    const cv = ref.current;
    if (!cv) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    cv.width = Math.round(width * dpr);
    cv.height = Math.round(width * dpr);
    const ctx = cv.getContext("2d");
    if (!ctx || !baked || !isReady()) return;

    if (front) {
      const bounds = frontBounds(crop);
      const fit = Math.min(width / bounds.w, width / bounds.h) * 0.96;
      let frame = 0;
      const start = performance.now();
      const paint = () => {
        const t = performance.now() - start;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        ctx.clearRect(0, 0, width, width);
        ctx.translate(width / 2, width * 0.98);
        ctx.scale(fit, fit);
        ctx.translate(-bounds.x - bounds.w / 2, -bounds.y - bounds.h);
        drawFront(ctx, traits, animate ? { breathe: Math.sin(t / 900), sway: Math.sin(t / 2300) } : {});
        if (animate) frame = requestAnimationFrame(paint);
      };
      paint();
      return () => cancelAnimationFrame(frame);
    }

    // Baked parts are shared cached canvases; thumbnails never rebuild the art.
    const parts = buildFigureCanvases(traits, 1);
    let bounds = figureBounds(parts);
    if (crop === "bust") {
      const head = parts.rig!.find(part => part.part === "head")!;
      const w = parts.head.width / FIGURE_SS;
      const h = parts.head.height / FIGURE_SS;
      // Include the complete head and a little shoulder below its pivot.
      bounds = { x: head.x - head.ox * w - w * 0.08,
        y: head.y - head.oy * h - 1, w: w * 1.16, h: h * 1.4 + 1 };
    }
    const fit = Math.min(width / bounds.w, width / bounds.h) * 0.96;
    let frame = 0;
    const start = performance.now();
    const paint = () => {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, width);
      // Bottom-align feet (or the shoulder cut), with a small breathing margin.
      ctx.translate(width / 2, width * 0.98);
      ctx.scale(fit, fit);
      ctx.translate(-bounds.x - bounds.w / 2, -bounds.y - bounds.h);
      drawFigure(ctx, parts, { breathe: animate ? Math.sin((performance.now() - start) / 900) : 0 });
      if (animate) frame = requestAnimationFrame(paint);
    };
    paint();
    return () => cancelAnimationFrame(frame);
  }, [traits, width, animate, crop, baked, front]);

  return <canvas ref={ref} width={width} height={width} className={className} role="img" aria-label="Your rat" style={{ display: "block", width, height: width }} />;
}
