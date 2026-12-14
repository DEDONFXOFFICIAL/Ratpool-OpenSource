// Observation only. These positions have no body, team, health, seat or score.
// Never feed review data into combat validation, match results or suspensions.
type Point = { x: number; y: number };
export type DecoyField = { since: number; points: Point[] };
export type AimReview = { lastField: number; times: number[]; total: number; peak: number };
export const FIELD_MS = 4000;
export { REVIEW_AT } from "../state/reviewThreshold.js";

export function placeDecoys(spawns: readonly Point[], players: number, now: number): DecoyField {
  const points: Point[] = [];
  const pool = spawns.slice();
  for (let n = 0; n < Math.floor(players / 2) && pool.length; n++) {
    const [p] = pool.splice(Math.floor(Math.random() * pool.length), 1);
    points.push({ x: p.x + Math.floor(Math.random() * 97) - 48, y: p.y - 36 - Math.floor(Math.random() * 105) });
  }
  return { since: now, points };
}

// At most one observation per layout, even for a whole burst or a repeated
// direct claim. Stale layouts and shots fired before delivery don't qualify.
export function recordAim(previous: AimReview | undefined, field: DecoyField, now: number): AimReview | undefined {
  if (previous?.lastField === field.since || now - field.since < 150 || now - field.since >= FIELD_MS) return;
  const times = previous?.times.filter(t => t > now - 60_000) ?? [];
  times.push(now);
  return { lastField: field.since, times, total: (previous?.total ?? 0) + 1, peak: Math.max(previous?.peak ?? 0, times.length) };
}

// Only deliberate-looking centre lines. Ignore ordinary level fire, spread
// pellets and the entire line when a real fighter could have been the target.
export function aimedAtDecoy(field: DecoyField, origin: Point, angle: number, range: number, rivals: () => Point[]) {
  const dx = Math.cos(angle), dy = Math.sin(angle);
  if (Math.abs(dy) < .12 || Math.abs(dx) < .08) return false;
  function aligned(p: Point, width: number, start: number, end: number) {
    const x = p.x - origin.x, y = p.y - origin.y;
    const along = x * dx + y * dy;
    return along >= start && along <= end && Math.abs(x * dy - y * dx) < width;
  }
  return field.points.some(p => aligned(p, 8, 150, Math.min(980, range))) &&
    !rivals().some(p => aligned(p, 85, 0, range + 100));
}
