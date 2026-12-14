/** Gross percentages of the collected pot, before deducting any fee.
 * Every bracket leaves 10% for the platform and pays at least 1.5 entries. */
export const POOL_BRACKETS = [
  { min: 2, prizes: [90] },
  { min: 4, prizes: [52, 38] },
  { min: 7, prizes: [40, 28, 22] },
  { min: 10, prizes: [32, 24, 19, 15] },
  { min: 14, prizes: [27, 21, 17, 14, 11] },
  { min: 19, prizes: [23, 19, 16, 13, 11, 8] },
  { min: 25, prizes: [20, 18, 16, 12, 10, 8, 6] },
] as const;

export const PAID_RANKS = POOL_BRACKETS.length;

export function grossShares(stakers: number): readonly number[] {
  if (!Number.isInteger(stakers) || stakers > 40) return [];
  for (let i = POOL_BRACKETS.length - 1; i >= 0; i--) {
    if (stakers >= POOL_BRACKETS[i].min) return POOL_BRACKETS[i].prizes;
  }
  return [];
}

export function paidPlaces(stakers: number): number {
  return grossShares(stakers).length;
}

export function placeShares(stakers: number): number[] {
  return grossShares(stakers).map(percent => percent / 90);
}

export function scoreless(rows: readonly { score: number; kills: number }[]): boolean {
  return rows.length >= 2 && rows.every(r => r.score === 0 && r.kills === 0);
}
