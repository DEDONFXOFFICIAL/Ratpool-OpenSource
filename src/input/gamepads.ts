import { useSyncExternalStore } from "react";

export type Pad = Pick<Gamepad, "id" | "index" | "connected" | "mapping" | "axes" | "buttons">;
export interface AxisBinding { index: number; sign: 1 | -1 }
export interface ButtonBinding { kind: "button" | "axis"; index: number; sign?: 1 | -1; rest?: number; target?: number }
export interface ControllerProfile { id: string; axes: (AxisBinding | null)[]; buttons: (ButtonBinding | null)[] }
const KEY = "ratpool.controllerProfiles";

function validIndex(index: unknown): index is number { return Number.isInteger(index) && Number(index) >= 0 && Number(index) < 64; }
function validProfile(value: unknown): value is ControllerProfile {
  if (!value || typeof value !== "object") return false;
  const p = value as ControllerProfile;
  return typeof p.id === "string" && Array.isArray(p.axes) && p.axes.length === 4 &&
    p.axes.every(a => a === null || (validIndex(a.index) && (a.sign === 1 || a.sign === -1))) &&
    Array.isArray(p.buttons) && p.buttons.length === 17 && p.buttons.every(b => b === null ||
      (validIndex(b.index) && (b.kind === "button" || (b.kind === "axis" && (b.sign === 1 || b.sign === -1) && Number.isFinite(b.rest) && (b.target === undefined || Number.isFinite(b.target))))));
}

function loadProfiles(): ControllerProfile[] {
  try {
    const values: unknown = JSON.parse(localStorage.getItem(KEY) || "[]");
    return Array.isArray(values) ? values.filter(validProfile) : [];
  } catch { return []; }
}

let profiles = loadProfiles();
export function saveControllerProfile(profile: ControllerProfile) {
  if (!validProfile(profile)) throw new Error("Invalid controller mapping");
  profiles = [...profiles.filter(p => p.id !== profile.id), profile];
  try { localStorage.setItem(KEY, JSON.stringify(profiles)); } catch { /* usable for this session */ }
}
export function clearControllerProfile(id: string) {
  profiles = profiles.filter(p => p.id !== id);
  try { localStorage.setItem(KEY, JSON.stringify(profiles)); } catch { /* session only */ }
}
export const hasControllerProfile = (id: string) => profiles.some(p => p.id === id);

let accessFailed = false;
export function rawGamepads(): Gamepad[] {
  try { const pads = Array.from(navigator.getGamepads?.() ?? []).filter((p): p is Gamepad => !!p?.connected); accessFailed = false; return pads; }
  catch { accessFailed = true; return []; }
}

/** A single mapping path is used by both menu navigation and arena gameplay. */
export function mappedGamepads(): Pad[] {
  return rawGamepads().map(pad => {
    const profile = profiles.find(p => p.id === pad.id);
    if (!profile) return pad;
    const axes = profile.axes.map(binding => {
      const value = binding ? pad.axes[binding.index] * binding.sign : 0;
      return Number.isFinite(value) ? Math.max(-1, Math.min(1, value)) : 0;
    });
    const buttons = profile.buttons.map(binding => {
      let value = 0;
      if (binding?.kind === "button") value = pad.buttons[binding.index]?.value || Number(pad.buttons[binding.index]?.pressed) || 0;
      if (binding?.kind === "axis") {
        const rest = binding.rest ?? 0;
        const sign = binding.sign ?? 1;
        value = ((pad.axes[binding.index] ?? rest) - rest) * sign / Math.max(.1, Math.abs(sign - rest));
        if (binding.target !== undefined) value = Math.abs((pad.axes[binding.index] ?? rest) - binding.target) < .12 ? 1 : 0;
      }
      value = Math.max(0, Math.min(1, Number.isFinite(value) ? value : 0));
      return { value, pressed: value > .5, touched: value > .05 };
    });
    return { id: pad.id, index: pad.index, connected: true, mapping: "standard" as const, axes, buttons };
  });
}

export interface ControllerStatus { state: "unavailable" | "waiting" | "ready" | "setup"; name: string; index: number; custom: boolean }
let status: ControllerStatus = { state: "waiting", name: "", index: -1, custom: false };
const listeners = new Set<() => void>();
export function updateControllerStatus() {
  const pads = rawGamepads();
  const pad = pads.find(p => p.mapping === "standard" || hasControllerProfile(p.id)) || pads[0];
  const next: ControllerStatus = typeof navigator.getGamepads !== "function" || accessFailed
    ? { state: "unavailable", name: "", index: -1, custom: false }
    : pad ? { state: pad.mapping === "standard" || hasControllerProfile(pad.id) ? "ready" : "setup", name: pad.id, index: pad.index, custom: hasControllerProfile(pad.id) }
    : { state: "waiting", name: "", index: -1, custom: false };
  if (JSON.stringify(next) === JSON.stringify(status)) return;
  status = next;
  for (const listener of listeners) listener();
}
export function useControllerStatus() {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, () => status);
}

export const controllerCapture = { active: false };
export const controllerKeys = [
  { target: "axis", index: 0, label: "Move the LEFT stick RIGHT", hint: "Move it fully right, then release." },
  { target: "axis", index: 1, label: "Move the LEFT stick DOWN", hint: "Move it fully down, then release." },
  { target: "axis", index: 2, label: "Move the RIGHT stick RIGHT", hint: "Move it fully right, then release." },
  { target: "axis", index: 3, label: "Move the RIGHT stick DOWN", hint: "Move it fully down, then release." },
  ...[[0, "A / Cross (confirm / jump)"], [1, "B / Circle (menu back)"], [2, "X / Square (reload)"], [3, "Y / Triangle (switch weapon)"],
    [4, "LB / L1 (throw gas)"], [5, "RB / R1 (next menu control)"], [6, "LT / L2 (jetpack)"], [7, "RT / R2 (fire / cutlass)"],
    [8, "View / Share (scores)"], [9, "Menu / Options (quit menu)"], [12, "D-pad UP"], [13, "D-pad DOWN"], [14, "D-pad LEFT"], [15, "D-pad RIGHT"]]
    .map(([index, label]) => ({ target: "button", index: Number(index), label: `Press ${label}`, hint: "Press it once, then release." })),
];
