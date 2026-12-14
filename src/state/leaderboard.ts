// Lifetime placement skulls are separate from money and Free Play totals.
// Default placement schedules are shared with the API through skulls.ts.

import { readSealed, writeSealed } from "./integrity";
import { SKULLS_BY_RANK, SKULLS_CONSOLATION, skullsForRank } from "./skulls";

// The values live in skulls.ts, which the server functions share.
export { SKULLS_BY_RANK, SKULLS_CONSOLATION, skullsForRank };

const KEY = "ratpool.skulls";

/** How many places the public board shows. */
import { BOARD_SIZE, type Board, type BoardRow } from "./boardTypes";
export { BOARD_SIZE, type Board, type BoardRow };

/**
 * Skulls are a public ranking, so they are worth forging even though they are
 * not money — a board anybody can type themselves onto is not a board. Sealed,
 * and an unsealed total is refused rather than trusted.
 */
export function loadSkulls(): number {
  const n = readSealed<number>(KEY, 0, "reject");
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.floor(n) : 0;
}

export function saveSkulls(n: number) {
  writeSealed(KEY, Math.max(0, Math.floor(n)));
}

// ---------------------------------------------------------------- population

// The rest of the ladder, until there is a server holding it.
//
// Generated rather than listed, and generated *deterministically*: the same
// seed gives the same 260 rats with the same totals on every render, every
// reload and every device. A board that reshuffles itself between visits is not
// a board, it is a slot machine, and the player would never be able to tell
// whether the twelve places they gained were theirs or the noise's.

const FIRST = [
  "Drain", "Moldy", "Sewer", "Gutter", "Plague", "Ninja", "Trash", "Bubonic",
  "Scurry", "Cheese", "Rust", "Grime", "Sludge", "Whisker", "Tunnel", "Vermin",
  "Soot", "Brine", "Cinder", "Muck", "Iron", "Ash", "Hollow", "Copper",
];
const SECOND = [
  "Dweller", "Mitch", "King", "Ghost", "Rat", "Whiskers", "Panda", "Bob",
  "X", "Thief", "Fang", "Runner", "Baron", "Jaw", "Claw", "Prophet",
  "Widow", "Duke", "Snitch", "Wretch", "Saint", "Bandit",
];

/** How many simulated rats sit on the ladder. Comfortably more than {@link BOARD_SIZE}. */
const POPULATION = 260;

/** Mulberry32 — small, fast, and identical everywhere. */
function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

let cachedField: { name: string; skulls: number }[] | null = null;

function field(): { name: string; skulls: number }[] {
  if (cachedField) return cachedField;
  const r = rng(0x5a7c001);
  const used = new Set<string>();
  const out: { name: string; skulls: number }[] = [];
  for (let i = 0; i < POPULATION; i++) {
    let name = "";
    // Names collide at this size, and two identical rows on a ranked board look
    // like a rendering bug rather than a coincidence.
    for (let tries = 0; tries < 40; tries++) {
      const a = FIRST[Math.floor(r() * FIRST.length)];
      const b = SECOND[Math.floor(r() * SECOND.length)];
      const n = tries > 12 ? `${a}${b}${i}` : `${a}${b}`;
      if (!used.has(n)) {
        name = n;
        break;
      }
    }
    used.add(name);

    // A steep head and a long tail: a handful of rats far out in front, a dense
    // middle, and a floor at one match played. Real ladders look like this, and
    // it is what makes climbing out of the pack feel like it cost something.
    const t = i / POPULATION;
    const skulls = Math.round(9400 * Math.pow(1 - t, 3.1) + 40 + r() * 260);
    out.push({ name, skulls });
  }
  out.sort((a, b) => b.skulls - a.skulls);
  cachedField = out;
  return out;
}

/**
 * The board as the player sees it.
 *
 * Ties break on name, never on who is asking. It would be easy — and quietly
 * dishonest — to seat the player above everyone they are level with; a player
 * who works out that their rank moves when nothing else did stops trusting the
 * number entirely.
 */
export function buildBoard(selfName: string, selfSkulls: number): Board {
  const rows = [
    ...field().map((f) => ({ ...f, isSelf: false })),
    { name: selfName || "You", skulls: selfSkulls, isSelf: true },
  ];
  rows.sort((a, b) => b.skulls - a.skulls || a.name.localeCompare(b.name));

  const ranked: BoardRow[] = rows.map((r, i) => ({ ...r, rank: i + 1 }));
  const self = ranked.find((r) => r.isSelf)!;
  return {
    top: ranked.slice(0, BOARD_SIZE),
    self,
    total: ranked.length,
    selfOffBoard: self.rank > BOARD_SIZE,
  };
}
