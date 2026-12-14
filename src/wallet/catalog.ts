/**
 * Recognise Google's OAuth return before Privy consumes the URL parameters.
 * Landing lets the player through without asking for another tap.
 */
export function returningFromSignIn(): boolean {
  try {
    return new URLSearchParams(window.location.search).has("privy_oauth_code");
  } catch {
    return false;
  }
}
