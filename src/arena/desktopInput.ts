import { useEffect, useRef } from "react";
import { sfx } from "@/audio/sfx";
import { getSettings } from "@/state/settings";
import { arenaInput, hudStore, resetInput } from "./shared";
import { defaultInputMode, getInputMode, setInputMode, type InputMode } from "./inputMode";
import { mappedGamepads, type Pad } from "@/input/gamepads";

/** Client coordinates, converted through the actual canvas and camera by the scene. */
export const mouseAim = { x: 0, y: 0, active: false };
export const CONTROL_ACTIVITY = "ratpool:control-activity";

function releaseControls() {
  const zoom = arenaInput.zoom;
  resetInput();
  arenaInput.zoom = zoom;
  mouseAim.active = false;
}

function textEntry(target: EventTarget | null) {
  return target instanceof Element && !!target.closest("input, textarea, select, [contenteditable='true']");
}

function inWorld(target: EventTarget | null) {
  return target instanceof Element && !!target.closest("[data-arena-world]");
}

function inArena(target: EventTarget | null) {
  return target instanceof Element && !!target.closest("[data-arena-game]");
}

/** Radial dead zone prevents drift without making diagonal sticks faster. */
export function stick(x = 0, y = 0): [number, number] {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return [0, 0];
  const length = Math.hypot(x, y);
  if (length <= 0.18) return [0, 0];
  const scale = Math.min(1, (length - 0.18) / 0.82) / length;
  return [x * scale, y * scale];
}

interface ControlOptions {
  enabled: boolean;
  blocked: boolean;
  onMenu: () => void;
  onScores: () => void;
  onHelp: () => void;
}

/** One owner at a time: an idle controller never overwrites keyboard or touch. */
export function useArenaControls(options: ControlOptions) {
  const current = useRef(options);
  current.current = options;
  useEffect(() => {
    if (options.enabled && options.blocked) releaseControls();
  }, [options.enabled, options.blocked]);

  useEffect(() => {
    if (!options.enabled) return;
    const keys = new Set<string>();
    const pads = new Map<number, { signature: string; buttons: boolean[]; armed: boolean; gameReady: boolean }>();
    let activePad = -1;
    let focused = true;
    let frame = 0;

    const activity = (action: string) => window.dispatchEvent(new CustomEvent(CONTROL_ACTIVITY, { detail: action }));
    const take = (next: InputMode) => {
      if (getInputMode() !== next || (next !== "gamepad" && activePad >= 0)) {
        keys.clear();
        releaseControls();
        setInputMode(next);
      }
      if (next !== "gamepad") activePad = -1;
      sfx.unlock();
    };
    const keyboardMove = () => {
      const left = keys.has("KeyA") || keys.has("ArrowLeft");
      const right = keys.has("KeyD") || keys.has("ArrowRight");
      const up = keys.has("KeyW") || keys.has("ArrowUp") || keys.has("Space");
      const down = keys.has("KeyS") || keys.has("ArrowDown");
      arenaInput.moveX = Number(right) - Number(left);
      arenaInput.dirX = arenaInput.moveX;
      arenaInput.dirY = up ? -1 : down ? 1 : 0;
      arenaInput.thrusting = up || down;
      arenaInput.crouch = down;
    };
    const zoom = (amount: number) => {
      arenaInput.zoom = Math.max(0.9, Math.min(2.6, arenaInput.zoom + amount));
    };
    const keyDown = (event: KeyboardEvent) => {
      // Native dialogs own Escape, focus navigation and button activation.
      if (event.target instanceof Element && event.target.closest("dialog[open]")) return;
      if (textEntry(event.target) || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.code === "Escape") {
        if (!event.repeat) { event.preventDefault(); keys.clear(); releaseControls(); current.current.onMenu(); }
        return;
      }
      if (event.code === "Tab") {
        event.preventDefault();
        if (!event.repeat) { keys.clear(); releaseControls(); current.current.onScores(); }
        return;
      }
      if (event.code === "KeyH") {
        event.preventDefault();
        if (!event.repeat) { keys.clear(); releaseControls(); current.current.onHelp(); }
        return;
      }
      if (!/^(Key[ADWSRQG]|Arrow(Left|Right|Up|Down)|Space|Equal|Minus|Numpad(Add|Subtract))$/.test(event.code)) return;
      if (current.current.blocked) return;
      if (event.target instanceof Element && event.target.closest("button") && event.code === "Space") return;
      event.preventDefault();
      focused = true;
      take("keyboard");
      keys.add(event.code);
      keyboardMove();
      if (!event.repeat) {
        if (event.code === "KeyR") arenaInput.wantReload = true;
        if (event.code === "KeyQ") arenaInput.wantSwitch = true;
        if (event.code === "KeyG") arenaInput.wantGrenade = true;
        if (event.code === "Equal" || event.code === "NumpadAdd") zoom(0.15);
        if (event.code === "Minus" || event.code === "NumpadSubtract") zoom(-0.15);
        activity("keyboard");
      }
    };
    const keyUp = (event: KeyboardEvent) => {
      keys.delete(event.code);
      if (getInputMode() === "keyboard" && !current.current.blocked) keyboardMove();
    };
    const pointerMove = (event: PointerEvent) => {
      if (event.pointerType !== "mouse" || current.current.blocked || !focused) return;
      if (!inWorld(event.target)) {
        mouseAim.active = false;
        if (getInputMode() === "keyboard") arenaInput.firing = arenaInput.aiming = false;
        return;
      }
      take("keyboard");
      mouseAim.x = event.clientX;
      mouseAim.y = event.clientY;
      mouseAim.active = true;
    };
    const pointerDown = (event: PointerEvent) => {
      focused = true;
      if (current.current.blocked || textEntry(event.target)) return;
      if (event.pointerType !== "mouse") {
        // Capture runs before the existing touch widgets write their input.
        if (inWorld(event.target) || (event.target instanceof Element && event.target.closest("[data-hud-control]"))) take("touch");
        return;
      }
      if (event.button === 2 && inArena(event.target)) {
        // Own the secondary click during gameplay, including over HUD icons.
        // Capture prevents those icons also firing their primary action.
        event.preventDefault();
        event.stopPropagation();
        take("keyboard");
        document.querySelector<HTMLCanvasElement>("[data-arena-world] canvas")?.focus({ preventScroll: true });
        arenaInput.wantReload = true;
        activity("mouse");
        return;
      }
      if (!inWorld(event.target)) return;
      // A canvas click returns keyboard focus from a HUD button or dialog.
      // Otherwise Space activates that old button instead of the jetpack.
      if (event.target instanceof Element) {
        event.target.closest("[data-arena-world]")?.querySelector("canvas")?.focus({ preventScroll: true });
      }
      take("keyboard");
      pointerMove(event);
      if (event.button === 0) {
        if (hudStore.weaponKind === "MELEE") { arenaInput.wantMelee = true; activity("melee"); }
        else arenaInput.firing = true;
      }
      activity("mouse");
    };
    const pointerUp = (event: PointerEvent) => {
      if (event.pointerType === "mouse" && event.button === 0 && getInputMode() === "keyboard") arenaInput.firing = false;
    };
    const contextMenu = (event: MouseEvent) => {
      if (!current.current.blocked && !textEntry(event.target) && inArena(event.target)) event.preventDefault();
    };
    const letGo = () => {
      focused = false;
      keys.clear();
      releaseControls();
      for (const state of pads.values()) state.armed = false;
    };
    const pointerCancel = (event: PointerEvent) => {
      // Touch widgets release their own finger; cancelling one must not stop
      // the other thumb. Mouse cancellation releases the desktop trigger.
      if (event.pointerType === "mouse") letGo();
    };
    const focus = () => { focused = true; };
    const visibility = () => { if (document.hidden) letGo(); else focus(); };
    const disconnect = (event: GamepadEvent) => {
      pads.delete(event.gamepad.index);
      if (activePad !== event.gamepad.index) return;
      activePad = -1;
      releaseControls();
      if (getInputMode() === "gamepad") setInputMode(defaultInputMode());
    };
    const poll = () => {
      frame = requestAnimationFrame(poll);
      const blocked = current.current.blocked || textEntry(document.activeElement);
      if (blocked) { keys.clear(); releaseControls(); }
      const connected: Pad[] = mappedGamepads();
      if (activePad >= 0 && !connected.some(pad => pad?.connected && pad.index === activePad)) {
        activePad = -1;
        releaseControls();
        if (getInputMode() === "gamepad") setInputMode(defaultInputMode());
      }
      for (const pad of connected) {
        // Native and calibrated pads both arrive in standard button positions.
        if (!pad?.connected || pad.mapping !== "standard") continue;
        const [lx, ly] = stick(pad.axes[0], pad.axes[1]);
        const [rx, ry] = stick(pad.axes[2], pad.axes[3]);
        const buttons = pad.buttons.map(button => button.pressed || button.value > 0.5);
        const active = !!(lx || ly || rx || ry || buttons.some(Boolean));
        const signature = [lx, ly, rx, ry, ...buttons].join(",");
        let previous = pads.get(pad.index);
        if (!previous) {
          previous = { signature, buttons: [...buttons], armed: !active, gameReady: !active };
          pads.set(pad.index, previous);
        }
        const pressed = (index: number) => !!buttons[index] && !previous.buttons[index];
        const changed = signature !== previous.signature;
        if (!active) { previous.armed = true; previous.gameReady = true; }
        const armed = previous.armed;
        if (!focused || document.hidden || textEntry(document.activeElement)) {
          previous.armed = false;
        } else if (armed) {
          if (active && changed) { take("gamepad"); activePad = pad.index; activity("gamepad"); }
          if (getInputMode() === "gamepad" && activePad === pad.index) {
            if (pressed(9)) current.current.onMenu();
            if (pressed(8)) current.current.onScores();
            if (pressed(11)) current.current.onHelp();
            if (pressed(9) || pressed(8) || pressed(11) || blocked || current.current.blocked) {
              previous.gameReady = false;
              keys.clear();
              releaseControls();
            } else if (previous.gameReady) {
              arenaInput.moveX = lx;
              arenaInput.dirX = lx;
              arenaInput.dirY = buttons[0] || buttons[6] ? (ly > 0.5 ? ly : -1) : ly;
              arenaInput.thrusting = !!buttons[0] || !!buttons[6] || Math.abs(ly) > 0.55;
              arenaInput.crouch = ly > 0.5;
              const settings = getSettings();
              if (rx || ry) {
                arenaInput.aimX = rx * (settings.invertX ? -1 : 1);
                arenaInput.aimY = ry * (settings.invertY ? -1 : 1);
              }
              // Retain the right stick's last direction when it returns to rest.
              arenaInput.aiming = true;
              arenaInput.firing = !!buttons[7] && hudStore.weaponKind !== "MELEE";
              if (pressed(7) && hudStore.weaponKind === "MELEE") {
                arenaInput.wantMelee = true;
                activity("melee");
              }
              if (pressed(2)) arenaInput.wantReload = true;
              if (pressed(3)) arenaInput.wantSwitch = true;
              if (pressed(4)) arenaInput.wantGrenade = true;
              if (pressed(12)) zoom(0.15);
              if (pressed(13)) zoom(-0.15);
            }
          }
        }
        previous.signature = signature;
        previous.buttons = buttons;
      }
    };

    window.addEventListener("keydown", keyDown);
    window.addEventListener("keyup", keyUp);
    window.addEventListener("pointermove", pointerMove);
    window.addEventListener("pointerdown", pointerDown, true);
    window.addEventListener("pointerup", pointerUp);
    window.addEventListener("contextmenu", contextMenu);
    window.addEventListener("pointercancel", pointerCancel);
    window.addEventListener("blur", letGo);
    window.addEventListener("focus", focus);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("gamepaddisconnected", disconnect);
    frame = requestAnimationFrame(poll);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener("keydown", keyDown);
      window.removeEventListener("keyup", keyUp);
      window.removeEventListener("pointermove", pointerMove);
      window.removeEventListener("pointerdown", pointerDown, true);
      window.removeEventListener("pointerup", pointerUp);
      window.removeEventListener("contextmenu", contextMenu);
      window.removeEventListener("pointercancel", pointerCancel);
      window.removeEventListener("blur", letGo);
      window.removeEventListener("focus", focus);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("gamepaddisconnected", disconnect);
      keys.clear();
      releaseControls();
    };
  }, [options.enabled]);
}
