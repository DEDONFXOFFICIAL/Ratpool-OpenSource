import { IN_APP } from "./appShell";

/**
 * A phone or tablet browser — not the app, not a desktop.
 *
 * The live game on handhelds is the Android app: in a mobile browser the
 * sign-in, the full-screen stage and the controls are all second-best, and
 * testers were ending up there. So a handheld browser is sent to the app, and
 * desktop stays exactly as it is.
 *
 * iPadOS reports itself as a Mac; a Mac with a touch screen is an iPad.
 */
export function handheldBrowser(): boolean {
  if (IN_APP || typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  const uaData = (navigator as Navigator & { userAgentData?: { mobile?: boolean } }).userAgentData;
  if (uaData?.mobile) return true;
  if (/Android|iPhone|iPad|iPod|Mobile|Tablet|Silk|Kindle/i.test(ua)) return true;
  return /Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
}

export function appleHandheld(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent;
  return /iPhone|iPad|iPod/i.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
}
