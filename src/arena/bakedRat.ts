import type { CharacterTraits } from "@/state/types";

const PARTS = ["torso", "head", "leg", "tail", "arm"] as const;
export type BakedPart = typeof PARTS[number];
interface BakedPivot {
  w: number; h: number; ox: number; oy: number; x: number; y: number;
  /** Gear layers drawn for this part, as "slot.value" (file <part>--<key>.png). */
  gear?: string[];
}
interface BakedRig {
  pxPerLogical: number;
  parts: Record<BakedPart, BakedPivot>;
  pawDist: number;
  /** How far behind the near leg the far leg stands, in rig units. */
  backLegDx?: number;
}

let rig: BakedRig | undefined;
let pending: Promise<void> | undefined;
const images = new Map<string, HTMLImageElement>();
const tinted = new Map<string, HTMLCanvasElement>();
/**
 * Tinted parts kept at most: about two Free Play rounds' worth (40 rats, five
 * parts). Every round dresses 39 new bots, and their looks used to be kept for
 * good, a few megabytes more each round (review, 2026-10-12). The oldest go
 * first; a look that comes back is simply painted again.
 */
const TINTED_MAX = 400;

/**
 * One shared load; publish readiness only after every image and mask is usable.
 * The rendered rat is the only rat (owner, 2026-09-27): a failed load is retried
 * with backoff until it succeeds, never answered with the old drawn figure.
 */
export function preloadBakedRat(): Promise<void> {
  return pending ??= (async () => {
    for (let attempt = 0; ; attempt++) {
      try {
        await loadOnce();
        return;
      } catch (error) {
        console.warn("Rat art did not load, retrying", error);
        images.clear();
        await new Promise(resolve => setTimeout(resolve, Math.min(8000, 500 * 2 ** attempt)));
      }
    }
  })();
}

async function loadOnce(): Promise<void> {
  {
    const base = `${import.meta.env.BASE_URL}assets/rat2d/`;
    const loadedRig = await fetch(`${base}rig.json`).then(async response => {
      if (!response.ok) throw new Error(`Rat rig: HTTP ${response.status}`);
      return await response.json() as BakedRig;
    });
    const layers = PARTS.flatMap(part => (loadedRig.parts[part]?.gear ?? []).map(key => `${part}--${key}`));
    await Promise.all([
      ...[...PARTS.flatMap(part => [part, `${part}-zones`]), ...layers].map(name =>
        new Promise<void>((resolve, reject) => {
          const img = new Image();
          img.onload = () => { images.set(name, img); resolve(); };
          img.onerror = () => reject(new Error(`Unable to load rat part ${name}`));
          img.src = `${base}${name}.png`;
        })),
    ]);
    if (loadedRig.pxPerLogical !== 4 || !Number.isFinite(loadedRig.pawDist)) {
      throw new Error("Unsupported baked rat rig");
    }
    for (const part of PARTS) {
      const p = loadedRig.parts[part];
      const img = images.get(part)!;
      const mask = images.get(`${part}-zones`)!;
      if (!p || ![p.w, p.h, p.ox, p.oy, p.x, p.y].every(Number.isFinite) || p.w !== img.naturalWidth ||
          p.h !== img.naturalHeight || mask.naturalWidth !== p.w || mask.naturalHeight !== p.h) {
        throw new Error(`Invalid baked rat part ${part}`);
      }
    }
    rig = loadedRig;
  }
}

export const bakedReady = (): boolean => rig !== undefined;
export const bakedRig = (): BakedRig | undefined => rig;

/** The three colours a rat is painted in; the rendered parts are shaded white. */
export interface RatColours {
  fur: string;
  chest: string;
  skin: string;
  /** Hair and moustache layers are rendered near-white and take this colour. */
  hair?: string;
}

/** The colours a rat's traits paint it in. */
export function ratColours(traits: CharacterTraits): RatColours {
  return { fur: traits.furColor, chest: traits.chestColor ?? "#e6dcc4", skin: traits.skinColor ?? "#e8a0a0", hair: traits.hairColor };
}

/**
 * Shared immutable canvases. The part art is the master rat rendered in white
 * with its light and shade; its zone map says, per pixel, how much is fur (R),
 * chest (G) and skin (B). Painting is shade x zone colour, so a trait change is
 * a new tint of the same picture and the 2D rat can never drift from the 3D one.
 * Pixels outside every zone (eyes, ink line) keep the art as rendered.
 */
export function bakedPart(part: BakedPart, colours: RatColours, gear: string[] = []): HTMLCanvasElement {
  const wear = dressingOrder((rig?.parts[part]?.gear ?? []).filter(key => gear.includes(key)));
  const key = `${part}:${colours.fur}:${colours.chest}:${colours.skin}:${colours.hair}:${wear.join(",")}`;
  const cached = tinted.get(key);
  if (cached) {
    // Most recently used last, so the oldest are the ones let go.
    tinted.delete(key);
    tinted.set(key, cached);
    return cached;
  }
  const canvas = dressDrawing(images.get(part)!, images.get(`${part}-zones`)!,
    wear.map(layer => [layer, images.get(`${part}--${layer}`)!]), colours);
  tinted.set(key, canvas);
  while (tinted.size > TINTED_MAX) {
    const oldest = tinted.keys().next().value;
    if (oldest === undefined) break;
    tinted.delete(oldest);
  }
  return canvas;
}

/** Gear keys ("slot.value") sorted into dressing order: what is worn over what. */
export function dressingOrder(keys: string[]): string[] {
  const order = ["trousers", "footwear", "outfit", "neckwear", "moustache", "hairstyle", "glasses", "headwear"];
  return [...keys].sort((a, b) => order.indexOf(a.split(".")[0]) - order.indexOf(b.split(".")[0]));
}

const pixelCache = new WeakMap<HTMLImageElement, Uint8ClampedArray>();
let scratch: CanvasRenderingContext2D | undefined;
/** A context kept on the CPU, so reading pixels back does not stall the GPU. */
function readable(w: number, h: number): CanvasRenderingContext2D {
  if (!scratch) scratch = document.createElement("canvas").getContext("2d", { willReadFrequently: true })!;
  if (scratch.canvas.width < w) scratch.canvas.width = w;
  if (scratch.canvas.height < h) scratch.canvas.height = h;
  return scratch;
}

/** An image's pixels, read once and kept for as long as the image is. */
function pixelsOf(img: HTMLImageElement): Uint8ClampedArray {
  let data = pixelCache.get(img);
  if (!data) {
    const w = img.naturalWidth, h = img.naturalHeight;
    const x = readable(w, h);
    x.clearRect(0, 0, w, h);
    x.drawImage(img, 0, 0);
    data = x.getImageData(0, 0, w, h).data;
    pixelCache.set(img, data);
  }
  return data;
}

/** A CSS colour as [r, g, b]: hex by hand, anything else through a canvas. */
function rgbOf(css: string): number[] {
  const hex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(css.trim());
  if (hex) {
    const h = hex[1].length === 3 ? hex[1].replace(/(.)/g, "$1$1") : hex[1];
    const n = parseInt(h, 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }
  const x = readable(1, 1);
  x.clearRect(0, 0, 1, 1);
  x.fillStyle = css;
  x.fillRect(0, 0, 1, 1);
  return [...x.getImageData(0, 0, 1, 1).data.slice(0, 3)];
}

/**
 * A white-shaded drawing painted in a rat's colours by its zone map, with its
 * clothing layers on top (already in dressing order). Shared by the match rat's
 * parts and the menu rat facing the screen (frontRat.ts).
 */
export function dressDrawing(img: HTMLImageElement, zoneMap: HTMLImageElement, layers: [string, HTMLImageElement][], colours: RatColours): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d")!;
  const fur = rgbOf(colours.fur), chest = rgbOf(colours.chest), skin = rgbOf(colours.skin);
  // The drawing and its zone map are the same for every rat, so their pixels
  // are read once and kept. Reading them back per rat, forty rats a match, was
  // most of the freeze as a match opened (2026-09-29: 2.6 s of 6.5 on a
  // budget-phone CPU).
  const zones = pixelsOf(zoneMap);
  const pixels = new ImageData(new Uint8ClampedArray(pixelsOf(img)), canvas.width, canvas.height);
  const d = pixels.data;
  // Each channel becomes shade x (1 - a + a x paint / 255): the same sum as
  // blending the painted pixel over the plain one, worked out once per pixel.
  const [fr, fg, fb] = fur, [cr, cg, cb] = chest, [sr, sg, sb] = skin;
  for (let i = 0; i < d.length; i += 4) {
    const za = zones[i + 3];
    if (za === 0) continue;
    const a = za / 255;
    const r = zones[i], g = zones[i + 1], b = zones[i + 2];
    const k = a / (255 * Math.max(1, r + g + b));
    d[i] *= 1 - a + (fr * r + cr * g + sr * b) * k;
    d[i + 1] *= 1 - a + (fg * r + cg * g + sg * b) * k;
    d[i + 2] *= 1 - a + (fb * r + cb * g + sb * b) * k;
  }
  ctx.putImageData(pixels, 0, 0);
  // Gear keeps its own colours and sits over the body in dressing order; hair is dyed.
  const coveredCrown = layers.some(([layer]) => /^headwear\.(helmet|beanie|cap)$/.test(layer));
  for (const [layer, art] of layers) {
    const hair = /^(hairstyle|moustache)\./.test(layer);
    const tuck = coveredCrown && layer.startsWith("hairstyle.");
    if ((!hair || !colours.hair) && !tuck) { ctx.drawImage(art, 0, 0); continue; }
    const dyed = document.createElement("canvas");
    dyed.width = art.naturalWidth; dyed.height = art.naturalHeight;
    const d = dyed.getContext("2d")!;
    d.drawImage(art, 0, 0);
    if (hair && colours.hair) {
      d.globalCompositeOperation = "multiply";
      d.fillStyle = colours.hair;
      d.fillRect(0, 0, dyed.width, dyed.height);
      d.globalCompositeOperation = "destination-in";
      d.drawImage(art, 0, 0);
    }
    if (tuck) {
      // These fitted hats contain the crown: loose locks cannot protrude above
      // their silhouette. Forehead hair stays beneath the headwear layer.
      d.globalCompositeOperation = "destination-in";
      d.drawImage(img, 0, 0);
    }
    ctx.drawImage(dyed, 0, 0);
  }
  return canvas;
}
