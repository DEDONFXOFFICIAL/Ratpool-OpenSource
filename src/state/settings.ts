// Persisted player settings: sound, music, blood, aim inversion, zoom and
// sensitivity. The store is a module singleton so the Phaser scene can read it
// imperatively (getSettings) while React screens subscribe reactively (useSettings).

import { useSyncExternalStore, type CSSProperties } from "react";
import { sfx } from "@/audio/sfx";
import { music } from "@/audio/music";

export interface Settings {
  soundOn: boolean;
  musicOn: boolean; // the recorded front-end track and the arena bed, together
  blood: boolean; // gore intensity on hits/kills
  invertX: boolean; // flip aim horizontally
  invertY: boolean; // flip aim vertically
  sensitivity: number; // 0.5..2.0 — aim-stick responsiveness
  defaultZoom: number; // 0.9..2.6 — starting camera zoom in the arena
  /**
   * Does a nudge of the aim stick aim without firing?
   *
   * On: the inner part of the stick's travel turns the rat and lines up the
   * shot, and the gun only opens up once the thumb reaches the rim. Off: any
   * deflection past the dead zone fires, which is what this game did until
   * the owner pointed out that lining up a shot spends a magazine.
   */
  aimBeforeFire: boolean;
  musicVolume: number; // 0..1, independent of effects and mute
  effectsVolume: number; // 0..1; the historical master level is 0.5
  screenShake: boolean;
  /**
   * How much atmosphere the arena paints.
   *
   * The backdrop stacks parallax plates, haze, light shafts and standing water,
   * several of them additive and all of them full-screen. That is a lot of
   * overdraw, and overdraw is what integrated graphics run out of first —
   * measured on an Intel HD part, the frame rate barely moved between seventeen
   * rats and fifty, because the fighters were never the cost. "Low" drops the
   * atmospherics and keeps the room; the fight is unchanged either way.
   */
  quality: GraphicsQuality;
  hud: HudLayout; // per-control position, size and opacity overrides
}

export type GraphicsQuality = "high" | "low";

// --- Combat HUD layout ----------------------------------------------------
// Every on-screen control keeps its shipped anchor; what the player customises
// is an *offset* from it, plus size and opacity. Storing deltas rather than
// absolute coordinates means the stock layout stays pixel-identical for anyone
// who never opens the editor, and "reset" is simply zero.

export type HudControlId =
  | "move"
  | "aim"
  | "zoom"
  | "grenade"
  | "reload"
  | "weapon"
  | "swap"
  | "status"
  | "timer"
  | "minimap"
  | "killfeed"
  | "scores";

export interface HudTweak {
  dx: number; // design-pixel offset from the control's default anchor
  dy: number;
  scale: number; // HUD_SCALE_MIN..HUD_SCALE_MAX
  opacity: number; // 0.25..1
  visible: boolean;
}

export type HudLayout = Record<HudControlId, HudTweak>;

// `origin` is the corner a control is anchored to, so resizing grows it away
// from the screen edge instead of pushing it off-screen.
export const HUD_CONTROLS: {
  id: HudControlId;
  label: string;
  hint: string;
  origin: string;
}[] = [
  { id: "move", label: "Move Stick", hint: "Left thumb — walk, jump, jetpack", origin: "bottom left" },
  { id: "aim", label: "Aim / Fire Stick", hint: "Right thumb — aim and shoot", origin: "bottom right" },
  { id: "zoom", label: "Zoom Buttons", hint: "The + / − pair", origin: "bottom left" },
  { id: "grenade", label: "Grenade", hint: "Throw a grenade", origin: "bottom right" },
  { id: "reload", label: "Reload", hint: "Reload the magazine", origin: "bottom right" },
  { id: "weapon", label: "Weapon & Ammo", hint: "Current gun and magazine", origin: "bottom right" },
  { id: "swap", label: "Switch Weapon", hint: "Swap between your equipped weapons", origin: "top center" },
  { id: "status", label: "Health & Fuel", hint: "Your bars, score and lives", origin: "top left" },
  { id: "timer", label: "Timer & Zone", hint: "Match clock and zone meter", origin: "top center" },
  { id: "minimap", label: "Minimap", hint: "Overhead radar", origin: "top right" },
  { id: "scores", label: "Scores", hint: "Live score table", origin: "top left" },
  { id: "killfeed", label: "Kill Feed", hint: "Who killed who", origin: "top right" },
];

const ORIGIN = HUD_CONTROLS.reduce(
  (acc, c) => {
    acc[c.id] = c.origin;
    return acc;
  },
  {} as Record<HudControlId, string>,
);

const NEUTRAL: HudTweak = { dx: 0, dy: 0, scale: 1, opacity: 1, visible: true };

export function defaultHudLayout(): HudLayout {
  const out = {} as HudLayout;
  for (const c of HUD_CONTROLS) out[c.id] = { ...NEUTRAL };
  return out;
}

const KEY = "ratpool.settings";

export const DEFAULT_SETTINGS: Settings = {
  soundOn: true,
  musicOn: true,
  blood: true,
  invertX: false,
  invertY: false,
  sensitivity: 1,
  // Framed so a rat is actually legible. At 1.0 the camera shows the world at
  // 1:1 and a fighter is barely fifty pixels tall on a 720px stage — you can
  // see the level beautifully and cannot tell who is shooting you.
  //
  // 1.35 was chosen while the arena rig was broken — the torso was drawn four
  // times too tall, so every rat was a pale smear no zoom could rescue and
  // pulling the camera in only made the smear bigger. With the rig fixed there
  // is a character down there worth seeing, and on a phone this is where it
  // starts to read as one. The + / - buttons still run the full 0.9-2.0.
  defaultZoom: 1.75,
  aimBeforeFire: true,
  musicVolume: 0.5,
  effectsVolume: 0.5,
  screenShake: true,
  // Phones start on low: the arena drawn at 70% with no atmosphere (see
  // arena/renderScale.ts). A budget Android measured 13-17 fps on high.
  quality: isTouchDevice() ? "low" : "high",
  hud: defaultHudLayout(),
};

function isTouchDevice(): boolean {
  try {
    return matchMedia("(pointer: coarse)").matches;
  } catch {
    return false;
  }
}

function load(): Settings {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_SETTINGS, hud: defaultHudLayout() };
    return normalizeSettings(JSON.parse(raw) as Partial<Settings>);
  } catch {
    return { ...DEFAULT_SETTINGS, hud: defaultHudLayout() };
  }
}

/** Apply migrations to cloud-restored settings as well as local saves. */
export function normalizeSettings(patch: Partial<Settings>): Settings {
  const saved = { ...patch };
  // Anyone who played while the rig was broken has 1.35 written into their
  // saved settings without ever having chosen it — it was simply the default
  // at the time. Drop it so they get the new framing; a zoom they actually
  // set themselves is not this number and is left exactly alone.
  if (saved.defaultZoom === 1.35) delete saved.defaultZoom;
  // A layout saved before a control existed must not leave that control
  // undefined, so merge each entry over the neutral default individually.
  const hud = defaultHudLayout();
  for (const c of HUD_CONTROLS) Object.assign(hud[c.id], saved.hud?.[c.id] ?? {});
  // The switch button used to move with the timer. Keep that placement until
  // the player customises the button independently.
  if (!saved.hud?.swap) hud.swap = { ...hud.timer };
  // Only the slider's own range: a zoom written in by hand would buy a
  // wider view than everyone else's (review 2026-10-06).
  if (typeof saved.defaultZoom === "number") saved.defaultZoom = Math.min(2.6, Math.max(0.9, saved.defaultZoom));
  else delete saved.defaultZoom;
  return { ...DEFAULT_SETTINGS, ...saved, hud };
}

let snapshot: Settings = load();
const subs = new Set<() => void>();

function persist() {
  try {
    localStorage.setItem(KEY, JSON.stringify(snapshot));
  } catch {
    /* storage may be unavailable (private mode) — settings stay in-memory */
  }
}

/** Push settings into the subsystems that consume them imperatively. */
function applySideEffects() {
  sfx.setMuted(!snapshot.soundOn);
  sfx.setVolume(snapshot.effectsVolume);
  music.configure(snapshot.musicOn, snapshot.musicVolume);
}

export function getSettings(): Settings {
  return snapshot;
}

export function updateSettings(patch: Partial<Settings>) {
  snapshot = normalizeSettings({ ...snapshot, ...patch });
  persist();
  applySideEffects();
  subs.forEach((f) => f());
}

export function resetSettings() {
  updateSettings({ ...DEFAULT_SETTINGS, hud: defaultHudLayout() });
}

/** Patch one HUD control without disturbing the others. */
export function updateHudControl(id: HudControlId, p: Partial<HudTweak>) {
  updateSettings({ hud: { ...snapshot.hud, [id]: { ...snapshot.hud[id], ...p } } });
}

export function resetHudControl(id: HudControlId) {
  updateHudControl(id, { ...NEUTRAL });
}

export function resetHudLayout() {
  updateSettings({ hud: defaultHudLayout() });
}

/**
 * Style fragment applied to a HUD control so the player's offset, size and
 * opacity take effect. Anchoring stays with the control's own CSS.
 */
export function hudStyle(id: HudControlId, editing = false): CSSProperties {
  const t = snapshot.hud[id] ?? NEUTRAL;
  const hidden = t.visible === false;
  return {
    transform: `translate(${t.dx}px, ${t.dy}px) scale(${t.scale})`,
    transformOrigin: ORIGIN[id],
    // In the layout editor a hidden control stays on screen, faint, so it can
    // be found and shown again.
    opacity: hidden && editing ? 0.2 : t.opacity,
    // A hidden timer still occupies its row so it doesn't move weapon swap.
    ...(hidden && !editing ? { visibility: "hidden", pointerEvents: "none" } : {}),
  };
}

/** How far the layout editor lets a control grow or shrink. */
export const HUD_SCALE_MIN = 0.6;
export const HUD_SCALE_MAX = 2.2;

export function subscribeSettings(cb: () => void): () => void {
  subs.add(cb);
  return () => {
    subs.delete(cb);
  };
}

/** React hook — re-renders on any settings change. */
export function useSettings(): Settings {
  return useSyncExternalStore(subscribeSettings, getSettings, getSettings);
}

// Keep the audio engine's mute flag in sync with the persisted value at startup.
applySideEffects();
