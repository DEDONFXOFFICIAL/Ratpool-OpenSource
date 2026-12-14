import { Capacitor } from "@capacitor/core";
import { App } from "@capacitor/app";

/**
 * Calls `cb(true)` when the game leaves the screen (the app minimised, the
 * phone locked, another tab) and `cb(false)` when it comes back.
 *
 * Owner, 2026-09-30: the music kept playing with the game minimised. The
 * browser says so through visibilitychange; the Android app says so through
 * its app state, which is the one that fires when the app goes to the
 * background. Both are listened to, so either is enough, and the callbacks
 * treat a repeat as nothing.
 */
export function onBackground(cb: (hidden: boolean) => void): void {
  if (typeof document === "undefined") return;
  document.addEventListener("visibilitychange", () => cb(document.hidden));
  if (Capacitor.isNativePlatform()) {
    void App.addListener("appStateChange", ({ isActive }) => cb(!isActive)).catch(() => {});
  }
}
