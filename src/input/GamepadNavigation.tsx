import { useEffect, useRef, useState } from "react";
import { useGame } from "@/state/store";
import { defaultInputMode, getInputMode, setInputMode } from "@/arena/inputMode";
import { controllerCapture, mappedGamepads, updateControllerStatus, useControllerStatus } from "./gamepads";
import { ControllerSetup, OPEN_CONTROLLER_SETUP } from "./ControllerSetup";
import { ControllerKeyboard, setControlValue } from "./ControllerKeyboard";

type Direction = "up" | "down" | "left" | "right";
const SELECTOR = 'button, a[href], input:not([type="hidden"]), textarea, select, [role="button"], [role="tab"], [role="switch"], [role="checkbox"], [tabindex="0"]';

export function navigationScope(): HTMLElement | null {
  const dialogs = [...document.querySelectorAll<HTMLDialogElement>("dialog[open]")];
  if (dialogs.length) return dialogs[dialogs.length - 1];
  const overlays = [...document.querySelectorAll<HTMLElement>(".scrim, .private-key-overlay, [data-controller-modal]")].filter(el => el.getBoundingClientRect().width && getComputedStyle(el).display !== "none");
  if (overlays.length) return overlays[overlays.length - 1];
  const scoreboard = document.querySelector<HTMLElement>(".hud-scoreboard");
  if (scoreboard) return scoreboard;
  if (document.querySelector("[data-arena-world]")) return null;
  return document.querySelector<HTMLElement>(".stage");
}

function controls(scope: HTMLElement): HTMLElement[] {
  return [...scope.querySelectorAll<HTMLElement>(SELECTOR)].filter(el => {
    if (el.matches("canvas, :disabled, [aria-disabled='true'], [inert] *") || el.closest("[hidden], [inert], dialog:not([open])")) return false;
    const rect = el.getBoundingClientRect();
    const style = getComputedStyle(el);
    if (!rect.width || !rect.height || style.visibility === "hidden" || style.display === "none") return false;
    // Ignore controls covered by another layer, but keep clipped list items so
    // moving focus can scroll them into view.
    let clipped = rect.bottom < 0 || rect.top > innerHeight || rect.right < 0 || rect.left > innerWidth;
    for (let parent = el.parentElement; parent && parent !== scope; parent = parent.parentElement) {
      const css = getComputedStyle(parent);
      if (/(auto|scroll|hidden)/.test(css.overflow + css.overflowY + css.overflowX)) {
        const bounds = parent.getBoundingClientRect();
        const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
        if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom) clipped = true;
      }
    }
    if (!clipped) {
      const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
      if (hit && hit !== el && !el.contains(hit)) return false;
    }
    return true;
  });
}

function focusControl(el: HTMLElement) {
  document.querySelectorAll("[data-controller-focus]").forEach(node => node.removeAttribute("data-controller-focus"));
  el.dataset.controllerFocus = "true";
  el.focus({ preventScroll: true });
  el.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function initialControl(items: HTMLElement[], scope: HTMLElement) {
  if (scope.matches("dialog, .scrim, .private-key-overlay, [data-controller-modal]")) return items.find(el => el.matches("[autofocus], [data-gamepad-default]")) || items[0];
  return items.find(el => el.matches("[data-gamepad-default]")) || items.find(el => el.matches("[autofocus]")) ||
    items.find(el => el.matches(".btn--primary, .board-plate--free")) || items.find(el => !el.closest(".controller-menu-tools"));
}

function adjust(el: HTMLElement, direction: Direction): boolean {
  if (direction !== "left" && direction !== "right") return false;
  const sign = direction === "right" ? 1 : -1;
  if (el instanceof HTMLInputElement && el.type === "range") {
    const min = Number(el.min || 0), max = Number(el.max || 100), step = el.step === "any" ? (max - min) / 100 : Number(el.step || 1);
    const next = Math.max(min, Math.min(max, Number(el.value) + step * sign));
    setControlValue(el, String(Number(next.toFixed(8))));
    return true;
  }
  if (el instanceof HTMLSelectElement) {
    const index = Math.max(0, Math.min(el.options.length - 1, el.selectedIndex + sign));
    setControlValueForSelect(el, index);
    return true;
  }
  return false;
}
function setControlValueForSelect(el: HTMLSelectElement, index: number) { el.selectedIndex = index; el.dispatchEvent(new Event("change", { bubbles: true })); }

function move(items: HTMLElement[], current: HTMLElement, direction: Direction) {
  if (adjust(current, direction)) return;
  const bounds = current.getBoundingClientRect();
  const x = bounds.left + bounds.width / 2, y = bounds.top + bounds.height / 2;
  let best: HTMLElement | undefined;
  let score = Infinity;
  for (const el of items) {
    if (el === current) continue;
    const rect = el.getBoundingClientRect();
    const dx = rect.left + rect.width / 2 - x, dy = rect.top + rect.height / 2 - y;
    const forward = direction === "left" ? -dx : direction === "right" ? dx : direction === "up" ? -dy : dy;
    const cross = direction === "left" || direction === "right" ? Math.abs(dy) : Math.abs(dx);
    if (forward < 4) continue;
    const candidate = forward + cross * 2 + cross * cross / Math.max(forward, 1);
    if (candidate < score) { score = candidate; best = el; }
  }
  if (best) focusControl(best);
}

export function GamepadNavigation() {
  const { screen, go } = useGame();
  const currentRoute = useRef({ screen, go });
  currentRoute.current = { screen, go };
  const [setup, setSetup] = useState(false);
  const [typing, setTyping] = useState<HTMLInputElement | HTMLTextAreaElement | null>(null);
  const [menus, setMenus] = useState(true);
  const status = useControllerStatus();

  useEffect(() => {
    let raf = 0, nextStatus = 0, nextMove = 0;
    let directionHeld = "";
    let focused = true;
    let menuWasVisible = true;
    const history = new Map<number, { buttons: boolean[]; armed: boolean; direction: string }>();
    const setupEvent = () => setSetup(true);
    const release = () => { focused = false; history.forEach(p => { p.armed = false; }); };
    const regain = () => { focused = true; };
    const pointer = (event: PointerEvent) => {
      if (!navigationScope()) return; // the arena adapter owns live gameplay
      if (event.pointerType === "mouse") setInputMode("keyboard");
      else setInputMode("touch");
      document.querySelectorAll("[data-controller-focus]").forEach(el => el.removeAttribute("data-controller-focus"));
    };
    const keyboard = (event: KeyboardEvent) => { if (event.isTrusted && navigationScope()) setInputMode("keyboard"); };
    const visibility = () => { if (document.hidden) release(); else regain(); };
    const back = (scope: HTMLElement, items: HTMLElement[]) => {
      if (scope instanceof HTMLDialogElement) { if (scope.dispatchEvent(new Event("cancel", { cancelable: true }))) scope.close(); return; }
      const button = items.find(el => el.matches(".bar__back")) || items.find(el => /^(go back|back|cancel|close|keep fighting|skip|not now|leave queue|leave room|main menu)/i.test(el.getAttribute("aria-label") || el.textContent?.trim() || ""));
      if (button) { button.click(); return; }
      const { screen: page, go: navigate } = currentRoute.current;
      if (["profile", "store", "settings", "leaderboard", "character", "results", "modeselect"].includes(page)) navigate("hub");
      else if (page === "hub") navigate("modeselect");
      else if (page === "wallet") navigate("landing");
    };
    const poll = (now: number) => {
      raf = requestAnimationFrame(poll);
      if (now >= nextStatus) { updateControllerStatus(); nextStatus = now + 200; }
      const scope = navigationScope();
      const isMenu = !!scope;
      if (isMenu !== menuWasVisible) { menuWasVisible = isMenu; setMenus(isMenu); }
      if (scope && getInputMode() === "gamepad" && !controllerCapture.active) {
        const active = document.activeElement as HTMLElement | null;
        if (!active || active === scope || !scope.contains(active) || active.matches(":disabled") || !active.getBoundingClientRect().width) {
          const first = initialControl(controls(scope), scope);
          if (first) focusControl(first);
        }
      }
      const pads = mappedGamepads();
      const connected = new Set(pads.map(p => p.index));
      for (const index of history.keys()) if (!connected.has(index)) history.delete(index);
      if (!document.querySelector("[data-arena-world]") && !pads.some(p => p.mapping === "standard") && getInputMode() === "gamepad") {
        setInputMode(defaultInputMode());
        document.querySelectorAll("[data-controller-focus]").forEach(el => el.removeAttribute("data-controller-focus"));
      }
      for (const pad of pads) {
        if (pad.mapping !== "standard") continue;
        const buttons = pad.buttons.map(b => b.pressed || b.value > .5);
        const x = Number.isFinite(pad.axes[0]) ? pad.axes[0] : 0, y = Number.isFinite(pad.axes[1]) ? pad.axes[1] : 0;
        const direction: Direction | "" = buttons[12] ? "up" : buttons[13] ? "down" : buttons[14] ? "left" : buttons[15] ? "right" :
          Math.max(Math.abs(x), Math.abs(y)) > .55 ? Math.abs(x) > Math.abs(y) ? x < 0 ? "left" : "right" : y < 0 ? "up" : "down" : "";
        const active = buttons.some(Boolean) || !!direction;
        let previous = history.get(pad.index);
        if (!previous) {
          previous = { buttons: [...buttons], armed: !active, direction };
          history.set(pad.index, previous);
          // Browsers may first expose a controller while its activation button
          // is held. Show focus immediately, then require release before select.
          if (active && scope && focused && !document.hidden && !controllerCapture.active) {
            const first = initialControl(controls(scope), scope);
            setInputMode("gamepad");
            if (first) focusControl(first);
          }
        }
        const press = (index: number) => !!buttons[index] && !previous.buttons[index];
        const newDirection = !!direction && previous.direction !== direction;
        if (!active) previous.armed = true;
        if (!focused || document.hidden || controllerCapture.active) previous.armed = false;
        else if (scope && previous.armed && (newDirection || buttons.some((down, index) => down && !previous!.buttons[index]) || (direction && now >= nextMove))) {
          const items = controls(scope);
          const current = items.includes(document.activeElement as HTMLElement) ? document.activeElement as HTMLElement : undefined;
          const first = current || initialControl(items, scope);
          const activating = getInputMode() !== "gamepad";
          setInputMode("gamepad");
          if (first) {
            if (!current || activating) focusControl(first);
            else if (press(1)) back(scope, items);
            else if (press(4) || press(5)) {
              const index = items.indexOf(first);
              focusControl(items[(index + (press(5) ? 1 : items.length - 1)) % items.length]);
            }
            else if (press(0)) {
              if (first instanceof HTMLInputElement && !["range", "checkbox", "radio", "button", "submit", "reset", "color", "file"].includes(first.type) || first instanceof HTMLTextAreaElement) {
                if (!(first as HTMLInputElement).readOnly) setTyping(first as HTMLInputElement | HTMLTextAreaElement);
              } else first.click();
            } else if (direction) move(items, first, direction);
          }
          if (direction) { nextMove = now + (directionHeld !== direction || newDirection ? 320 : 120); directionHeld = direction; }
        }
        if (!direction) directionHeld = "";
        previous.buttons = buttons;
        previous.direction = direction;
      }
    };
    window.addEventListener(OPEN_CONTROLLER_SETUP, setupEvent);
    window.addEventListener("blur", release);
    window.addEventListener("focus", regain);
    window.addEventListener("pointerdown", pointer, true);
    window.addEventListener("keydown", keyboard, true);
    document.addEventListener("visibilitychange", visibility);
    raf = requestAnimationFrame(poll);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener(OPEN_CONTROLLER_SETUP, setupEvent);
      window.removeEventListener("blur", release);
      window.removeEventListener("focus", regain);
      window.removeEventListener("pointerdown", pointer, true);
      window.removeEventListener("keydown", keyboard, true);
      document.removeEventListener("visibilitychange", visibility);
      document.querySelectorAll("[data-controller-focus]").forEach(el => el.removeAttribute("data-controller-focus"));
    };
  }, []);

  return <>
    {menus && status.state === "setup" && <div className="controller-menu-tools">
      <span>Controller detected: button setup needed</span>
      <button type="button" className="btn" data-gamepad-secondary onClick={() => setSetup(true)}>Controller setup</button>
    </div>}
    <ControllerSetup open={setup} onClose={() => setSetup(false)} />
    <ControllerKeyboard target={typing} onClose={() => setTyping(null)} />
  </>;
}
