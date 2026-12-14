import { dressDrawing, dressingOrder, ratColours } from "./bakedRat";
import { gearKeys } from "@/state/traits";
import type { CharacterTraits } from "@/state/types";

/**
 * The menu rat: the same drawn rat as the match, facing the screen with its
 * arms at its sides (owner, 2026-09-28: the lobby, Build Your Rat and the
 * profile show the rat facing you; the match shows it side on). One drawing,
 * painted in the rat's colours by its zone map, with the clothing layers cut
 * from dressed copies of it (art/blender/front_rig.py).
 */
interface FrontRig {
  w: number;
  h: number;
  /** Canvas row of the soles. */
  feet: number;
  /** Canvas row the chest rises above when the rat breathes. */
  waist: number;
  /** Canvas column of the nose: the rat's centre line (the tail reaches off to one side). */
  cx: number;
  /** Clothing layers drawn for the front, as "slot.value" (file base--<key>.png). */
  gear: string[];
}

let rig: FrontRig | undefined;
let pending: Promise<void> | undefined;
const images = new Map<string, HTMLImageElement>();
const dressed = new Map<string, HTMLCanvasElement>();

/** One shared load, retried until it succeeds (the drawn rat is the only rat). */
export function preloadFrontRat(): Promise<void> {
  return pending ??= (async () => {
    for (let attempt = 0; ; attempt++) {
      try {
        await loadOnce();
        return;
      } catch (error) {
        console.warn("Menu rat art did not load, retrying", error);
        images.clear();
        await new Promise(resolve => setTimeout(resolve, Math.min(8000, 500 * 2 ** attempt)));
      }
    }
  })();
}

async function loadOnce(): Promise<void> {
  const base = `${import.meta.env.BASE_URL}assets/ratfront/`;
  const loaded = await fetch(`${base}front.json`).then(async response => {
    if (!response.ok) throw new Error(`Menu rat: HTTP ${response.status}`);
    return await response.json() as FrontRig;
  });
  await Promise.all(["base", "base-zones", ...loaded.gear.map(key => `base--${key}`)].map(name =>
    new Promise<void>((resolve, reject) => {
      const img = new Image();
      img.onload = () => { images.set(name, img); resolve(); };
      img.onerror = () => reject(new Error(`Unable to load menu rat ${name}`));
      img.src = `${base}${name}.png`;
    })));
  const img = images.get("base")!;
  if (img.naturalWidth !== loaded.w || img.naturalHeight !== loaded.h ||
      ![loaded.feet, loaded.waist, loaded.cx].every(Number.isFinite)) {
    throw new Error("Unsupported menu rat rig");
  }
  rig = loaded;
}

export const frontReady = (): boolean => rig !== undefined;

/** The rat painted and dressed, shared and cached per look. */
function frontCanvas(traits: CharacterTraits): HTMLCanvasElement {
  const colours = ratColours(traits);
  const wear = dressingOrder(gearKeys(traits).filter(key => rig!.gear.includes(key)));
  const key = `${colours.fur}:${colours.chest}:${colours.skin}:${colours.hair}:${wear.join(",")}`;
  const cached = dressed.get(key);
  if (cached) return cached;
  const canvas = dressDrawing(images.get("base")!, images.get("base-zones")!,
    wear.map(layer => [layer, images.get(`base--${layer}`)!]), colours);
  dressed.set(key, canvas);
  return canvas;
}

/**
 * The part of the canvas a portrait frames, in canvas pixels: the whole rat
 * (centred on its nose, so the tail does not push it off centre) or its head
 * and shoulders.
 */
export function frontBounds(crop: "full" | "bust" = "full"): { x: number; y: number; w: number; h: number } {
  const r = rig!;
  if (crop === "bust") return { x: r.cx - r.feet * 0.25, y: 0, w: r.feet * 0.5, h: r.feet * 0.46 };
  const half = Math.max(r.cx, r.w - r.cx);
  return { x: r.cx - half, y: 0, w: half * 2, h: r.feet };
}

/**
 * Draw the rat in canvas pixels. `breathe` (-1..1) lifts the chest: everything
 * above the waist stretches a little from the waist up, so the legs stay planted
 * and there is no seam. `sway` (-1..1) leans the whole rat about its feet.
 */
export function drawFront(ctx: CanvasRenderingContext2D, traits: CharacterTraits, opts: { breathe?: number; sway?: number } = {}) {
  const r = rig!;
  const art = frontCanvas(traits);
  ctx.save();
  if (opts.sway) {
    ctx.translate(r.cx, r.feet);
    ctx.rotate(opts.sway * 0.012);
    ctx.translate(-r.cx, -r.feet);
  }
  ctx.drawImage(art, 0, r.waist, r.w, r.h - r.waist, 0, r.waist, r.w, r.h - r.waist);
  // one source row of overlap so the join never shows a hairline
  const top = r.waist + 1, tall = top * (1 + 0.012 * (opts.breathe ?? 0));
  ctx.drawImage(art, 0, 0, r.w, top, 0, top - tall, r.w, tall);
  ctx.restore();
}
