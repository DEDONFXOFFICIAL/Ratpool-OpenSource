import React, { useEffect, useRef, useState } from "react";
import { IN_APP } from "@/native/appShell";
import { handheldBrowser } from "@/native/device";

/**
 * The smallest logical design surface. Everything is authored to fit inside
 * 1280×720; the real stage is never smaller than this.
 */
export const DESIGN_W = 1280;
export const DESIGN_H = 720;

interface Layout {
  scale: number;
  rotated: boolean;
  x: number;
  y: number;
  /** The stage's logical size: DESIGN_W×DESIGN_H grown to the screen's shape. */
  w: number;
  h: number;
  /** Camera-cutout / notch margins, in stage units, per stage edge. */
  safe: { l: number; t: number; r: number; b: number };
}

/**
 * Full screen on every device (the owner's call).
 *
 * The stage used to be exactly 1280×720 scaled to fit, which letterboxed any
 * screen that is not 16:9: black bars down the sides of a 20:9 phone, above
 * and below on a 4:3 tablet. Now the logical surface grows along whichever
 * axis the screen has to spare, never shrinking below 1280×720, so a phone is
 * 1600×720 and an iPad 1280×960, and the stage covers every pixel. Screens lay
 * themselves out against the real size (flex, insets, edge anchors); the arena
 * canvas is sized from it too.
 */
/** The last layout fitted to the whole window, and the window it was fitted to. */
let full: { vw: number; vh: number; layout: Layout } | null = null;
/** Open while a keyboard holds the bottom of the window; where the stage sits meanwhile. */
let keyboard: { y: number } | null = null;
/** Phones and the app have on-screen keyboards; a desktop window resized while typing is just resized. */
const HANDHELD = IN_APP || handheldBrowser();

/**
 * The on-screen keyboard took the bottom of the window. Fitting the stage to
 * what was left turned a phone into a screen five times wider than tall and
 * shrank the whole interface to a quarter of its size (owner, 2026-10-07:
 * typing an address into Send USDC, every box went tiny). Instead the stage
 * keeps its size and moves up, so the field being typed into sits in the
 * middle of what can still be seen.
 *
 * It opens when a field has focus and the height shrinks at the same width
 * (by any amount: keyboards slide up in steps), and holds until the height is
 * back, field or no field, so a keyboard sliding away never shrinks the stage
 * on its way out. Landscape, handheld only.
 */
function keyboardLayout(vw: number, vh: number): Layout | null {
  if (!HANDHELD || !full || full.layout.rotated || Math.abs(vw - full.vw) > 1 || vh >= full.vh) {
    keyboard = null;
    return null;
  }
  const el = document.activeElement as HTMLElement | null;
  const typing = !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);
  if (!typing && !keyboard) return null;
  const { layout } = full;
  const half = (layout.h * layout.scale) / 2;
  let y = keyboard?.y ?? layout.y;
  const stage = document.querySelector<HTMLElement>("#stage-root > .stage");
  if (typing && stage) {
    // The field's height on the stage, read from where the stage is drawn
    // now, then the stage placed so the field is centred above the keyboard.
    const s = stage.getBoundingClientRect();
    const r = el!.getBoundingClientRect();
    const onStage = ((r.top + r.bottom) / 2 - s.top) / layout.scale;
    y = vh / 2 + half - onStage * layout.scale;
  }
  // Never so far that an edge of the stage comes into view.
  y = Math.min(half, Math.max(vh - half, y));
  keyboard = { y };
  return { ...layout, x: vw / 2, y };
}

function computeLayout(): Layout {
  // The stage covers the whole viewport, camera cutout included, so the art
  // runs edge to edge. It used to shrink itself out of the notch insets, which
  // left an empty dark strip down one side of a punch-hole phone in landscape.
  // The insets now travel to the content instead (--safe-l/t/r/b on .stage,
  // in stage units): backgrounds bleed under the camera, panels and controls
  // keep clear of it.
  const css = getComputedStyle(document.documentElement);
  const inset = (edge: string) => parseFloat(css.getPropertyValue(`--safe-${edge}`)) || 0;
  const vw = Math.max(1, window.innerWidth);
  const vh = Math.max(1, window.innerHeight);
  const typingLayout = keyboardLayout(vw, vh);
  if (typingLayout) return typingLayout;
  const center = { x: vw / 2, y: vh / 2 };
  // Portrait rotates the whole surface 90° so play is always landscape,
  // without the player needing the OS rotate-lock button.
  const rotated = vw < vh;
  const long = rotated ? vh : vw;
  const short = rotated ? vw : vh;
  const aspect = long / short;
  const w = Math.max(DESIGN_W, Math.round(DESIGN_H * aspect));
  const h = Math.max(DESIGN_H, Math.round(DESIGN_W / aspect));
  const scale = long / w;
  const top = inset("top"), right = inset("right"), bottom = inset("bottom"), left = inset("left");
  // Rotated 90° clockwise, the stage's left edge lies along the screen's top,
  // its top along the screen's right, and so on round.
  const px = rotated
    ? { l: top, t: right, r: bottom, b: left }
    : { l: left, t: top, r: right, b: bottom };
  // Kept clear on both sides alike. A cutout on one side only made the safe
  // area lopsided, so every window centred in it sat off the middle of the
  // screen, half the cutout's width towards the other side, and anything
  // centred on the whole screen (the update card) no longer lined up with it
  // (owner, 2026-09-30). The same margin on the far side costs a sliver of
  // width and puts the middle back in the middle.
  const side = Math.max(px.l, px.r);
  const ends = Math.max(px.t, px.b);
  const safe = { l: side / scale, t: ends / scale, r: side / scale, b: ends / scale };
  const layout = { scale, rotated, ...center, w, h, safe };
  full = { vw, vh, layout };
  return layout;
}

let currentSize = { w: DESIGN_W, h: DESIGN_H };
/** The stage's current logical size, for things created outside React's render (the arena canvas). */
export function stageSize(): { w: number; h: number } {
  return currentSize;
}
/** Fired on window with {w, h} whenever the logical stage size changes. */
export const STAGE_RESIZE = "stage-resize";

async function tryImmersive() {
  // Best-effort: fullscreen + landscape lock on the first user gesture.
  try {
    const el = document.documentElement as HTMLElement & {
      webkitRequestFullscreen?: () => Promise<void>;
    };
    if (!document.fullscreenElement) {
      if (el.requestFullscreen) await el.requestFullscreen();
      else if (el.webkitRequestFullscreen) await el.webkitRequestFullscreen();
    }
  } catch {
    /* not supported / denied — CSS rotation still keeps us landscape */
  }
  try {
    const orientation = screen.orientation as ScreenOrientation & {
      lock?: (o: string) => Promise<void>;
    };
    await orientation.lock?.("landscape");
  } catch {
    /* ignore */
  }
}

/**
 * Convert a pointer delta measured in screen pixels into design-space pixels.
 *
 * The stage is scaled, and in portrait it is also rotated 90°, so a finger
 * moving "up" the screen is moving *sideways* in design space. Anything that
 * drags by comparing raw clientX/clientY — the HUD layout editor, notably — has
 * to undo that transform or it behaves as though the axes were swapped and
 * inverted, which is exactly what it felt like on a phone.
 *
 * Rather than special-casing the rotation, this inverts the stage's actual 2x2
 * transform matrix, so scale, rotation and anything added later are all handled
 * by the same three lines.
 */
export function screenToDesignDelta(dx: number, dy: number): { dx: number; dy: number } {
  const el = document.querySelector<HTMLElement>(".stage");
  if (!el) return { dx, dy };
  const raw = getComputedStyle(el).transform;
  if (!raw || raw === "none") return { dx, dy };
  try {
    const m = new DOMMatrixReadOnly(raw);
    const det = m.a * m.d - m.b * m.c;
    if (!det) return { dx, dy };
    return {
      dx: (m.d * dx - m.c * dy) / det,
      dy: (-m.b * dx + m.a * dy) / det,
    };
  } catch {
    return { dx, dy };
  }
}

/**
 * The game stage. Children lay themselves out in a logical space at least
 * 1280×720 and shaped like the screen; this component scales & (when needed)
 * rotates that space so it covers the whole device viewport, with no bars.
 */
export function Stage({ children }: { children: React.ReactNode }) {
  const [layout, setLayout] = useState<Layout>(() => computeLayout());
  const immersedRef = useRef(false);

  // Recorded during render, not in an effect: children's effects run before
  // this component's, and the arena reads the size as it mounts.
  currentSize = { w: layout.w, h: layout.h };
  const announcedRef = useRef(`${layout.w}x${layout.h}`);
  useEffect(() => {
    const key = `${layout.w}x${layout.h}`;
    if (announcedRef.current === key) return;
    announcedRef.current = key;
    window.dispatchEvent(new CustomEvent(STAGE_RESIZE, { detail: { w: layout.w, h: layout.h } }));
  }, [layout.w, layout.h]);

  useEffect(() => {
    const onResize = () => setLayout(computeLayout());
    // Another field while the keyboard is up: centre that one instead. On
    // the next frame, once focus has settled (between two fields there is a
    // moment with neither).
    const onFocus = () => {
      if (keyboard) requestAnimationFrame(onResize);
    };
    window.addEventListener("resize", onResize);
    window.addEventListener("orientationchange", onResize);
    document.addEventListener("focusin", onFocus);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("orientationchange", onResize);
      document.removeEventListener("focusin", onFocus);
    };
  }, []);

  const onFirstGesture = () => {
    if (immersedRef.current) return;
    immersedRef.current = true;
    void tryImmersive();
  };

  const transform =
    `translate(-50%, -50%)` +
    (layout.rotated ? ` rotate(90deg)` : ``) +
    ` scale(${layout.scale})`;

  return (
    <div id="stage-root" onPointerDown={onFirstGesture}>
      <div
        className={`stage${layout.rotated ? " rotated" : ""}`}
        style={{
          width: layout.w,
          height: layout.h,
          position: "absolute",
          left: layout.x,
          top: layout.y,
          ...{
            "--stage-scale": layout.scale,
            "--safe-l": `${layout.safe.l}px`,
            "--safe-t": `${layout.safe.t}px`,
            "--safe-r": `${layout.safe.r}px`,
            "--safe-b": `${layout.safe.b}px`,
          },
          transform,
        }}
      >
        {children}
      </div>
    </div>
  );
}
