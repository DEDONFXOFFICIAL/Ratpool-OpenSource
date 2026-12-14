import { useSyncExternalStore } from "react";

export type InputMode = "touch" | "keyboard" | "gamepad";

function defaultMode(): InputMode {
  return typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches ? "touch" : "keyboard";
}

let mode = defaultMode();
const listeners = new Set<() => void>();

export const getInputMode = () => mode;
export const defaultInputMode = defaultMode;

export function setInputMode(next: InputMode) {
  if (next === mode) return;
  mode = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

export function useInputMode(): InputMode {
  return useSyncExternalStore(subscribe, getInputMode);
}
