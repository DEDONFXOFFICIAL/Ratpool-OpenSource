import { IN_APP } from "./appShell";
import { ROOM_SERVER_URL } from "@/net/config";
import { INVITE_CODE_RE } from "@/chain/db";
import { registerPlugin } from "@capacitor/core";

interface PlayInstallDetails { referrer?: string; installedAtSeconds?: number }
const InstallInvite = registerPlugin<{ getReferrer(): Promise<PlayInstallDetails> }>("InstallInvite");

/** Same 30-day invite window as the website; never treat a timestamp in the
 * future, an organic Play install or arbitrary URL data as an invite code. */
export function playInstallInvite(details: PlayInstallDetails, now = Date.now()): string | null {
  if (typeof details.referrer !== "string" || details.referrer.length > 2048 ||
      typeof details.installedAtSeconds !== "number" || !Number.isSafeInteger(details.installedAtSeconds)) return null;
  const at = details.installedAtSeconds * 1000;
  if (at <= 0 || now < at || now - at > 30 * 24 * 3600 * 1000) return null;
  const code = new URLSearchParams(details.referrer).get("ref")?.toUpperCase();
  return code && INVITE_CODE_RE.test(code) ? code : null;
}

/**
 * The invite a new player installed the app with (owner, 2026-09-30: a friend
 * who follows an invite link and downloads the app should find the code
 * already filled in, since some would skip typing it).
 *
 * The app cannot read the browser's storage, where the website keeps the code
 * (site/src/main.ts), so the website hands it over two ways when the download
 * is tapped. Play installs also retain the code via Install Referrer. Order:
 *
 *   1. Google Play's install referrer, cached by the native plugin per install.
 *   2. The clipboard: the site copies "RatPool invite code: ABC123". Exact,
 *      unless something else was copied since.
 *   3. The room server (server/src/index.ts, /invite): the site records the
 *      code against the network and the phone's screen; asked from the same
 *      network on the same screen, it answers only when that is unambiguous.
 *
 * Null when neither knows. Only inside the Android app: a browser that opened
 * the invite link has the code already (savedInviteCode).
 */
export async function arrivalInvite(): Promise<string | null> {
  if (!IN_APP) return null;
  try {
    const code = playInstallInvite(await InstallInvite.getReferrer());
    if (code) return code;
  } catch {
    // Older shells and website installs can still recover through fallbacks.
  }
  try {
    const { Clipboard } = await import("@capacitor/clipboard");
    const { value } = await Clipboard.read();
    const code = /RatPool invite code:\s*([A-Za-z0-9]{6})/.exec(value ?? "")?.[1]?.toUpperCase();
    if (code && INVITE_CODE_RE.test(code)) return code;
  } catch {
    // Nothing on the clipboard, or not text.
  }
  if (!ROOM_SERVER_URL) return null;
  try {
    const res = await fetch(`${ROOM_SERVER_URL}/invite/claim`, {
      method: "POST",
      headers: { "content-type": "text/plain" },
      body: JSON.stringify({ screen: screenSignature() }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { code?: unknown };
    const code = typeof data.code === "string" ? data.code.toUpperCase() : null;
    return code && INVITE_CODE_RE.test(code) ? code : null;
  } catch {
    return null;
  }
}

/**
 * The phone's screen as "<short side>x<long side>@<pixel ratio>". The website
 * sends the same string (site/src/main.ts), and it reads the same in a
 * portrait browser and this landscape app, hence the sides are sorted.
 */
export function screenSignature(): string {
  const w = Math.round(screen.width);
  const h = Math.round(screen.height);
  return `${Math.min(w, h)}x${Math.max(w, h)}@${Math.round(devicePixelRatio * 100) / 100}`;
}
