/** Match clock shared by the room, client and settlement checks. */
export const COUNTDOWN_SECONDS = 5;
export const MATCH_SECONDS = 600; // 10 minutes of pool combat

/** New pools use the confirmed roster. Every tier gets ten minutes at 25+. */
export function matchSecondsFor(_tierId: string | null | undefined, stakers = 40): number {
  if (stakers >= 2 && stakers < 25) {
    return 60 * (stakers < 4 ? 3 : stakers < 7 ? 4 : stakers < 10 ? 5
      : stakers < 15 ? 6 : stakers < 20 ? 7 : 8);
  }
  return MATCH_SECONDS;
}

/** Only for pre-v7 rooms already opened under the old settlement policy. */
export function legacyMatchSecondsFor(tierId: string | null | undefined): number {
  return tierId === "t1" || tierId === "t2" ? 300 : MATCH_SECONDS;
}
