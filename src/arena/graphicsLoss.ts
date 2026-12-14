/**
 * When a phone takes the arena's graphics away and does not give them back.
 *
 * The owner, 2026-10-07: mid-match the picture went white, a broken-image
 * mark in its corner, while the HUD carried on to the end. That is a WebGL
 * canvas whose context was lost and never restored. Phaser recovers when the
 * browser restores it; when the browser does not, the game reloads and goes
 * back in through the same Rejoin a player uses after their phone killed the
 * app (ActiveMatchCard), and draws without graphics acceleration for the rest
 * of the session so it cannot happen again in it.
 */
const PLAIN_KEY = "ratpool.plainGraphics";
const RELOAD_KEY = "ratpool.graphicsReload";

/** Draw the arena without WebGL: this session lost its graphics once already. */
export function plainGraphics(): boolean {
  try {
    return sessionStorage.getItem(PLAIN_KEY) === "1";
  } catch {
    return false;
  }
}

/**
 * Reload into plain drawing. A staked match's room is written down so the
 * match is picked straight back up (ActiveMatchCard); nothing else is resumed.
 * Only when the flag can be kept: without it the reloaded game would try WebGL
 * again and could reload again.
 */
export function reloadForGraphics(poolRoomId?: string | null): boolean {
  try {
    sessionStorage.setItem(PLAIN_KEY, "1");
    if (poolRoomId) sessionStorage.setItem(RELOAD_KEY, JSON.stringify({ at: Date.now(), room: poolRoomId }));
    else sessionStorage.removeItem(RELOAD_KEY);
    if (sessionStorage.getItem(PLAIN_KEY) !== "1") return false;
  } catch {
    return false;
  }
  window.location.reload();
  return true;
}

function marker(): { at: number; room: string } | null {
  try {
    const m = JSON.parse(sessionStorage.getItem(RELOAD_KEY) ?? "null");
    return m && typeof m.room === "string" && Date.now() - Number(m.at) < 120_000 ? m : null;
  } catch {
    return null;
  }
}

/** A staked match is waiting to be picked back up: the landing goes straight on. */
export function graphicsReloadPending(): boolean {
  return marker() !== null;
}

/** True once, for the room the reload left, just after it. */
export function takeGraphicsReload(roomId: string): boolean {
  const m = marker();
  if (!m || m.room !== roomId) return false;
  try {
    sessionStorage.removeItem(RELOAD_KEY);
  } catch {
    /* read once anyway: the card resumes on its first mount only */
  }
  return true;
}
