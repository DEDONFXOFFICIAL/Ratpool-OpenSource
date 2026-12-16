import type { RankedPlayer } from "@/state/types";

// ---- GDD §12 combat balance (proposed defaults) ----
export const PLAYER_HP = 100;
export const JETPACK_MAX = 100;
// A full tank is five seconds of continuous flight, and just under four on the
// ground to fill it again.
//
// The owner asked for a burn that lasts noticeably longer than the 2.9s it
// used to. At 10400 wide, crossing open ground takes air time that a
// three-second tank could not buy.
//
// Refill stays slower than the burn and still only runs while grounded, so
// flight remains something you spend rather than something you have.
export const JETPACK_DRAIN = 20; // units/sec while flying — 5.0s from full
export const JETPACK_REFILL = 26; // units/sec grounded — 3.8s from empty
// Score comes from exactly two places: holding the live zone, and killing.
// The zone is the objective (the owner's call): five points a second, so a base kill
// is worth two seconds of holding it, and every rat in the room has a reason
// to push into the same small patch of ground and fight over it. At one point
// a second the zone paid so little next to a kill that nobody went for it.
export const KILL_POINTS = 10;
export const STREAK_WINDOW_MS = 4000;
export const STREAK_BONUS_CAP = 4;
export type KillStreak = { count: number; expiresAt: number };

export function streakBonus(count: number) {
  return Math.min(STREAK_BONUS_CAP, Math.max(0, count - 1));
}

/** Only called for credited eliminations. Each scorer owns their own rolling deadline. */
export function creditKill(scorer: { kills: number; score: number; streak?: KillStreak }, now: number) {
  const previous = scorer.streak;
  const count = previous && now < previous.expiresAt ? previous.count + 1 : 1;
  scorer.kills++;
  scorer.score += KILL_POINTS + streakBonus(count);
  return scorer.streak = { count, expiresAt: now + STREAK_WINDOW_MS };
}
export const ZONE_POINTS_PER_SEC = 5;
import { MATCH_SECONDS } from "../state/poolClock.js";
export { MATCH_SECONDS, COUNTDOWN_SECONDS, matchSecondsFor } from "../state/poolClock.js";

export interface PlacementOrder {
  firstKill?: number;
  firstDeath?: number;
  firstPoint?: number;
}
type Standing = PlacementOrder & { score: number; kills: number; slot: number };

/** The room numbers eliminations in processing order, including same-tick
 * events. An earlier first kill wins. Dying later beats dying earlier. */
export function comparePool(a: Standing, b: Standing): number {
  return b.score - a.score || b.kills - a.kills ||
    (a.firstKill ?? Infinity) - (b.firstKill ?? Infinity) ||
    (b.firstDeath ?? Infinity) - (a.firstDeath ?? Infinity) ||
    (a.firstPoint ?? Infinity) - (b.firstPoint ?? Infinity) || a.slot - b.slot;
}

/**
 * Most fighters the arena will field at once.
 *
 * Matched to {@link MAX_PLAYERS} so a full lobby actually plays as that many
 * rats: the pool is one entry fee per rat, and a board with fewer names than
 * stakes is a board that has invented money. If this ever has to drop below the
 * lobby cap for performance, the payout maths must move with it.
 */
export const MAX_FIGHTERS = 40;

/** How long a single capture zone stays put before it moves elsewhere. */
export const ZONE_LIFETIME_MS = 42000;
/** Lead-in during which the zone visibly flickers before relocating. */
export const ZONE_WARN_MS = 8000;

// Data-driven weapon schema and values.
//
// A rat has exactly 100 HP and a dedicated melee weapon deals exactly 100; the
// guns are scaled against that: a pistol round is 8 and a sniper round is 75.
// These values make fights long enough for dodging, flying and cover to matter
// instead of whoever shoots first winning. DAMAGE_SCALE below is the one knob if that turns out
// to be too slow for a wagered match.
//
// Spread is derived from an integer accuracy tier, recoil maps to aim/camera
// kick, and rockets and grenades have their own blast values.
/**
 * Scale applied to every weapon damage figure before it reaches a rat.
 *
 * 1 uses the base damage values. Raise it to shorten every fight in the game
 * by the same proportion without disturbing the balance BETWEEN weapons.
 */
export const DAMAGE_SCALE = 1;

/**
 * Cone half-angle, in radians, for an integer accuracy tier.
 *
 * Accuracy is a tier where 0 is perfect and larger is worse: sniper and
 * launcher 0, pistol 2, rifle 4, SMG 6, and shotgun 10. The linear mapping
 * puts a shotgun at a 12.6-degree cone and leaves tier 0 at literally zero,
 * so a perfectly accurate weapon goes exactly where it is pointed.
 */
export const spreadFromAccuracy = (tier: number) => tier * 0.011;

export interface WeaponDef {
  name: string;
  kind: string; // short HUD label / archetype
  damage: number; // per projectile
  fireRate: number; // shots/sec
  magazine: number; // clip capacity
  reserve: number; // ammo held outside the clip
  reload: number; // seconds
  bulletSpeed: number; // px/sec (projectile, not hitscan)
  spread: number; // radians — half-cone; derived from an "accuracy" tier
  pellets: number; // projectiles per shot (>1 = shotgun / roundsPerFire)
  recoil: number; // 0..1 aim/camera kick per shot
  weightFactor: number; // movement-speed multiplier while equipped (<1 = heavier)
  range: number; // px before the projectile expires
  /** Damage of a melee strike made while carrying this weapon. Every gun
   *  has its own pistol-whip value, 15 for a sidearm up to 40 for
   *  something with a barrel worth swinging. A dedicated melee weapon deals 100,
   *  which against a 100 HP rat is the one-strike kill. */
  meleeDamage: number;
  /** Explosive weapons only: blast radius in px, and damage at the centre.
   *  Splash is applied on top of a direct hit, so a point-blank rocket is
   *  lethal while the edge of the blast only softens someone up. */
  splashRadius?: number;
  splashDamage?: number;
  /** Retired: weapons no longer move the camera. Zoom is the player's, set with
   *  the + / - controls and the default-zoom setting, and nothing else changes
   *  it. Kept on the type only so the table below still reads as one shape. */
  aimZoom: number;
}

// Six ranged archetypes and their damage against a 100 HP rat:
//
//   pistol   16 x 7 shots  @ 4/s     — a rat down in 1.5 s.
//   SMG      9  x 12 shots @ 10/s    — 1.1 s at 500px, and 500 in reserve.
//   rifle    11.2 x 9 shots @ 10/s   — 0.8 s at 800px. The honest all-rounder.
//   shotgun  20 x 6 pellets          — 120 on a full cone: one shot inside 275px, one every 0.75 s.
//   sniper   75 x 2 shots  @ 2.5/s   — two hits anywhere, 1500px, near-instant.
//   rocket   70 direct + 90 blast    — one rocket a kill, one a second, six in the tube.
//
// Each gun bought takes a rat down sooner than the one below it (owner,
// 2026-10-21: "you bought a level 2 gun, it should be 2, not 1.2"): the SMG
// from 7 to 9, so it is a step past the free pistol (1.5 s against 1.4 s
// was the same gun). The shotgun, the bazooka and the cutlass each kill
// with one hit, and what sets them apart is how often: the shotgun every
// 0.75 s, the bazooka every second (it was 2.4 a second and would have
// outdone the cutlass from across the map), the cutlass every 0.4 s at
// arm's length.
//
// Tuned by the owner after the tester session of 2026-10-18 ("it's get
// frustrating when you shoot, shoot, shoot ... he didn't die"): the pistol near
// the SMG's damage but not up to it, the rifle a tenth harder (11.2, the least
// that takes a hit off its ten; 11 still took ten), the sniper twice as fast,
// the bazooka three times as fast (since brought back to one a second, above).
//
// Magazines and reserves were doubled (owner, 2026-10-07: players ran dry too
// soon and the reloads did not last).
//
// These values give flying, breaking line of sight and picking the right gun
// time to matter. DAMAGE_SCALE is the single knob if fights prove too slow
// for a match with money on it.
export const WEAPONS: WeaponDef[] = [
  // Sidearm. Seven hits at four a second: a kill just behind the SMG's.
  { name: "Sewer Pistol", kind: "PISTOL", damage: 16 * DAMAGE_SCALE, fireRate: 1 / 0.25, magazine: 30, reserve: 100, reload: 1.25, bulletSpeed: 1300, spread: spreadFromAccuracy(2), pellets: 1, recoil: 15 / 30, weightFactor: 1.0, range: 500, meleeDamage: 15, aimZoom: 1.0 },
  // Machine pistol. Eighty in the clip, 500 in reserve: the gun you can
  // afford to miss with.
  { name: "Scrap SMG", kind: "SMG", damage: 9 * DAMAGE_SCALE, fireRate: 1 / 0.1, magazine: 80, reserve: 500, reload: 1.5, bulletSpeed: 1300, spread: spreadFromAccuracy(6), pellets: 1, recoil: 10 / 30, weightFactor: 1.0, range: 500, meleeDamage: 20, aimZoom: 1.0 },
  // Shotgun: six pellets at 20 each. 120 on a whole cone means point blank is
  // a kill and eleven metres away is a scratch — 275px of range is the tightest
  // in the game and that is the trade.
  { name: "Gut Shotgun", kind: "SHOTGUN", damage: 20 * DAMAGE_SCALE, fireRate: 1 / 0.75, magazine: 10, reserve: 60, reload: 2.5, bulletSpeed: 1300, spread: spreadFromAccuracy(10), pellets: 6, recoil: 20 / 30, weightFactor: 0.9, range: 275, meleeDamage: 40, aimZoom: 1.0 },
  // Rifle: nine hits, 800px of reach, and no weight penalty. The honest
  // all-rounder.
  { name: "Alley Rifle", kind: "RIFLE", damage: 11.2 * DAMAGE_SCALE, fireRate: 1 / 0.1, magazine: 70, reserve: 400, reload: 2.0, bulletSpeed: 1300, spread: spreadFromAccuracy(4), pellets: 1, recoil: 10 / 30, weightFactor: 1.0, range: 800, meleeDamage: 30, aimZoom: 1.0 },
  // The bolt sniper. Two rounds anywhere on the body, eight in the clip,
  // and a projectile speed of 10000px/s, so at this range the flight time
  // stops being a thing you lead.
  { name: "Drain Sniper", kind: "SNIPER", damage: 75 * DAMAGE_SCALE, fireRate: 1 / 0.4, magazine: 8, reserve: 40, reload: 2.5, bulletSpeed: 10000, spread: spreadFromAccuracy(0), pellets: 1, recoil: 30 / 30, weightFactor: 0.95, range: 1500, meleeDamage: 35, aimZoom: 1.0 },
  // The launcher.
  //
  // SIX in the tube, twelve in reserve, one rocket a second (a little slower
  // than the shotgun's 0.75 s; owner 2026-10-21, after 2.4 a second proved too
  // rapid), a four-second reload, and accuracy tier 0. That last one is the whole fix for "it shoots
  // randomly even when I am pointing it where I want it to go" — tier 0 means
  // perfectly accurate, so its cone is literally zero and a rocket goes
  // exactly where the barrel is. It also used to hold a single round, which
  // meant almost every trigger pull landed during a reload and the shot went
  // off seconds later, on its own, while the player was aiming somewhere else.
  // Six rounds let the player fire follow-up shots before reloading.
  //
  // The warhead deals direct hit plus blast damage, and it flies straight,
  // since a rocket is under thrust and the thing that arcs is the grenade.
  { name: "Gutter Bazooka", kind: "ROCKET", damage: 70 * DAMAGE_SCALE, fireRate: 1 / 1.0, magazine: 6, reserve: 12, reload: 4.0, bulletSpeed: 1020, spread: spreadFromAccuracy(0), pellets: 1, recoil: 25 / 30, weightFactor: 0.9, range: 1500, meleeDamage: 35, aimZoom: 1.0, splashRadius: 150, splashDamage: 90 },
  // The blade deals meleeDamage 100 against a 100 HP rat: the one-strike
  // kill the owner asked for.
  //
  // Everything else about it is a drawback, and deliberately so. It has no
  // barrel: no damage, no magazine, no reload, no reserve, and a range of 70px
  // against a pistol's 500. To use it you have to cross four hundred pixels of
  // somebody else's fire and arrive alive, which is the counterplay that makes
  // a guaranteed kill fair to sell.
  //
  // It is a primary somebody paid for, and a slow melee weapon in a game with
  // jetpacks is a weapon that never reaches anyone — it would be a trap
  // purchase. A movement multiplier of 1.08 makes closing the distance the
  // thing it is good at.
  // fireRate here is the SWING rate, and it is the cutlass's whole feel: one
  // slash every 0.4 s, for players and bots alike, however fast the button is
  // tapped (owner, 2026-09-30: at up to ten a second, whoever tapped fastest
  // won every close fight, which is not fair on a one-strike kill). At 1/0.9 it
  // felt like a gun's cadence attached to a blade; 0.6 s read as a run of
  // slashes, and 0.4 s is the owner's call (2026-10-07). Each slash cuts one
  // rat, the nearest (ArenaScene.meleeHit).
  { name: "Rusty Cutlass", kind: "MELEE", damage: 0, fireRate: 1 / 0.4, magazine: 0, reserve: 0, reload: 0, bulletSpeed: 0, spread: 0, pellets: 0, recoil: 0, weightFactor: 1.08, range: 70, meleeDamage: 100, aimZoom: 1.0 },
];

/**
 * How often a held slash button asks for another slash. The blade's own
 * fireRate decides when the next one actually comes, so holding the button
 * and tapping it as fast as possible swing at the same pace.
 */
export const BLADE_HOLD_REPEAT_MS = 100;

/**
 * A strike made with whatever is already in the rat's hands.
 *
 * Every gun carries its own `meleeDamage`, 15 for a sidearm up to 40 for a
 * shotgun, so pistol-whipping someone is a real option and never a good one.
 * A DEDICATED melee weapon — the cutlass — deals 100, which against a 100 HP
 * rat is the one-strike kill the owner asked for. That weapon is a roster
 * entry, not a special case here: give it `meleeDamage: 100` and it kills in one.
 */
export const meleeDamageOf = (i: number) => WEAPONS[i].meleeDamage * DAMAGE_SCALE;

/** Reach of a melee swing, in px. */
export const MELEE_LENGTH = 46;

/**
 * A weapon with no barrel. Its trigger swings rather than fires, it has no
 * magazine to empty and nothing to reload, so several systems have to ask.
 */
export const isMelee = (i: number) => WEAPONS[i]?.kind === "MELEE";

export const START_LIVES = 5;
export const GRENADES_START = 3;
// A grenade at your feet hurts badly; the edge of the blast merely stings.
//
// 92 was the whole of a grenade's value when a grenade was one bang. It now
// lays ten seconds of gas as well, so the bang no longer has to be lethal on
// its own — at 92 plus a lethal cloud, one throw was a guaranteed double kill
// on anyone caught by it, and the counterplay to a grenade would have been to
// already be somewhere else. The throw is a decision about ground now.
export const GRENADE_DAMAGE = 55;
export const GRENADE_RADIUS = 110;
/**
 * How long a thrown grenade cooks before it goes off.
 *
 * 1.1s was not a fuse, it was a delay: a grenade that lands next to you and
 * detonates before you can register it is a weapon with no counterplay, and the
 * bounce it was given was never used because the old collider detonated it on
 * first contact anyway. At 1.6s a throw can be skipped off a wall, rolled under
 * an overhang, and — the point — run away from by whoever it lands beside.
 */
export const GRENADE_FUSE_MS = 1600;

// ---- Ratting gas ----
// The grenade does not just go off, it LEAVES something: the blast clears the
// room and the gas denies it afterwards. That changes what a throw is for. A
// frag is an attempt on whoever is standing there right now; this is a door you
// close for ten seconds, and the reason to close it is usually that somebody is
// behind it holding the zone.
//
// Because the throw now keeps paying after it lands, the instant damage no
// longer has to be the whole of its value — the blast comes down from 92 so
// that a grenade is a decision about ground rather than a guaranteed double
// kill on anyone caught by the bang and then the cloud.
/**
 * How long the cloud sits there. The owner asked for ten seconds, which is long
 * enough to be a real decision — you can wait it out, or you can pay to cross.
 */
export const GAS_DURATION_MS = 10000;
/**
 * How far the cloud reaches, in px.
 *
 * Half of the three-times figure this was first raised to, and that halving is
 * the owner's call on a concern worth writing down.
 *
 * Radius is not linear in what it costs the room: at 288 the cloud covered NINE
 * times the ground 96 did, 576px across, most of the height of the visible
 * arena. Against 50 damage a second for ten seconds that is not a grenade, it
 * is a rat closing a junction on its own — three times per life, from cover,
 * without ever being seen. One player holding a corridor by throwing is exactly
 * the domination a wagered match cannot carry, and the fix for it is the radius
 * rather than the damage: cutting the damage would leave the same enormous
 * shape on screen while quietly making it a nuisance instead of a threat.
 *
 * 144 keeps the thing that was asked for — a cloud you go AROUND rather than
 * one you step over — at 288px across, still four times the area of the
 * original, and still lethal to stand in. It is about the width of two houses
 * in the Yards, so it denies a doorway, not a district.
 *
 * Everything else reads this: the art, the throw preview and the damage test.
 * It is the one dial.
 */
export const GAS_RADIUS = 144;
/**
 * Damage per second inside it. 50 against a 100 HP rat is death in two seconds
 * flat — the owner's number — and it is a rate rather than a trigger, so
 * clipping the edge of a cloud costs you a slice of health instead of your
 * life. Crossing gas is survivable; standing in it is not.
 */
export const GAS_DPS = 50;
/**
 * The gas bites four times a second rather than every frame. Per-frame damage
 * would be correct and unreadable: the health bar would slide, the hit flash
 * would strobe, and the damage a player took would quietly depend on their
 * frame rate. Eight bites kill, on any machine.
 */
export const GAS_TICK_MS = 250;

// ---- Throwing ----
// A grenade is aimed, not fired. Press the throw control, drag to pick the
// direction and how hard, release to let go — and while you hold it the arc
// you are about to throw is drawn out in front of you as a dashed line, with
// the blast circle where it will land.
//
// The two speeds are the whole range of the control. At the world's 1000px/s²
// gravity a 45-degree throw carries v²/g, so the floor reaches about 70px and
// the ceiling a little over 900 — far enough to clear a room, not far enough
// to shell someone you cannot see.
export const NADE_SPEED_MIN = 265;
export const NADE_SPEED_MAX = 950;
/** Where a tap with no drag lands: a short, safe lob rather than a full throw. */
export const NADE_TAP_POWER = 0.45;

// ---- Shared input written by the React HUD, read by the Phaser scene ----
export interface ArenaInput {
  moveX: number; // -1..1 walk
  dirX: number; // raw left-stick vector (for directional jetpack)
  dirY: number;
  thrusting: boolean; // left stick pushed out of the ring: jump then fly
  crouch: boolean;
  aimX: number; // aim vector (normalized-ish)
  aimY: number;
  aiming: boolean; // right stick engaged
  firing: boolean;
  wantSwitch: boolean; // edge
  wantMelee: boolean; // edge
  wantGrenade: boolean; // edge — the *release*, not the press
  wantReload: boolean; // edge — manual reload request
  zoom: number; // target camera zoom
  /** True while the throw control is held down and being dragged. The scene
   *  draws the predicted arc for exactly as long as this is set. */
  nadeAiming: boolean;
  /**
   * True once the thumb has actually moved far enough to mean a direction.
   *
   * Without it a TAP threw along arenaInput.aimX — the aim STICK, which keeps
   * whatever value it was last left at, sensitivity and inversion included.
   * Let go of the aim stick pointing right, walk left, tap throw, and the
   * grenade left the hand going right while the rat faced left. A tap now
   * throws along the rat own facing, which is what the scene already knows.
   */
  nadeDragging: boolean;
  nadeX: number; // unit throw direction
  nadeY: number;
  nadePower: number; // 0..1 between NADE_SPEED_MIN and NADE_SPEED_MAX
  nadeRelease: { x: number; y: number; power: number } | null;
}

export const arenaInput: ArenaInput = {
  moveX: 0,
  dirX: 0,
  dirY: 0,
  thrusting: false,
  crouch: false,
  aimX: 1,
  aimY: 0,
  aiming: false,
  firing: false,
  wantSwitch: false,
  wantMelee: false,
  wantGrenade: false,
  wantReload: false,
  zoom: 1,
  nadeAiming: false,
  nadeDragging: false,
  nadeX: 1,
  nadeY: 0,
  nadePower: 0,
  nadeRelease: null,
};

export function resetInput() {
  Object.assign(arenaInput, {
    moveX: 0,
    dirX: 0,
    dirY: 0,
    thrusting: false,
    crouch: false,
    aimX: 1,
    aimY: 0,
    aiming: false,
    firing: false,
    wantSwitch: false,
    wantMelee: false,
    wantGrenade: false,
    // Reset too. Left out, a manual reload tapped in the last second of one
    // match fired on the first frame of the next one.
    wantReload: false,
    zoom: 1,
    nadeAiming: false,
    nadeDragging: false,
    nadeX: 1,
    nadeY: 0,
    nadePower: 0,
    nadeRelease: null,
  });
}

// ---- HUD state written by the scene, polled by React ----
export interface KillFeedItem {
  id: number;
  killer: string;
  victim: string;
}

export interface MapBlip {
  observationOnly?: true;
  x: number;
  y: number;
}
export interface MapRect {
  x: number;
  y: number;
  w: number;
  h: number;
}
/** Minimap snapshot (world coords). enemies is every other living rat, on screen or not. */
export interface MiniMap {
  w: number;
  h: number;
  self: MapBlip;
  facing: number;
  enemies: MapBlip[];
  zones: MapRect[];
  platforms: MapRect[];
  view: MapRect; // player's current camera window
}

export interface HudState {
  hp: number;
  maxHp: number;
  fuel: number;
  maxFuel: number;
  lowFuel: boolean;
  weapon: string;
  /** The held weapon's archetype, so the HUD can draw the right icon for it. */
  weaponKind: string;
  mag: number;
  reserve: number; // "reserve" ammo shown as X/Y
  reloading: boolean;
  timeLeft: number; // seconds
  score: number;
  kills: number;
  streak?: KillStreak;
  lives: number;
  maxLives: number;
  grenades: number;
  zoneLabel: string;
  zonePercent: number; // 0..100 local capture progress
  killFeed: KillFeedItem[];
  tip?: { text: string; until: number };
  alive: boolean;
  selfKO?: { until: number; x: number; y: number; angle: number };
  respawnIn: number;
  playerCount: number;
  map: MiniMap;
}

export const hudStore: HudState = {
  hp: PLAYER_HP,
  maxHp: PLAYER_HP,
  fuel: JETPACK_MAX,
  maxFuel: JETPACK_MAX,
  lowFuel: false,
  weapon: WEAPONS[0].name,
  weaponKind: WEAPONS[0].kind,
  mag: WEAPONS[0].magazine,
  reserve: WEAPONS[0].reserve,
  reloading: false,
  timeLeft: MATCH_SECONDS,
  score: 0,
  kills: 0,
  lives: START_LIVES,
  maxLives: START_LIVES,
  grenades: GRENADES_START,
  zoneLabel: "No Zone",
  zonePercent: 0,
  killFeed: [],
  alive: true,
  respawnIn: 0,
  playerCount: 8,
  map: {
    w: 2600,
    h: 1400,
    self: { x: 0, y: 0 },
    facing: 1,
    enemies: [],
    zones: [],
    platforms: [],
    view: { x: 0, y: 0, w: 1280, h: 720 },
  },
};

// Outcome bridge from scene → React on match end.
export interface MatchOutcome {
  ranked: RankedPlayer[];
  playerCount: number;
}
