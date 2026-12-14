import { Capacitor } from "@capacitor/core";

/**
 * True inside the Android app (the game bundled in a native shell), false on
 * the website. The same build of the game runs in both; only this changes.
 */
export const IN_APP: boolean = Capacitor.isNativePlatform();

/** Fired on window to re-mount Privy alone (SolanaProviders listens). */
export const PRIVY_REMOUNT_EVENT = "ratpool:privy-remount";

/**
 * When this app last sent the player to Google. A sign-in link is taken only
 * within this long of it, and only until the sign-in completes: any app on
 * the phone, or any link a player is sent, can open ratpool://auth, and an
 * unasked one reloaded the game, taking a player out of a paid match
 * (security review, 2026-10-13). Not used up by the first link: a false one
 * arriving first then turned the real one away (round two).
 */
const SIGN_IN_STARTED_KEY = "ratpool:sign-in-started";
const SIGN_IN_LINK_MS = 15 * 60_000;

/** Noted as the player leaves for Google (PrivyShell). */
export function noteSignInStarted(): void {
  try {
    localStorage.setItem(SIGN_IN_STARTED_KEY, String(Date.now()));
  } catch {
    /* storage unavailable: the link will be turned away, and sign-in tried again */
  }
}

/** Signed in: no link is waited for any more (PrivyShell). */
export function noteSignedIn(): void {
  try {
    localStorage.removeItem(SIGN_IN_STARTED_KEY);
  } catch {
    /* storage unavailable: the note expires on its own */
  }
}

/** Whether a sign-in this app started is still waiting for its link. */
function signInWaiting(): boolean {
  try {
    const at = Number(localStorage.getItem(SIGN_IN_STARTED_KEY));
    return at > 0 && Date.now() - at < SIGN_IN_LINK_MS;
  } catch {
    return false;
  }
}

/**
 * Finish a Google sign-in that happened outside the game.
 *
 * Google's page opens in a secure tab over the game (MainActivity), and Privy
 * sends the result to https://www.ratpool.example/app-auth, which redirects
 * straight into the app as ratpool://auth?privy_oauth_code=... (api/app-auth.ts);
 * Capacitor reports that as `appUrlOpen`. The sign-in was started in this web
 * view, so its half of the handshake is in this web view's storage: putting the
 * returned parameters on our own URL and re-mounting Privy lets it complete,
 * exactly as it does on the web after Google redirects back, but without
 * reloading the game. Privy clears the parameters once it has used them; if
 * they are still there after a while, fall back to a full reload.
 */
export async function installAppShell(): Promise<void> {
  if (!IN_APP) return;
  const { App } = await import("@capacitor/app");
  const complete = (url: string | undefined) => {
    if (!url) return;
    try {
      const link = new URL(url);
      if (!link.searchParams.has("privy_oauth_code") || !link.searchParams.has("privy_oauth_state")) return;
      const here = new URL(window.location.href);
      if (here.search === link.search) return; // already applied
      if (!signInWaiting()) return; // not a sign-in this app started, or done
      here.search = link.search;
      window.history.replaceState(window.history.state, "", here.toString());
      window.dispatchEvent(new Event(PRIVY_REMOUNT_EVENT));
      window.setTimeout(() => {
        if (new URL(window.location.href).searchParams.has("privy_oauth_code")) window.location.reload();
      }, 10_000);
    } catch {
      /* not a link we handle */
    }
  };
  await App.addListener("appUrlOpen", ({ url }) => complete(url));
  // The phone may have closed the app while Google was open; then the link
  // starts it fresh rather than arriving as an event.
  complete((await App.getLaunchUrl())?.url);
}
