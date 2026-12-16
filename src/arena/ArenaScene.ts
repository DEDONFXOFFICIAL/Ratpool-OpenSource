import { aimedAtDecoy, FIELD_MS, placeDecoys, recordAim, type AimReview, type DecoyField } from "./aimReview";
import { preloadBakedRat } from "./bakedRat";
import { matchPresentation } from "./matchPresentation";
import { mouseAim } from "./desktopInput";
import { getInputMode } from "./inputMode";
import { screenToDesignDelta } from "@/ui/Stage";
import { markWeakDevice, renderScale } from "./renderScale";
import { assetUrl } from "@/assetUrl";
import { prefersReducedMotion } from "@/ui/motionPreference";
import { weaponArtSrc } from "@/art/weaponArt";
import { fieldIconSrc } from "@/ui/FieldIcon";
import Phaser from "phaser";
import type { CharacterTraits, RankedPlayer } from "@/state/types";
import { sfx } from "@/audio/sfx";
import {
  ZONE_LIFETIME_MS,
  ZONE_WARN_MS,
  arenaInput,
  hudStore,
  GAS_DPS,
  GAS_DURATION_MS,
  GAS_RADIUS,
  GAS_TICK_MS,
  GRENADE_DAMAGE,
  GRENADE_FUSE_MS,
  GRENADE_RADIUS,
  GRENADES_START,
  JETPACK_DRAIN,
  JETPACK_MAX,
  JETPACK_REFILL,
  KILL_POINTS,
  creditKill,
  comparePool,
  type PlacementOrder,
  type KillStreak,
  COUNTDOWN_SECONDS,
  isMelee,
  MATCH_SECONDS,
  MELEE_LENGTH,
  NADE_SPEED_MAX,
  NADE_SPEED_MIN,
  NADE_TAP_POWER,
  PLAYER_HP,
  START_LIVES,
  WEAPONS,
  meleeDamageOf,
  ZONE_POINTS_PER_SEC,
} from "./shared";
import {
  armMuzzle,
  armPivots,
  boreLift,
  figureRig,
  FIGURE_SS,
  holdOf,
  holdPose,
  ITEM_ART,
  buildFigureCanvases,
  splitArm,
  type RigPartName,
} from "./ratFigure";
import { TAP_SAMPLES, type MatchReport } from "@/state/integrity";
import { getSettings } from "@/state/settings";
import { ARENA_SEWER, type ArenaDef, type PlatformDef, type RampDef } from "./arenas";
import { paintPlatform, paintRamp } from "./platformArt";
import { paintBackdrop, type ArenaPalette } from "./backdrop";
import type { HitSource, RoomClient, RoomEvent } from "@/net/room";
import { reportLocalStall } from "@/net/room";
import type { FighterEvent, FighterState as WireState, RankingRow, SeatInfo } from "@/net/protocol";
import { STATE_HZ } from "@/net/protocol";
import { PuppetTrail } from "./puppetTrail";

/**
 * Where along a segment does it first enter this box, or -1 for a miss.
 *
 * The slab method, unrolled onto the two axes and returning a number rather
 * than an object. It is called for every solid and every rat that shares a
 * bounding box with every round in flight — tens of thousands of times a
 * second in a busy room — and the tidy version of it built two tuples and a
 * null per call. That is a megabyte a second of garbage in the one loop that
 * decides whether the game feels honest.
 *
 * A segment that starts inside the box returns 0: point blank is a hit.
 */
function segBox(
  x1: number,
  y1: number,
  dx: number,
  dy: number,
  l: number,
  r: number,
  t: number,
  b: number,
): number {
  let t0 = 0;
  let t1 = 1;
  if (dx === 0) {
    if (x1 < l || x1 > r) return -1;
  } else {
    const a = (l - x1) / dx;
    const c = (r - x1) / dx;
    const lo = a < c ? a : c;
    const hi = a < c ? c : a;
    if (lo > t0) t0 = lo;
    if (hi < t1) t1 = hi;
    if (t0 > t1) return -1;
  }
  if (dy === 0) {
    if (y1 < t || y1 > b) return -1;
  } else {
    const a = (t - y1) / dy;
    const c = (b - y1) / dy;
    const lo = a < c ? a : c;
    const hi = a < c ? c : a;
    if (lo > t0) t0 = lo;
    if (hi < t1) t1 = hi;
    if (t0 > t1) return -1;
  }
  return t0;
}

/**
 * The world size is a property of the arena, not of the engine.
 *
 * These were constants, and when the map was rebuilt at 5200x2000 they stayed
 * at the old 2600x1400. The level geometry moved and nothing else did: physics
 * bounds, camera bounds, the painted backdrop and the minimap all still
 * described a world a quarter the area of the one being played. Fifty rats were
 * penned into the top-left corner of their own map — which is why it felt
 * crowded — and the ground platform at y=1980 sat below the physics floor at
 * 1400 entirely, so rats stood on an invisible ceiling with the real floor off
 * screen underneath them. That is the "I cannot see them standing on anything".
 *
 * Read it from the arena definition so the two can never disagree again.
 */
// Ground speed.
//
// 250 across a map 10 400px wide was a walk: most of four seconds to cross
// one screen at the default zoom, and the whole match read as sluggish
// because of it. 330 is a run. The weapon weight factor and the boots still
// scale it, so the spread between a bazooka and a pistol widens with it.
const MOVE_SPEED = 330;

/**
 * Slack around a baked platform texture.
 *
 * Moss crusts over the top lip and drips hang up to ~23px below the underside,
 * so a texture cut exactly to the platform rect shears the art off at the edge.
 */
const PLATFORM_ART_PAD = 28;

/**
 * How far the camera may travel outside the world.
 *
 * Clamped exactly to the world, a rat at the edge gets pushed to the edge of
 * the screen: the wall takes the middle of the frame and the player stops being
 * the subject. It is worst at the floor, where standing on the ground put the
 * rat hard against the bottom of the screen with nothing visible underneath, so
 * it read as hanging off the end of the world rather than standing on it.
 *
 * Overscanning a little keeps the player near the centre everywhere, including
 * in the corners. The bedrock plate fills whatever the overscan reveals.
 */
/** Overhead health bar: width, height and how far above the rat it floats. */
const HP_BAR_W = 26;
const HP_BAR_H = 4;
const HP_BAR_DY = 34;

const CAM_OVERSCAN_X = 300;
const CAM_OVERSCAN_TOP = 160;
const CAM_OVERSCAN_BOTTOM = 200;

// Standing and crouched hitboxes. The crouched box keeps the same feet, so
// ducking lowers the head rather than sinking the whole rat into the floor.
/**
 * The rig display scale.
 *
 * Parts are rasterised at FIGURE_SS and shown at 1/FIGURE_SS, so EVERY scale a
 * pose sets has to be a multiple of this, not an absolute. Two places set one
 * absolutely and both produced the same fault: a part four times its proper
 * size. The torso was permanently 110 units tall instead of 28 — a pale slab
 * with a small head on it and thin legs off the side, which is exactly the
 * "they look like cockroaches" the owner reported. The melee jab left the arm
 * at 1.0 as well, so one knife swing quadrupled its length for the rest of the
 * match. Multiply by RIG_S and neither can come back.
 */
const RIG_S = 1 / FIGURE_SS;

/**
 * How far a rat's feet may be BELOW a slope's surface and still be lifted onto
 * it, and how far ABOVE it they may be and still be held down.
 *
 * Up is generous — at 330px/s across the steepest ramp in the map a foot only
 * ever ends a frame a few pixels under the line, so 26 is slack, not a ledge
 * you can climb. Down is what keeps a rat running downhill on the ground
 * instead of leaving it every step and landing again.
 */
const RAMP_STEP_UP = 26;
const RAMP_STICK_DOWN = 14;

/**
 * How many clouds may exist at once.
 *
 * Not a balance number — a frame-rate one. Forty rats carrying three grenades
 * each can put over a hundred clouds in the room inside a minute, and every one
 * of them is five quads and a damage test against forty bodies. The oldest is
 * dropped first, which is always the one furthest from whatever is happening.
 */
const MAX_GAS_CLOUDS = 14;

/**
 * How far the rat's head reaches above its physics body, in px.
 *
 * The collision box is 44 tall and the figure is not: the skull is drawn at
 * y=-13 with a radius near 9, so the top of the head sits about ten pixels
 * above the top of the box. Everything above that line — the whole head and
 * half the neck — was empty air to a bullet, which is exactly what the owner
 * reported: a round drawn straight through an opponent's neck that did
 * nothing at all.
 *
 * It is not fixed by growing the physics body. That box is also what fits
 * through gaps, stands on ledges and decides headroom, and making it taller
 * would change every one of those. The shot test is a separate question, so it
 * gets the separate number, scaled with the crouch so a ducked rat's head
 * comes down with the rest of it.
 */
// 22, measured, not 11.
//
// The drawn rat stands 67.3px from ear to boot and its Arcade body is 44 of
// them, sitting on the feet. That leaves 23px of rat above the box — the
// whole head and both ears — and this number is what the shot test adds back.
// At 11 it added back less than half of it, so there was a band roughly 11px
// deep across the top of every rat in the game that bullets went straight
// through: aim at the head and the round passed over a hitbox that stopped
// at the chin.
//
// That is the owner's "the bullets are just passing through them", and it is
// a thing you would only ever notice by aiming well. Measured in a live match
// (.smoke/round13.mjs): body top 1916, drawn top 1894.2, so 21.8 of head.
const HEAD_REACH = 22;

/**
 * How far a strike actually reaches, per weapon.
 *
 * {@link MELEE_LENGTH} is the pistol-whip: an arm's length, the same for every
 * gun, because what is being swung is a fist with something in it. A dedicated
 * blade is different — it has a length of its own, and the honest reach is the
 * one the picture shows, which is the arm plus however much of the weapon
 * sticks out past the paw. That is precisely {@link armMuzzle}, already
 * derived from the art for exactly this reason on the shooting side.
 *
 * Deriving it is what keeps the cutlass truthful now that it is drawn at twice
 * the size. A blade that visibly passes through a rat and takes nothing off it
 * is the melee version of the bullet-through-the-neck bug, and hard-coding the
 * old 46 beside a 58-unit sword would have reintroduced it on purpose.
 */
const meleeReach = (i: number) => (isMelee(i) ? armMuzzle(i)! : MELEE_LENGTH);

/**
 * The per-rat habits of a new bot: its swing, its reaction, and when it may
 * first think about a grenade (nextNadeAt 0 means at once; the first try is
 * spread out in controlBot, on the scene's own clock).
 */
const botHabits = () => ({
  aimAng: Math.random() < 0.5 ? 0 : Math.PI,
  turnRate: BOT_TURN_MIN + Math.random() * (BOT_TURN_MAX - BOT_TURN_MIN),
  reactionMs: BOT_REACTION_MS + Math.random() * BOT_REACTION_SPREAD_MS,
  nextNadeAt: -1,
});

/**
 * How many bots may be hunting the player at once.
 *
 * The single number behind "they all hunt me". Three is enough to be in a fight
 * whenever you go looking for one and few enough that the fight is winnable;
 * the rest of the room fights each other, which is what a forty-rat arena is
 * supposed to look like from the inside anyway.
 */
const MAX_HUNTERS = 3;
/** How wide a bot's aim wanders. The good ones are half a degree short of you. */
const BOT_AIM_ERR_MIN = 0.045;
const BOT_AIM_ERR_MAX = 0.2;
/**
 * The beat between a bot acquiring you and being allowed to shoot: this, plus
 * up to BOT_REACTION_SPREAD_MS more for a slower rat, fixed for its match.
 */
const BOT_REACTION_MS = 380;
const BOT_REACTION_SPREAD_MS = 280;
/** The quiet between bursts. Long enough to cross a gap in. */
const BOT_BURST_GAP_MS = 500;
/**
 * How fast a bot's gun swings onto a target, in radians a second, each rat at
 * its own speed in this range. Bots used to point at you, exactly, the frame
 * they picked you (owner, 2026-10-08: "they lock aim on me the moment I'm in
 * their frame... make it more natural like a real player"); a thumb drags the
 * aim across, and so do they now.
 */
const BOT_TURN_MIN = 2.6;
const BOT_TURN_MAX = 5.2;
/** A bot fires only once its swing is this close to where it wants to point. */
const BOT_ON_TARGET = 0.14;
/** Bots aim where a moving rat was this long ago: a person follows, they do not lead. */
const BOT_AIM_LAG_S = 0.18;
/**
 * Grenades. A bot with one in hand now and then lobs it at the rat it is
 * fighting, from mid range and with that rat in sight (owner, 2026-10-08: the
 * bots never threw their bombs). Each bot waits its own gap between tries,
 * and the room as a whole throws at most one every BOT_NADE_ROOM_GAP_MS, so
 * forty rats never turn into a barrage on a phone.
 */
const BOT_NADE_RANGE_MIN = 140;
const BOT_NADE_RANGE_MAX = 560;
const BOT_NADE_GAP_MIN_MS = 9000;
const BOT_NADE_GAP_MAX_MS = 18000;
const BOT_NADE_ROOM_GAP_MS = 2500;
/**
 * What a player can see around their rat, as half a box, in world units. A
 * phone at the default zoom shows about 890 by 410 (measured 2026-09-29), a
 * little of it ahead of the rat; this is that box pulled in so a rat inside
 * it is on the screen whole. A bot shoots a person only from inside it, and
 * nobody respawns inside anyone's: parked in a corner, a player took two hits
 * in five from rats they could not see, and bots stood up blinking a rat's
 * length away (owner, 2026-09-29: "guns from rats I never see").
 */
/**
 * The amount of arena every screen shows, in world units squared, at zoom 1:
 * a 20:9 phone's stage (1600 by 720). The stage grows to the screen's shape
 * (ui/Stage.tsx), so a wide phone saw more width than a desktop and a tablet
 * more height; in a game with money on it, a screen must not be worth seeing
 * more (owner, 2026-10-06). Each screen is zoomed so its view has this area:
 * the shape follows the screen, the amount does not, and nothing is cut off
 * with bars (the owner's rule of 2026-09-24).
 */
const VIEW_AREA = 1600 * 720;
// 320 across: the narrowest screen's view at the default zoom (a 4:3 tablet,
// 354 either side, once every screen shows the same area — VIEW_AREA).
const SIGHT_HALF_W = 320;
const SIGHT_HALF_H = 175;
/**
 * Nobody respawns inside anyone's view: that box is the WIDEST screen's,
 * not the narrowest (a 20:9 phone sees 457 either side at the default zoom),
 * so it stays at its old 400 across before the margin.
 */
const RESPAWN_CLEAR_HALF_W = 400;

const BODY_W = 28;
const BODY_H_STAND = 44;
const BODY_H_CROUCH = 24;
const BODY_OFF_X = 8;
const BODY_OFF_Y_STAND = 12;
const BODY_OFF_Y_CROUCH = BODY_OFF_Y_STAND + (BODY_H_STAND - BODY_H_CROUCH);

/** Crawling is slower than walking, but not so slow that a tunnel feels like a
 *  punishment for taking it. */
const CROUCH_SPEED = 0.55;

// Air dive: a sideways burst while flying, for breaking a line of fire. It is
// edge-triggered on a hard flick rather than held, so it cannot be spammed as a
// faster way to travel — it costs fuel, has a cooldown, and only pays off when
// you actually needed to not be where you were.
const DIVE_VX = 640;
const DIVE_LIFT = -120; // a little rise, so a dive does not read as falling
const DIVE_COST = 16; // fuel
const DIVE_CD = 820; // ms between dives
const DIVE_MS = 260; // how long the pose and trail last

// Bought kit must be felt without being decisive. These are the hard ceilings:
// a fully-equipped rat takes 15% less damage and moves 8% faster than a rat that
// has never spent a cent, which loses no fight that skill would have won.
/** How long a freshly respawned rat cannot be hurt. */
const SPAWN_PROTECT_MS = 1600;
/**
 * Older than this when it arrives, a relayed shot is history: it was queued
 * behind a stall. A normal relay is well under half of it, clock error included.
 */
const STALE_COMBAT_MS = 800;

/**
 * What worn kit is worth in a fight: nothing, on purpose.
 *
 * This used to read a plate carrier as 9% damage reduction, a helmet as 6% more,
 * and runner treads as 8% movement — all of them bought with USDC, all of them
 * active in every second of every match. That is a player paying for a better
 * chance at a pot other players also paid into, which is the one thing a game
 * settling real money must not sell. The items are gone from the store and these
 * numbers went with them.
 *
 * The function stays because the shape is right and the hook is worth keeping:
 * armour found in the arena, or a debuff from standing in gas, would come
 * through here. What cannot come back through here is a price tag.
 */
function gearBonuses(_gear: string[] | undefined) {
  return { armour: 0, speedMul: 1, fuelMax: JETPACK_MAX };
}
/**
 * World gravity, px/s². 1000 at first; halved to 500 (2026-09-21) because
 * falls read frantic; 250 (a quarter) earlier on 2026-09-26, which the owner
 * then found too floaty — 400, 40% of the original, the same day.
 */
export const GRAVITY = 400;
/**
 * Jump speed, scaled with gravity so a jump still peaks at the height the
 * maps were laid out for (v²/2g ≈ 194px, as at 500 with -440). Halving
 * gravity alone would have doubled it, and a rat would clear a building.
 */
const JUMP_V = -Math.round(Math.sqrt(2 * GRAVITY * 194));
const FLY_VY_UP = 340; // upward jetpack thrust (velocity magnitude)
/**
 * Downward jetpack thrust. Down used to be a flat 40 — barely a sink — so a
 * rat in the air could fly up and sideways but never dive after anyone; the
 * owner found the stick only really worked one way. Now every direction of the
 * stick is a direction of flight, down included.
 */
const FLY_VY_DOWN = 460;
const FLY_HOVER = -70; // gentle rise while thrusting sideways
const FLY_VX = 390; // horizontal jetpack thrust speed — moved with MOVE_SPEED

/**
 * The melee arc, in radians about the shoulder, in the figure's own space.
 *
 * Zero points the arm straight ahead; negative is up. The swing starts above
 * the forehead and finishes across the belly, which is the motion the owner
 * described — a rat bringing whatever it is holding down onto somebody, rather
 * than throwing a punch.
 */
// Widened on the owner's call: the arm now starts back over the crown of the
// head rather than at the forehead, and finishes past the belly down by the
// knees. That is about 200 degrees of arc against the 120 it used to travel,
// which is what makes a cutlass swing look like a swing and not a nod.
const SWING_UP = -2.0;
const SWING_DOWN = 1.5;

const ADD = Phaser.BlendModes.ADD;

export { BOT_NAMES } from "./roster";

/** One combatant's identity + the cosmetic traits used to draw its figure. */
export interface FighterSpec {
  name: string;
  isPlayer: boolean;
  /**
   * A training dummy: it walks about and can be shot, and it never shoots back.
   *
   * The tutorial needs something to aim at, and something that fights while you
   * are still learning which stick moves you is not a lesson, it is a mugging.
   * It is a flag on the spec rather than a separate controller because the only
   * difference is whether the trigger is ever pulled — everything else about a
   * dummy has to look exactly like a rat, or the player spends the tutorial
   * learning to read something the real game does not contain.
   */
  passive?: boolean;
  traits: CharacterTraits;
  /** Weapon this fighter spawns holding — the player's is whatever they equipped. */
  weaponIndex?: number;
  /**
   * The WEAPONS indices this fighter is allowed to carry, in switch order.
   *
   * Ownership, enforced where it actually matters. Every rat used to spawn
   * holding the entire roster and the switch button cycled all of it, which
   * made the store decorative: you could buy the bazooka or press the switch
   * button five times. Now the switch cycles exactly what was bought, and a
   * loadout that has bought nothing is a pistol and a pair of fists.
   */
  arsenal?: number[];
  /** Store item ids worn into the match, so bought kit shows on the rat. */
  gear?: string[];
  /** In a room: which seat this rat is. See net/protocol.ts. */
  slot?: number;
  /** In a room: a person, not a bot — so the name is worn like the player's. */
  human?: boolean;
}

interface Zone {
  x: number;
  y: number;
  w: number;
  h: number;
  label: string;
  /** Everything drawn for this zone, so it can be hidden while dormant. */
  parts: Phaser.GameObjects.GameObject[];
}

interface FigureParts {
  container: Phaser.GameObjects.Container;
  /** The weapon, hung on the paw. Its own sprite rather than baked into the arm. */
  gun: Phaser.GameObjects.Image;
  torso: Phaser.GameObjects.Image;
  head: Phaser.GameObjects.Image;
  backLeg: Phaser.GameObjects.Image;
  frontLeg: Phaser.GameObjects.Image;
  tail: Phaser.GameObjects.Image;
  jet: Phaser.GameObjects.Image;
  /** The near upper arm, pivoting at the shoulder; drawn over the gun. */
  arm: Phaser.GameObjects.Image;
  /** The near forearm, its fist on the grip. */
  fore: Phaser.GameObjects.Image;
  /** The far arm, behind the body and the gun: its fist steadies the weapon. */
  farArm: Phaser.GameObjects.Image;
  farFore: Phaser.GameObjects.Image;
  all: Phaser.GameObjects.Image[];
}

/** Explicit locomotion state — drives animation/audio hooks off transitions. */
type FighterState = "ground" | "air" | "thrust" | "dead";

// Remote bodies start at guessed coordinates until their first state arrives.
function targetable(f: Fighter) {
  return !f.dead && (!f.puppet || !!f.wire);
}

interface Fighter extends PlacementOrder {
  idx: number;
  name: string;
  isPlayer: boolean;
  /** The room seat, when there is a room. -1 otherwise. */
  slot: number;
  /**
   * Somebody else's rat. Its owner simulates it and reports where it is
   * (net/protocol.ts); here it is a figure that follows those reports — no
   * physics of its own, no controller, and nothing it does here can hurt
   * anyone, because `damage` only reports hits by rats this browser owns.
   */
  puppet: boolean;
  /** Played by a person, here or on another device; a bot otherwise. */
  human: boolean;
  /** Where the wire last put a puppet, and when. See applyPuppet. */
  wire: { x: number; y: number; vx: number; vy: number; at: number; grounded: boolean } | null;
  /** The puppet's recent reports, drawn a little in the past (puppetTrail.ts). */
  trail?: PuppetTrail;
  /** See {@link FighterSpec.passive}. */
  passive: boolean;
  traits: CharacterTraits;
  /** Weapons this rat may switch between — see {@link FighterSpec.arsenal}. */
  arsenal: number[];
  /**
   * Fraction of incoming damage absorbed, 0..1.
   *
   * Always zero today, and kept as a hook rather than deleted: armour used to be
   * something the store sold, and selling flat damage reduction in a game with a
   * real-money pot is selling a better chance of being paid. If protection ever
   * comes back it has to be something won or found in the match, not bought
   * before it — and this is where it would land.
   */
  armour: number;
  /** Movement multiplier. Weapons move it; nothing purchasable does. */
  speedMul: number;
  /** Jetpack capacity. Every rat's is the same — the bigger tank is not for sale. */
  fuelMax: number;
  /** Recoil impulse, 0..1, decayed every frame — drives the shooting pose. */
  kick: number;
  /** Flinch impulse, 0..1, decayed every frame — drives the taking-a-hit pose. */
  flinch: number;
  /** When a hit on this rat was last shown ahead of the server's word (scene ms). */
  predictedAt?: number;
  /** Spawn protection: hits before this time do nothing. */
  invulnUntil: number;
  /** Ducked down — a shorter hitbox that fits through low gaps. */
  crouching: boolean;
  /** 0..1 eased crouch, so the pose settles instead of snapping. */
  crouchBlend: number;
  /** Air-dive bookkeeping: last stick x, next allowed dive, dive end time. */
  lastDirX: number;
  nextDiveAt: number;
  diveUntil: number;
  diveDir: number;
  fig: FigureParts;
  label?: Phaser.GameObjects.Text;
  /**
   * Overhead health bar, on every rat except the one being played — that one
   * reads its health off the HUD. Two images sharing the 1x1 "px" texture
   * rather than Shapes or a Graphics, so fifty of them still batch into the
   * same draw call as everything else built from it.
   */
  hpBg?: Phaser.GameObjects.Image;
  hpFill?: Phaser.GameObjects.Image;
  sprite: Phaser.Types.Physics.Arcade.SpriteWithDynamicBody; // invisible physics body
  facing: number; // -1 | 1
  hp: number;
  score: number;
  kills: number;
  streak?: KillStreak;
  deaths: number;
  scoreTime: number;
  weaponIndex: number;
  mags: number[]; // rounds currently in each weapon's clip
  reserves: number[]; // reserve ammo held for each weapon
  reloading: boolean;
  reloadEndsAt: number;
  nextFireAt: number;
  nextMeleeAt: number;
  /** When the current melee arc started, and how long it runs. See melee(). */
  swingAt: number;
  /**
   * How much of the barrel is NOT inside a wall, 0..1.
   *
   * 1 is the ordinary case: nothing in the way, the whole gun is drawn and
   * the round leaves the end of it. Anything less is a barrel buried in
   * solid geometry — the sprite is cut off at the surface and the muzzle
   * comes back to meet it. See {@link ArenaScene.clipBarrel}.
   */
  gunClip: number;
  /**
   * The angle the arm was actually POSED at, last frame.
   *
   * Not the same as armAngle(): a melee swing takes the arm off the aim and
   * throws it over the rat's head, and for those few frames the gun is drawn
   * along the chop rather than along the crosshair. Recomputing the aim here
   * put the shot on a line the barrel was nowhere near — a round leaving the
   * empty air beside a rat mid-swing, and a barrel testing clear of a wall it
   * was buried in. Whatever was drawn is what the player aimed, so it is the
   * angle everything downstream uses.
   */
  armRot: number;
  swingMs: number;
  grenades: number;
  nextNadeAt: number;
  fuel: number;
  launched: boolean;
  aimX: number;
  aimY: number;
  dead: boolean;
  respawnAt: number;
  zoneAcc: number;
  zoneProgress: number;
  grounded: boolean;
  /** Standing on a slope. Arcade knows nothing about these, so it is tracked
   *  here and OR-ed into every test that asks whether the rat is on the ground. */
  onRamp: boolean;
  thrusting: boolean; // jetpack actively firing this tick
  state: FighterState;
  fallVy: number;
  ai?: {
    nextDecision: number;
    moveDir: number;
    wantFly: boolean;
    /** Who it is fighting. -1 until it has picked somebody. */
    targetIdx: number;
    /** Keep ducking until this time — set when the bot walks into something. */
    crouchUntil: number;
    /** How wide this bot's aim wanders, in radians. Fixed per rat for a match. */
    aimErr: number;
    /** The current wander, re-rolled with every decision. */
    aimBias: number;
    /** When it last changed target — it does not shoot the instant it looks. */
    acquiredAt: number;
    /** Firing until this time, then quiet until nextBurstAt. */
    burstUntil: number;
    nextBurstAt: number;
    /** Where its gun points now, in radians; it swings toward the target. */
    aimAng: number;
    /** How fast it swings, in radians a second. Fixed per rat for a match. */
    turnRate: number;
    /** Its beat from acquiring a target to shooting. Fixed per rat for a match. */
    reactionMs: number;
    /** Not before this time (the scene's clock) does it think about a grenade. */
    nextNadeAt: number;
  };
}

/**
 * A cloud of ratting gas, sitting where a grenade went off.
 *
 * Deliberately not a physics body and not a particle emitter. It is a handful
 * of tinted images that are tweened once when they appear and once when they
 * go, and a circle in this record that the damage loop reads — so a room full
 * of gas costs the GPU a few extra quads and the CPU nothing per frame. A
 * per-cloud emitter, or a Graphics redrawn each tick, would put the cost of
 * the effect on exactly the frames where the room is already busiest.
 */
interface GasCloud {
  x: number;
  y: number;
  /** Who threw it — the kill belongs to them. */
  owner: number;
  /** When it clears. */
  until: number;
  /** Next damage tick, so the bite is a fixed rate rather than a frame rate. */
  nextBiteAt: number;
  puffs: Phaser.GameObjects.Image[];
  /** The throw that laid it, which every bite names. */
  shot: number;
}

export interface ArenaConfig {
  fighters: FighterSpec[]; // index 0 is the local player
  /** Which price tier this match is for — decides the arena's palette. */
  tierId?: string;
  /** Which level to build. Defaults to the sewer, which is the paid arena. */
  arena?: ArenaDef;
  /** How long the fight runs. Only the tutorial wants anything but the default. */
  matchSeconds?: number;
  training?: boolean;
  /**
   * Which palette to paint it in, when the room is not named by a price tier.
   * Free play has no tier, and a match with no tier used to fall through to the
   * $1 room's colours — the free map would have been the sewer wearing a
   * different floor plan.
   */
  paletteId?: string;
  /**
   * Rejoining a match already in progress: how far in it is, and the scores
   * everyone was on. Without this a player whose phone died would drop back into
   * a fresh match and lose everything they had earned.
   */
  resume?: {
    elapsedMs: number;
    self: PlacementOrder & { score: number; kills: number; deaths?: number };
    rivals: (PlacementOrder & { name: string; score: number; kills: number; deaths?: number })[];
  };
  /** Periodic heartbeat so the match can survive the tab being killed. */
  onSnapshot?: (s: {
    self: PlacementOrder & { score: number; kills: number; deaths?: number };
    rivals: (PlacementOrder & { name: string; score: number; kills: number; deaths?: number })[];
  }) => void;
  /**
   * The match is over: here is the board and here is what the client claims
   * happened while producing it.
   *
   * It used to hand over a player count as well, and that number decided how
   * many entry fees the pool was settled against — a figure produced inside
   * the simulation the player is running. The receipt already knows how many
   * stakes were collected, so the arena is no longer asked.
   */
  onEnd: (ranked: RankedPlayer[], report: MatchReport) => void;
  /**
   * A room match left without the room's board: the connection lost for
   * good, or the board too long in coming. Not a result: the match goes on
   * in the room and the way back stays (tester session, 2026-10-18).
   */
  onLost?: (why: string) => void;
  /**
   * The room this match is in, when it is in one. Then the clock, the zone,
   * everyone's health and score, and the end all come from the server, and
   * the scene simulates only the rats this browser owns — see the note on
   * `Fighter.puppet` and the whole of net/protocol.ts.
   */
  net?: { room: RoomClient };
}

/** When the page last went out of sight: a frame gap across it is the player away, not a stall. */
let lastHiddenAt = 0;
/** When the window last lost focus while still showing (a call, the notification shade). */
let lastBlurAt = 0;
if (typeof document !== "undefined") {
  document.addEventListener("visibilitychange", () => {
    if (document.hidden) lastHiddenAt = performance.now();
  });
  window.addEventListener("blur", () => {
    lastBlurAt = performance.now();
  });
}

export class ArenaScene extends Phaser.Scene {
  /** The zoom that gives this screen's view the same area as everyone's (VIEW_AREA). */
  private viewFit(): number {
    const w = this.scale.width / this.rs;
    const h = this.scale.height / this.rs;
    return Math.sqrt((w * h) / VIEW_AREA) || 1;
  }

  /** Canvas pixels per stage unit (renderScale.ts); the camera zooms by it too. */
  private rs = renderScale();
  private cfg!: ArenaConfig;
  private arena: ArenaDef = ARENA_SEWER;
  private matchSeconds = MATCH_SECONDS;
  /**
   * Built while its match was already live (a reload, a rejoin) without the
   * room's position for this player's rat yet: the first welcome that brings
   * one moves the rat there, once, within this time (performance.now()).
   * Never set for a scene built before the match, so an ordinary reconnect
   * never moves a rat its own game has been steering.
   */
  private anchorUntil = 0;
  /** Where this game reported its own rat lately (sendStates), for anchorUntil. */
  private sentAt: { x: number; y: number; t: number }[] = [];
  /** Starting points dealt out farthest-first at match start — see dealSpawns. */
  private spawnDeck: { x: number; y: number }[] = [];
  private get worldW() {
    return this.arena.world.w;
  }
  private get worldH() {
    return this.arena.world.h;
  }
  private palette!: ArenaPalette;
  private fighters: Fighter[] = [];
  private platforms!: Phaser.Physics.Arcade.StaticGroup;
  /** The same ledges, for a constant-time "is this a platform" (nadePath). */
  private platformSet = new Set<Phaser.GameObjects.GameObject>();
  /** Those platforms' bodies as rectangles, for nadePath: they never move once built (buildLevel). */
  private platformRects: { l: number; t: number; r: number; b: number }[] | null = null;
  /** Every solid rectangle in the level, in the form {@link rayHit} wants. */
  private solids: { l: number; r: number; t: number; b: number }[] = [];
  /** Sloped ground. Resolved by hand every frame — see {@link resolveRamps}. */
  private ramps: { l: number; r: number; top: number; bottom: number; dir: number }[] = [];
  private nadeWarn!: Phaser.GameObjects.Graphics;
  private nextNadeBeepAt = 0;
  /** Live gas clouds. See {@link GasCloud}. */
  private gas: GasCloud[] = [];
  /** No bot throws a grenade before this time: the room's own gap (BOT_NADE_ROOM_GAP_MS). */
  private nextBotNadeAt = 0;
  /** Overhead marker for the local player. */
  private selfMark!: Phaser.GameObjects.Image;
  private pickups!: Phaser.Physics.Arcade.StaticGroup;
  private bullets!: Phaser.Physics.Arcade.Group;
  private nextStandingsAt = 0;
  private shotTrails!: Phaser.GameObjects.Graphics;
  private nades!: Phaser.Physics.Arcade.Group;
  /** The dashed throw preview. One Graphics, redrawn every frame it is held. */
  private nadeGuide!: Phaser.GameObjects.Graphics;
  private rockets!: Phaser.Physics.Arcade.Group;
  private zones: Zone[] = []; // candidate sites; exactly one is live at a time
  private activeZone = 0;
  private zoneEndsAt = 0;
  private zoneArrow!: Phaser.GameObjects.Graphics;
  private zoneArrowLabel!: Phaser.GameObjects.Text;
  private nextSnapshotAt = 0;
  private startedAt = 0;
  /** When the ready count ends and the fight is live. Zero once it has. */
  private startsAt = 0;
  /** Set in create, spent on the first rendered frame — see {@link update}. */
  private countPending = false;
  private lastCount = -1;
  /** When the current numeral appeared, for its pop. */
  private countPopAt = 0;
  private countText!: Phaser.GameObjects.Text;
  private countSub!: Phaser.GameObjects.Text;
  private ended = false;
  /** Stopped at the whistle, waiting for the room's board. See freeze(). */
  private frozen = false;
  /**
   * This game's running number for its shots, throws and swings. Every hit it
   * reports names the one that caused it, and the room checks the hit against
   * it (server/src/room.ts, the shot ledger).
   */
  private shotSeq = 0;
  private decoys?: DecoyField;
  private aimReview?: AimReview;
  private feedId = 0;
  /** The blade hint is worth saying once, and insufferable said every second. */
  private saidBlade = false;
  // ---- What the player did, counted as they did it. See MatchReport. ----
  // Counted here rather than reconstructed afterwards from the board, because a
  // number derived from the score cannot contradict the score, and contradiction
  // is the entire signal.
  private shotsFired = 0;
  private shotsLanded = 0;
  private swingsTaken = 0;
  private zoneSecs = 0;
  /** Gaps between TRIGGER PRESSES — never between shots. See recordTap. */
  private taps: number[] = [];
  private lastTapAt = 0;
  private wasFiring = false;
  /** How many bots currently have the player as their target. See pickTarget. */
  private huntingPlayer = 0;

  // ---- The room, when there is one. ----
  private net: RoomClient | null = null;
  private offNet: (() => void) | null = null;
  private nextNetSendAt = 0;
  private slotToIdx = new Map<number, number>();
  /** Whose each seat is, a player's wallet or null for a bot. See seatTaken. */
  private seatWallet = new Map<number, string | null>();
  private platformCollider: Phaser.Physics.Arcade.Collider | null = null;
  private pickupOverlap: Phaser.Physics.Arcade.Collider | null = null;
  /** Every pickup in the order it was placed, so a pickup has a number the wire can name. */
  private pickupList: Phaser.Physics.Arcade.Image[] = [];
  /** The room's board, once it has sent one. */
  private serverRanking: RankingRow[] | null = null;

  private sparks!: Phaser.GameObjects.Particles.ParticleEmitter;
  private smoke!: Phaser.GameObjects.Particles.ParticleEmitter;
  private flame!: Phaser.GameObjects.Particles.ParticleEmitter;

  constructor() {
    super("arena");
  }

  /**
   * The item art, loaded before anything is built.
   *
   * These are the painted weapons in `public/assets/items/v2`, trimmed by
   * `scripts/import-art.sh`. They are shared across every rat in the match — one
   * texture per weapon, not one per rat per weapon — which is why adding guns to
   * the roster is now nearly free.
   */
  preload() {
    // Gate create() on the shared load, including cold starts.
    const ready = preloadBakedRat();
    const baked = new Phaser.Loader.File(this.load, { type: "bakedRat", key: "bakedRat", url: "" });
    baked.load = () => {
      // preloadBakedRat retries until the rendered rat is in; the match waits for it.
      void ready
        .then(() => this.load.nextFile(baked, true));
    };
    this.load.addFile(baked);
    for (const [index, a] of ITEM_ART.entries()) {
      if (!this.textures.exists(a.key)) {
        this.load.image(a.key, weaponArtSrc(index));
      }
    }
    if (!this.textures.exists("it_missile")) this.load.image("it_missile", assetUrl("assets/items/v2/missile.png"));
    // The jetpack is not in ITEM_ART — nothing holds it — but every rat wears
    // one, and it was the last thing in the match still being drawn as a
    // rounded rectangle with a dot on it.
    if (!this.textures.exists("it_jetpack")) this.load.image("it_jetpack", assetUrl("assets/items/v2/jetpack.png"));
    if (!this.textures.exists("it_gasnade")) this.load.image("it_gasnade", fieldIconSrc("gas"));
    if (!this.textures.exists("pu_health")) this.load.image("pu_health", fieldIconSrc("health"));
    if (!this.textures.exists("pu_fuel")) this.load.image("pu_fuel", fieldIconSrc("fuel"));
    if (!this.textures.exists("pu_weapon")) this.load.image("pu_weapon", fieldIconSrc("ammo"));
  }

  init(cfg: ArenaConfig) {
    this.cfg = cfg;
    this.net = cfg.net?.room ?? null;
    this.offNet?.();
    this.offNet = null;
    this.slotToIdx = new Map();
    this.serverRanking = null;
    this.pickupList = [];
    this.arena = cfg.arena ?? ARENA_SEWER;
    this.matchSeconds = cfg.matchSeconds ?? MATCH_SECONDS;
    this.fighters = [];
    this.decoys = this.aimReview = undefined;
    this.zones = [];
    // The images themselves die with the old scene; the records would not.
    this.gas = [];
    this.ended = false;
    this.startsAt = 0;
    this.countPending = false;
    this.lastCount = -1;
    this.feedId = 0;
    this.saidBlade = false;
    this.huntingPlayer = 0;
    this.shotsFired = 0;
    this.shotsLanded = 0;
    this.swingsTaken = 0;
    this.zoneSecs = 0;
    this.taps = [];
    this.lastTapAt = 0;
    this.wasFiring = false;
  }

  /**
   * The top surface of the ground, in world px.
   *
   * By contract the first platform in an {@link ArenaDef} is the ground, and in
   * both arenas it runs the entire width of the world. That makes this a real
   * floor rather than one more ledge, and it is used as one: the physics world
   * ends here, projectiles die here, and any rat found below it is put back on
   * top of it.
   */
  private floorY = 0;

  create() {
    matchPresentation.standings = [];
    this.nextStandingsAt = 0;
    // Dev-only handle so the fight can be measured from outside rather than
    // reasoned about. "Nobody is dying" needed a number, not an opinion.
    if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__arena = this;
    this.startedAt = this.time.now;
    // The physics world stops at the FLOOR, not at the bottom of the map.
    //
    // This is the whole of the owner's "some rats can go beyond floor level,
    // and they can also shoot out". The ground was a 40px-thick slab with the
    // world's own bottom edge 40px below it, and anything that tunnelled into
    // that slab — a fast fall, a respawn landing in it, a body shoved down by
    // geometry — came to rest in the gap underneath, standing on the world
    // bound. Down there it was fully playable: it could walk the length of the
    // map, and it could shoot up through a floor that nothing else could shoot
    // back through. A pocket the width of the world that only bugs could reach.
    //
    // Ending the world at the floor's surface closes it outright rather than
    // patching the ways in, which is the only version of this fix that stays
    // fixed: every body already sets collideWorldBounds, so the floor is now
    // the hard limit of where anything can be.
    const g0 = this.arena.platforms[0];
    this.floorY = g0.y - g0.h / 2;
    this.physics.world.setBounds(0, 0, this.worldW, this.floorY);
    // See GRAVITY: 40% of the original 1000. The max-fall cap below
    // still guards the discrete-solver tunneling case.
    this.physics.world.gravity.y = GRAVITY;

    this.buildTextures();
    this.registerFigureTextures();
    this.buildBackground();
    this.buildLevel();
    this.buildZones();
    this.buildEmitters();
    this.buildPickups();

    this.bullets = this.physics.add.group({ allowGravity: false });
    this.nades = this.physics.add.group({ allowGravity: true });
    // A rocket is under thrust and flies where it is pointed; the group no
    // longer applies gravity to one. Grenades are thrown, and still arc.
    this.rockets = this.physics.add.group({ allowGravity: false });
    // Above the fighters, below the HUD. Drawn in world space so it sits in
    // the room with the rat rather than floating on the screen.
    this.nadeGuide = this.add.graphics().setDepth(8).setVisible(false);
    // The danger ring around a live grenade, drawn in the room rather than on
    // the screen so it lies on the floor the rat is standing on.
    this.nadeWarn = this.add.graphics().setDepth(8).setVisible(false);

    const total = this.cfg.fighters.length;
    hudStore.playerCount = total;
    this.dealSpawns(total);
    // Rebuilt mid-match (a reload, another device): this player's rat stands
    // where the room has it. A fresh spawn was a jump the room refused, every
    // move and hit with it, for seconds (tester session, 2026-10-14).
    // Only a position just given: the rat moves on, and an older one would be
    // the same refused jump.
    const back = this.net?.phase === "live" && performance.now() - this.net.selfAtTime < 3000 ? this.net.selfAt : null;
    if (this.net?.phase === "live" && !back) this.anchorUntil = performance.now() + 15_000;
    for (let i = 0; i < total; i++) {
      const f = this.spawnFighter(this.cfg.fighters[i], i, back && this.cfg.fighters[i].isPlayer ? back : undefined);
      if (f.slot >= 0) this.slotToIdx.set(f.slot, i);
      // Put the weapon it spawned holding into its hand.
      //
      // buildFigure always builds the rig gripping ITEM_ART[0], and dressGun
      // used to be called from exactly one place: the switch button. So a rat
      // that spawned on anything other than the pistol was drawn holding a
      // pistol until it switched — and the player who had equipped the cutlass
      // in the store spawned looking at a sidearm that would not fire, because
      // the weapon they were actually carrying was a blade and the trigger
      // belongs to the fist button. Two different sources of truth for "what am
      // I holding", and this is the line that removes the second one.
      this.dressGun(f);
      this.fighters.push(f);
    }

    this.rebuildColliders();
    // No collider for the bullets, and no overlap against the rats either.
    //
    // Arcade decides a hit by asking where a body ENDED UP after the step, and
    // a body that ended up inside a rat standing behind a wall has already gone
    // through the wall to get there — Arcade has no idea it did, and reports a
    // clean hit. The swept test that would have caught it lives in the scene's
    // update, which Phaser runs BEFORE the physics step, so it never saw that
    // round until the frame after the damage had already been dealt. Two
    // systems answering the same question, and the wrong one answering first.
    //
    // {@link sweepProjectiles} is the only answer now. See its note.
    // A thrown grenade BOUNCES. It used to detonate on the first thing it
    // touched, which meant the bounce coefficient set on its own body was never
    // once used and a throw could not be skipped off a wall or rolled under a
    // ledge — it went off wherever the arc first met the world. The fuse decides
    // when it explodes; the level only decides where it ends up.
    this.physics.add.collider(this.nades, this.platforms, (n) => {
      const g = n as Phaser.Physics.Arcade.Image;
      const b = g.body as Phaser.Physics.Arcade.Body;
      if (Math.hypot(b.velocity.x, b.velocity.y) > 90 && this.inView(g.x, g.y)) {
        sfx.event("footstep", g.x);
      }
    });

    // Rejoining: wind the clock forward and give everyone back their scores.
    const res = this.cfg.resume;
    if (this.net) {
      // The room's clock, not ours. See syncClock.
      this.syncClock();
      for (const [slot, seat] of this.net.seats) this.seatWallet.set(slot, seat.bot ? null : seat.wallet ?? null);
      this.offNet = this.net.on((e) => this.onNet(e));
      this.events.once("shutdown", () => {
        this.offNet?.();
        this.offNet = null;
      });
      // Where everyone stood when this arena opened, as the room last said,
      // so a rejoin sees rats that are not moving (or whose games are gone)
      // rather than none (review, 2026-10-12).
      for (const st of this.net.lastStates.values()) this.onWireState(st);
    } else if (res) {
      this.startedAt = this.time.now - res.elapsedMs;
      const restore = (f: Fighter, saved: typeof res.self) => {
        f.score = saved.score;
        f.kills = saved.kills;
        f.deaths = saved.deaths ?? 0;
        f.firstKill = saved.firstKill;
        f.firstDeath = saved.firstDeath;
        f.firstPoint = saved.firstPoint;
      };
      restore(this.fighters[0], res.self);
      for (const r of res.rivals) {
        const f = this.fighters.find((x) => !x.isPlayer && x.name === r.name);
        if (f) restore(f, r);
      }
    } else {
      // Fresh match: hold everyone for the count, and start the match clock at
      // the end of it rather than now, so the five seconds are not billed to
      // anybody's playing time.
      //
      // Armed here but not *timed* here. create() runs before a single frame has
      // been drawn — it builds the backdrop, rasterises forty rats and lays out
      // the level, which on a phone is a second or two of wall clock the player
      // spends looking at a black screen. Starting the count from this instant
      // spent that time invisibly, and the owner would have seen a five-second
      // count open on "3". It starts on the first frame that actually renders.
      this.countPending = true;
    }

    this.buildCountdown();

    const player = this.fighters[0];
    const cam = this.cameras.main;
    cam.setBounds(
      -CAM_OVERSCAN_X,
      -CAM_OVERSCAN_TOP,
      this.worldW + CAM_OVERSCAN_X * 2,
      this.worldH + CAM_OVERSCAN_TOP + CAM_OVERSCAN_BOTTOM,
    );
    // Hold whoever is playing in the middle of the frame. The old 200x140
    // deadzone let them drift a fifth of the screen width from centre before
    // the camera moved at all, so running, gliding or jetpacking spent most of
    // its time with the rat off to one side and the useful part of the view
    // behind them. A small deadzone still absorbs the jitter of a walk cycle
    // without ever letting the subject leave the middle.
    this.selfMark = this.add
      .image(player.sprite.x, player.sprite.y - 64, "selfmark")
      .setDisplaySize(46, 27)
      .setDepth(12);

    cam.startFollow(player.sprite, true, 0.16, 0.18);
    cam.setDeadzone(70, 50);
    cam.fadeIn(360, 8, 8, 10);
    try {
      // Both of these are kept deliberately light. A strong vignette plus a hot
      // bloom reads as "atmospheric" on a still frame and as fog in a firefight:
      // it eats the edge contrast that tells a player where a ledge stops and
      // which rat is aiming at them. Mood is the backdrop's job, not the lens's.
      //
      // Turn the lights up. The room was dark enough that the owner reported
      // losing sight of their own rat in it, and a dim arena is not atmosphere
      // when the thing it is hiding is the thing you are controlling. The
      // vignette drops to less than half the strength it had and opens wider, so
      // it still frames the view without closing in on it, and a colour matrix
      // lifts the whole scene — backdrop, level and rats together, so contrast
      // between them is preserved rather than flattened by lighting one layer.
      cam.postFX?.addVignette(0.5, 0.5, 1.05, 0.1);
      // Bloom is the heaviest thing the arena draws: extra full-screen buffers
      // and blur passes every frame. On low graphics (every phone by default)
      // it goes; the light and the vignette stay (owner, 2026-10-07: the
      // picture went white mid-match on a phone, the graphics lost).
      if (getSettings().quality !== "low") cam.postFX?.addBloom(0xffffff, 1, 1, 0.5, 0.28);
      cam.postFX?.addColorMatrix().brightness(1.22, true);
    } catch {
      /* canvas fallback */
    }

    // static minimap geometry
    hudStore.map.w = this.worldW;
    hudStore.map.h = this.worldH;
    hudStore.map.zones = this.zones.map((z) => ({ x: z.x, y: z.y, w: z.w, h: z.h }));
    hudStore.map.platforms = this.platforms
      .getChildren()
      .map((p) => {
        const s = p as Phaser.Physics.Arcade.Sprite;
        return { x: s.x, y: s.y, w: s.displayWidth, h: s.displayHeight };
      })
      // Slopes are not in the platform group — they have no bodies — but they
      // are terrain, and a minimap that omits half the ground is a worse map
      // than no minimap.
      .concat(
        this.arena.ramps.map((r) => ({ x: r.x, y: r.y, w: r.w, h: r.h })),
      );
  }

  // ---------- textures ----------

  private buildTextures() {
    let g = this.make.graphics({ x: 0, y: 0 });
    g.fillStyle(0xffffff, 1).fillRect(0, 0, 8, 8);
    g.generateTexture("px", 8, 8);
    g.destroy();

    // white body used only as the invisible physics sprite
    g = this.make.graphics({ x: 0, y: 0 });
    g.fillStyle(0xffffff, 1).fillRoundedRect(8, 20, 28, 34, 8);
    g.generateTexture("body", 44, 60);
    g.destroy();

    this.makeGlow("glow", 96);
    this.makeGlow("spark", 10);
    this.makeGlow("smoke", 30);
    this.makeGlow("flame", 22);
    this.makeBullet();
    this.makeMuzzleFlare();
    this.shotTrails = this.add.graphics().setDepth(5.9);
    this.makeJetpack();
    this.makeSelfMark();
    this.makeNade();
    this.makeRocket();
    this.makeWall();
    this.makePipe();
    this.makeTunnel();
    this.cacheBoreLifts();
  }

  /**
   * Where each weapon's barrel axis sits above the fist, in rig units.
   *
   * Cached once because it needs the loaded art's aspect ratio and the answer
   * never changes: see {@link boreLift}. Without it a round leaves the middle
   * of the sprite's bounding box — which on every one of these guns is inside
   * the grip, well under the barrel — and the shot lands low. That is the
   * owner’s "the bullets are coming out at the bottom of the gun, not at the
   * mouth", and it got worse the moment the art doubled in size.
   */
  private boreLifts: number[] = [];
  /** Each weapon picture's height over its width: where the second paw lands on it. */
  private gunAspects: number[] = [];

  private cacheBoreLifts() {
    this.boreLifts = ITEM_ART.map((a, i) => {
      if (!this.textures.exists(a.key)) return 0;
      const src = this.textures.get(a.key).getSourceImage();
      return boreLift(i, src.width, src.height);
    });
    this.gunAspects = ITEM_ART.map((a) => {
      if (!this.textures.exists(a.key)) return 0.4;
      const src = this.textures.get(a.key).getSourceImage();
      return src.width ? src.height / src.width : 0.4;
    });
  }

  /** Register each fighter's articulated part canvases as textures. */
  private registerFigureTextures() {
    this.cfg.fighters.forEach((_spec, i) => this.registerFigureTexturesFor(i));
  }

  private registerFigureTexturesFor(i: number) {
    const spec = this.cfg.fighters[i];
    {
      const c = buildFigureCanvases(spec.traits, WEAPONS.length, spec.gear);
      // The arm cut at the elbow, twice: the near arm over the gun and the far
      // arm, darker, behind it (owner, 2026-09-29: the gun between the paws).
      const near = splitArm(c.arms[0]);
      const far = splitArm(c.arms[0], true);
      const parts: [string, HTMLCanvasElement][] = [
        ["torso", c.torso], ["head", c.head], ["leg", c.leg], ["tail", c.tail],
        ["armU", near.upper], ["armF", near.fore], ["farU", far.upper], ["farF", far.fore],
      ];
      // One sheet per rat, each part a frame on it: forty uploads to the GPU as
      // a match opens instead of three hundred and twenty, which was a second
      // and a half of the freeze on a budget phone. A gap between frames keeps
      // the filtering from bleeding one part into the next.
      const GAP = 2;
      const sheet = document.createElement("canvas");
      sheet.width = parts.reduce((w, [, p]) => w + p.width + GAP, 0);
      sheet.height = Math.max(...parts.map(([, p]) => p.height));
      const ctx = sheet.getContext("2d")!;
      const key = `f${i}_rat`;
      if (this.textures.exists(key)) this.textures.remove(key);
      let x = 0;
      const frames: [string, number, number, number][] = [];
      for (const [name, p] of parts) {
        ctx.drawImage(p, x, 0);
        frames.push([name, x, p.width, p.height]);
        x += p.width + GAP;
      }
      // A plain texture, not a CanvasTexture: that one copies every pixel back
      // out of the canvas for its editing API, which nothing here uses.
      const tex = this.textures.create(key, sheet, sheet.width, sheet.height)!;
      tex.add("__BASE", 0, 0, 0, sheet.width, sheet.height);
      for (const [name, fx, w, h] of frames) tex.add(name, 0, fx, 0, w, h);
    }
  }

  private makeGlow(key: string, size: number) {
    const g = this.make.graphics({ x: 0, y: 0 });
    const c = size / 2;
    const steps = 26;
    for (let i = steps; i > 0; i--) {
      g.fillStyle(0xffffff, 0.05);
      g.fillCircle(c, c, c * (i / steps));
    }
    g.generateTexture(key, size, size);
    g.destroy();
  }

  private makeBullet() {
    const g = this.make.graphics({ x: 0, y: 0 });
    g.fillStyle(0xffffff, 0.35).fillRoundedRect(0, 0, 22, 8, 4);
    g.fillStyle(0xffffff, 1).fillRoundedRect(4, 2, 16, 4, 2);
    g.generateTexture("bullet", 22, 8);
    g.destroy();
  }

  private makeRocket() {
    // Warhead, body, and fins — small, but it has to read as a rocket and not
    // a tracer when it is arcing across the room.
    const g = this.make.graphics({ x: 0, y: 0 });
    g.fillStyle(0x8a3a2a, 1).fillTriangle(28, 6, 18, 1, 18, 11);
    g.fillStyle(0x3a3a42, 1).fillRoundedRect(6, 2, 13, 8, 2);
    g.fillStyle(0x55555f, 1).fillRect(8, 3.5, 9, 2);
    g.fillStyle(0x2a2a30, 1).fillTriangle(6, 0, 6, 12, 0, 6);
    g.fillStyle(0xd8ad4e, 1).fillCircle(19, 6, 1.4);
    g.generateTexture("rocket", 30, 12);
    g.destroy();
  }

  /**
   * The caret that floats over the player's own rat.
   *
   * Fifty — now forty — rats built from the same rig, at the same size, in a dim
   * room, and the only thing distinguishing yours was a name in small text above
   * it. That is not findable in a firefight, and losing track of your own body is
   * the single most disorienting thing an arena game can do to you.
   */
  private makeSelfMark() {
    const g = this.make.graphics({ x: 0, y: 0 });
    g.fillStyle(0x120e07, 1).fillRoundedRect(0, 0, 64, 27, 5).fillTriangle(23, 25, 41, 25, 32, 37);
    g.fillStyle(0xffdf88, 1).fillRoundedRect(3, 3, 58, 21, 3).fillTriangle(26, 23, 38, 23, 32, 32);
    g.lineStyle(2.5, 0x21150b);
    g.beginPath().moveTo(13, 8).lineTo(19, 14).lineTo(25, 8).moveTo(19, 14).lineTo(19, 20).strokePath();
    g.strokeRoundedRect(28, 8, 9, 12, 2);
    g.beginPath().moveTo(42, 8).lineTo(42, 18).lineTo(44, 20).lineTo(49, 20).lineTo(51, 18).lineTo(51, 8).strokePath();
    g.generateTexture("selfmark", 64, 37);
    g.destroy();
  }

  private makeJetpack() {
    const g = this.make.graphics({ x: 0, y: 0 });
    g.fillStyle(0x2a2a30, 1).fillRoundedRect(0, 0, 14, 22, 4);
    g.fillStyle(0x45454f, 1).fillRoundedRect(2, 3, 4, 15, 2);
    g.fillStyle(0xd8ad4e, 1).fillCircle(10, 5, 2);
    g.fillStyle(0x18181c, 1).fillRoundedRect(2, 21, 4, 5, 1).fillRoundedRect(8, 21, 4, 5, 1);
    g.generateTexture("jetpack", 14, 26);
    g.destroy();
  }

  /**
   * The thrown canister.
   *
   * Baked down to the same 14x16 key the throw was tuned against rather than
   * scaling the sprite, because an Arcade circle body does not follow its game
   * object's scale — `setCircle` writes a radius in texture pixels and nothing
   * rescales it. A quarter-size canister would have bounced off a hitbox the
   * size of the source render, which on a 44x61 png is a grenade with a
   * two-and-a-half-times oversized body caroming off walls it never touched.
   */
  private makeNade() {
    const src = this.textures.exists("it_gasnade")
      ? (this.textures.get("it_gasnade").getSourceImage() as HTMLImageElement | HTMLCanvasElement)
      : null;
    if (src && src.width) {
      const tex = this.textures.exists("nade")
        ? (this.textures.get("nade") as Phaser.Textures.CanvasTexture)
        : this.textures.createCanvas("nade", 14, 16);
      if (tex && typeof tex.getContext === "function") {
        const ctx = tex.getContext();
        ctx.clearRect(0, 0, 14, 16);
        ctx.drawImage(src, 0, 0, src.width, src.height, 1, 0, 12, 16);
        tex.refresh();
        return;
      }
    }
    const g = this.make.graphics({ x: 0, y: 0 });
    g.fillStyle(0x2f3a2a, 1).fillCircle(7, 8, 6);
    g.fillStyle(0x516040, 1).fillCircle(5, 6, 2);
    g.fillStyle(0x8a8a90, 1).fillRect(5, 0, 4, 3);
    g.fillStyle(0xd8ad4e, 1).fillCircle(11, 2, 1.6);
    g.generateTexture("nade", 14, 16);
    g.destroy();
  }

  private makeWall() {
    const g = this.make.graphics({ x: 0, y: 0 });
    g.fillStyle(0x211c17, 1).fillRect(0, 0, 128, 128);
    const bw = 64;
    const bh = 32;
    const gap = 3;
    const shades = [0x2b261f, 0x322c23, 0x27221b, 0x2f2920];
    for (let row = 0; row < 5; row++) {
      const y = row * bh;
      const off = (row % 2) * (bw / 2);
      for (let bx = -bw; bx < 128 + bw; bx += bw) {
        const x = bx + off;
        g.fillStyle(shades[(row + bx / bw) & 3], 1);
        g.fillRoundedRect(x + gap, y + gap, bw - gap * 2, bh - gap * 2, 2);
        g.fillStyle(0x3a342a, 0.5).fillRect(x + gap, y + gap, bw - gap * 2, 2);
        g.fillStyle(0x120f0c, 0.5).fillRect(x + gap, y + bh - gap - 2, bw - gap * 2, 2);
      }
    }
    g.generateTexture("wall", 128, 128);
    g.destroy();
  }

  private makePipe() {
    const g = this.make.graphics({ x: 0, y: 0 });
    g.fillStyle(0x33333b, 1).fillRoundedRect(0, 0, 240, 64, 16);
    g.fillStyle(0x54545f, 0.9).fillRoundedRect(0, 8, 240, 12, 8);
    g.fillStyle(0x1b1b21, 0.85).fillRoundedRect(0, 44, 240, 14, 8);
    for (const rx of [26, 114, 202]) {
      g.fillStyle(0x22222a, 1).fillRect(rx, -2, 10, 68);
      g.fillStyle(0x45454f, 0.7).fillRect(rx, 8, 10, 10);
    }
    g.generateTexture("pipe", 240, 64);
    g.destroy();
  }

  private makeTunnel() {
    const g = this.make.graphics({ x: 0, y: 0 });
    const c = 140;
    g.fillStyle(0x171410, 1).fillCircle(c, c, 128);
    for (let i = 22; i > 0; i--) {
      g.fillStyle(0x2c6d5f, 0.045);
      g.fillCircle(c, c + 8, 108 * (i / 22));
    }
    g.fillStyle(0x090c0b, 1).fillCircle(c, c + 16, 72);
    g.generateTexture("tunnel", 280, 280);
    g.destroy();
  }

  // ---------- world ----------

  private buildBackground() {
    // The entire backdrop is generated — see backdrop.ts. Each price tier has
    // its own seeded palette, so the room tells you which pool you are in.
    // Anything the camera overscans past the painted world has to be something,
    // or the edges of the map read as the end of the render. One flat plate of
    // rock behind everything costs a single draw and never has to be thought
    // about again.
    const bx = -CAM_OVERSCAN_X;
    const by = -CAM_OVERSCAN_TOP;
    const bw = this.worldW + CAM_OVERSCAN_X * 2;
    const bh = this.worldH + CAM_OVERSCAN_TOP + CAM_OVERSCAN_BOTTOM;
    this.add.rectangle(bx + bw / 2, by + bh / 2, bw, bh, 0x0b0a09).setDepth(-100);

    this.palette = paintBackdrop(
      this,
      { w: this.worldW, h: this.worldH },
      this.cfg.paletteId ?? this.cfg.tierId,
    );

    const dust = this.add.particles(0, 0, "smoke", {
      x: { min: 0, max: this.worldW },
      y: { min: 200, max: this.worldH - 200 },
      lifespan: 4200,
      speedY: { min: -14, max: -4 },
      speedX: { min: -6, max: 6 },
      scale: { min: 0.1, max: 0.4 },
      alpha: { start: 0.14, end: 0 },
      tint: 0xd8ad4e,
      frequency: 340,
      blendMode: ADD,
    });
    dust.setScrollFactor(0.4).setDepth(-52);
  }

  private buildEmitters() {
    this.sparks = this.add
      .particles(0, 0, "spark", {
        lifespan: { min: 180, max: 520 },
        speed: { min: 110, max: 340 },
        angle: { min: 0, max: 360 },
        gravityY: 640,
        scale: { start: 1, end: 0 },
        alpha: { start: 1, end: 0 },
        tint: [0xffe6a6, 0xf0cd6e, 0xff9a4a],
        blendMode: ADD,
        emitting: false,
      })
      .setDepth(8);

    this.smoke = this.add
      .particles(0, 0, "smoke", {
        lifespan: { min: 380, max: 760 },
        speed: { min: 20, max: 80 },
        angle: { min: 0, max: 360 },
        gravityY: -30,
        scale: { start: 0.4, end: 1.5 },
        alpha: { start: 0.5, end: 0 },
        tint: 0x2a251d,
        emitting: false,
      })
      .setDepth(4);

    this.flame = this.add
      .particles(0, 0, "flame", {
        lifespan: { min: 160, max: 320 },
        speed: { min: 40, max: 120 },
        angle: { min: 70, max: 110 },
        gravityY: 160,
        scale: { start: 0.9, end: 0 },
        alpha: { start: 0.9, end: 0 },
        tint: [0xffe6a6, 0xff9a3a, 0xd8ad4e],
        blendMode: ADD,
        emitting: false,
      })
      .setDepth(4);
  }

  /**
   * Collision body only. The look of a ledge is decided by its material and
   * painted into the shared platform layer by buildLevel, so that ~30 ledges
   * cost one display object between them instead of seven each.
   */
  private addPlatform(d: PlatformDef) {
    const body = this.platforms.create(d.x, d.y, "px") as Phaser.Physics.Arcade.Sprite;
    this.platformSet.add(body);
    body.setDisplaySize(d.w, d.h).refreshBody();
    body.setVisible(false);
    // The same rectangle in the form the ray test wants it. Arcade's own bodies
    // are only ever consulted at the end of a physics step, which is too late
    // for anything travelling faster than its own length.
    this.solids.push({ l: d.x - d.w / 2, r: d.x + d.w / 2, t: d.y - d.h / 2, b: d.y + d.h / 2 });
  }

  /**
   * Where does the straight line a-to-b first meet level geometry?
   *
   * Arcade physics resolves overlaps at the end of a step and has no swept test,
   * so a projectile moving further than its own body length in one frame can
   * simply appear on the far side of a wall with no collision ever registered.
   * At 60fps a sniper round covers 41px and the bullet sprite is 22px long, so
   * every ledge in the map thinner than that was transparent to it — and the
   * frame rate is not 60 with fifty rats in the room, which made it worse, and
   * intermittent, and therefore easy to mistake for bad luck.
   *
   * A segment test against the rectangles cannot miss, whatever the frame rate.
   * Slab method, nearest hit wins.
   *
   * A segment that STARTS inside a solid returns null. That is deliberate: a rat
   * standing with its barrel clipped into a ledge should still be able to shoot,
   * and a grenade that has come to rest against a wall should still hurt the rat
   * next to it. Being inside geometry is not cover.
   */
  private rayHit(x1: number, y1: number, x2: number, y2: number): { x: number; y: number } | null {
    const dx = x2 - x1;
    const dy = y2 - y1;
    if (dx === 0 && dy === 0) return null;
    // Cheap reject: only rectangles overlapping the segment's own box can hit.
    const bl = Math.min(x1, x2);
    const br = Math.max(x1, x2);
    const bt = Math.min(y1, y2);
    const bb = Math.max(y1, y2);
    let best = Infinity;
    for (const s of this.solids) {
      if (s.r < bl || s.l > br || s.b < bt || s.t > bb) continue;
      if (x1 > s.l && x1 < s.r && y1 > s.t && y1 < s.b) return null; // started inside
      const t = segBox(x1, y1, dx, dy, s.l, s.r, s.t, s.b);
      if (t >= 0 && t < best) best = t;
    }
    if (best === Infinity) return null;
    return { x: x1 + dx * best, y: y1 + dy * best };
  }

  /**
   * The first rat this segment runs into, ignoring the shooter and the dead.
   *
   * The box tested is the rat's own Arcade body, so it ducks when the rat ducks
   * and there is no second set of hit dimensions to drift out of step with the
   * first. Tested as a SEGMENT rather than as an end position, which is the
   * whole point: a sniper round covers 41px in a frame and a rat is 28px wide,
   * so an end-position test can step clean over somebody without ever
   * overlapping them. That is the same tunnelling that let rounds through
   * walls, and it was hiding in the hit test as well as the wall test.
   *
   * The segment is already clipped to the nearest wall by the time this is
   * called, so cover is settled before anyone is asked whether they were hit.
   */
  private segFighter(x1: number, y1: number, x2: number, y2: number, owner: number): Fighter | null {
    const dx = x2 - x1;
    const dy = y2 - y1;
    if (dx === 0 && dy === 0) return null;
    const bl = Math.min(x1, x2);
    const br = Math.max(x1, x2);
    const bt = Math.min(y1, y2);
    const bb = Math.max(y1, y2);
    let best = Infinity;
    let hit: Fighter | null = null;
    for (const f of this.fighters) {
      if (f.idx === owner || !targetable(f)) continue;
      const b = f.sprite.body;
      // The head, which the physics box does not contain. See HEAD_REACH.
      const top = b.top - HEAD_REACH * (1 - 0.34 * f.crouchBlend);
      if (b.right < bl - 1 || b.left > br + 1 || b.bottom < bt - 1 || top > bb + 1) continue;
      const t = segBox(x1, y1, dx, dy, b.left, b.right, top, b.bottom);
      if (t >= 0 && t < best) {
        best = t;
        hit = f;
      }
    }
    return hit;
  }

  /**
   * Can this point see that one, or is there a wall in between?
   *
   * Used by every blast. Hiding behind something has to actually work, or cover
   * is decoration and the only viable play is to keep moving in the open.
   */
  private canSee(x1: number, y1: number, x2: number, y2: number): boolean {
    return this.rayHit(x1, y1, x2, y2) === null;
  }

  /**
   * Walk every live projectile along the ground it covered since the last
   * physics step, and settle it against the level AND the rats in one pass.
   *
   * This is the only thing that decides whether a round hit anything. Sharing
   * the job with Arcade's colliders is what put shots through walls: Arcade
   * asks where a body ended up, this asks what the body passed through, and
   * Arcade got to answer first because Phaser resolves physics after the
   * scene's update. A round that crossed a ledge and reached a rat in the same
   * step was therefore a clean hit — the wall got its say a frame later, on a
   * bullet that had already done its damage. Fired the other way at a thick
   * wall, a rocket stepped inside the masonry, was noticed overlapping it
   * there, and detonated in the middle of the obstacle rather than on its face.
   *
   * Order is what makes this correct, and it costs nothing: clip the segment at
   * the nearest wall FIRST, then look for a rat along what is left. A wall 10px
   * away beats a rat 200px away at any frame rate, on any machine, with no
   * dependence on how far the projectile happened to travel that frame.
   */
  private sweepProjectiles() {
    for (const o of [...this.bullets.getChildren()]) {
      const b = o as Phaser.Physics.Arcade.Image;
      if (!b.active) continue;
      const px = b.getData("px") as number;
      const py = b.getData("py") as number;
      const owner = b.getData("owner") as number;
      const wall = this.rayHit(px, py, b.x, b.y);
      const ex = wall ? wall.x : b.x;
      const ey = wall ? wall.y : b.y;
      const victim = this.segFighter(px, py, ex, ey, owner);
      if (victim) {
        // Read the round's damage BEFORE destroying it. A destroyed game object
        // takes its DataManager with it, so getData afterwards returns undefined
        // — and undefined damage subtracted from health is NaN, which is never
        // less than or equal to zero, so nothing could ever die again.
        const dmg = b.getData("dmg") as number;
        const src: HitSource = { k: "b", e: (b.getData("shot") as number) ?? 0, w: (b.getData("w") as number) ?? -1 };
        this.impact(victim.sprite.x, victim.sprite.y, b.getData("visualKind") as string);
        b.destroy();
        if (owner === 0) this.shotsLanded++;
        this.damage(victim, dmg, this.fighters[owner], false, src);
        continue;
      }
      if (wall) {
        this.impact(wall.x, wall.y, b.getData("visualKind") as string);
        b.destroy();
        continue;
      }
      if (b.y > this.floorY + 2) {
        b.destroy();
        continue;
      }
      b.setData("px", b.x);
      b.setData("py", b.y);
    }

    for (const o of [...this.rockets.getChildren()]) {
      const r = o as Phaser.Physics.Arcade.Image;
      if (!r.active) continue;
      const px = r.getData("px") as number;
      const py = r.getData("py") as number;
      const owner = r.getData("owner") as number;
      const wall = this.rayHit(px, py, r.x, r.y);
      const ex = wall ? wall.x : r.x;
      const ey = wall ? wall.y : r.y;
      const victim = this.segFighter(px, py, ex, ey, owner);
      if (victim) {
        // A direct hit is the direct damage AND the blast, so a rocket that
        // connects is a kill and one that lands beside you is a wound.
        r.setPosition(victim.sprite.x, victim.sprite.y);
        if (owner === 0) this.shotsLanded++;
        this.damage(victim, r.getData("dmg") as number, this.fighters[owner], false, {
          k: "r",
          e: (r.getData("shot") as number) ?? 0,
          w: (r.getData("w") as number) ?? -1,
        });
        this.explodeRocket(r);
        continue;
      }
      if (wall) {
        // Backed off the face by a few pixels before it goes off. Detonating
        // exactly ON the boundary puts the blast's own line-of-sight tests
        // inside the wall they are being measured from, and a warhead that
        // lands on a wall would deal nothing to the rat standing against it.
        const len = Math.hypot(wall.x - px, wall.y - py) || 1;
        r.setPosition(wall.x - ((wall.x - px) / len) * 4, wall.y - ((wall.y - py) / len) * 4);
        this.explodeRocket(r);
        continue;
      }
      if (r.y > this.floorY + 2) {
        this.explodeRocket(r);
        continue;
      }
      r.setData("px", r.x);
      r.setData("py", r.y);
    }
  }

  /**
   * A slope, which Arcade physics does not have.
   *
   * Arcade collides axis-aligned boxes and nothing else, so there is no body
   * shape that is a ramp. Approximating one as a staircase of little boxes does
   * not work either: a rat walking right into a 6px step is stopped dead by its
   * vertical face, so a staircase you can see is a wall you cannot climb.
   *
   * So the slope is not a body at all. Its surface is a line, {@link resolveRamps}
   * puts standing rats on that line every frame, and the mass underneath is
   * registered with the ray test as a stack of columns so that bullets, rockets
   * and blast line-of-sight all stop at it properly. Nothing else in the scene
   * needs to know the difference.
   */
  private addRamp(d: RampDef) {
    const l = d.x - d.w / 2;
    const r = d.x + d.w / 2;
    const top = d.y - d.h / 2;
    const bottom = d.y + d.h / 2;
    this.ramps.push({ l, r, top, bottom, dir: d.dir });

    // Columns for the ray test: fine enough that a round cannot slip between the
    // staircase and the drawn diagonal, coarse enough not to flood the loop.
    const cols = Math.max(4, Math.round(d.w / 12));
    for (let i = 0; i < cols; i++) {
      const cl = l + (d.w * i) / cols;
      const cr = l + (d.w * (i + 1)) / cols;
      // The higher of the column's two ends, so the occluder never sits below
      // the surface a rat is standing on.
      const t0 = (cl - l) / d.w;
      const t1 = (cr - l) / d.w;
      const y0 = d.dir === 1 ? bottom - t0 * d.h : top + t0 * d.h;
      const y1 = d.dir === 1 ? bottom - t1 * d.h : top + t1 * d.h;
      this.solids.push({ l: cl, r: cr, t: Math.min(y0, y1), b: bottom });
    }
  }

  /**
   * Stand the rats on the slopes.
   *
   * Runs at the top of the frame, which is after Arcade has already stepped the
   * bodies (the physics world updates on the scene's UPDATE event, before
   * `update()` is called), so the positions being corrected here are this
   * frame's and the correction lands before anything renders.
   *
   * A rat is put on a ramp when its feet are within a step of the surface and it
   * is not travelling upward — so walking on is seamless, walking off the top
   * is a normal fall, and jumping or jetpacking away is never grabbed back.
   */
  private resolveRamps() {
    for (const f of this.fighters) {
      f.onRamp = false;
      // A puppet stands where its owner's game stood it, ramps included.
      if (f.dead || f.puppet || !f.sprite.body) continue;
      const b = f.sprite.body;
      const cx = b.center.x;
      let surface = Infinity;
      for (const rp of this.ramps) {
        if (cx < rp.l || cx > rp.r) continue;
        const t = (cx - rp.l) / (rp.r - rp.l);
        const y = rp.dir === 1 ? rp.bottom - t * (rp.bottom - rp.top) : rp.top + t * (rp.bottom - rp.top);
        if (y < surface) surface = y;
      }
      if (surface === Infinity) continue;
      const dy = b.bottom - surface;
      // Below the surface by more than a step means the rat is under the mass,
      // not on it; above it by more than a stride means it is in the air.
      if (dy > RAMP_STEP_UP || dy < -RAMP_STICK_DOWN) continue;
      // Climbing away under its own power: never snapped DOWN onto the slope.
      // But a rat that is already inside the roof is pushed out whatever its
      // velocity. Skipping every rising rat let a jetpack flying up and sideways
      // sail into a pitched roof and, once deeper than a step, through it.
      const rising = b.velocity.y < -20;
      if (rising && dy <= 0) continue;

      // Move the BODY. Not the sprite, and never through updateFromGameObject.
      //
      // This is why nobody could walk up a slope. Arcade integrates bodies on
      // the scene's UPDATE event and copies the result onto the sprites on
      // POST_UPDATE — which is AFTER update() runs. So at this point in the
      // frame every sprite still holds last frame's position, and the old
      // `f.sprite.y -= dy; b.updateFromGameObject();` copied that stale
      // position straight back into the body: the lift worked, and the frame's
      // horizontal travel was thrown away with it. A rat on a ramp advanced
      // only on the frames the lift happened to skip, which measured as five
      // pixels a second up a slope it should cross in half a second, with the
      // occasional step backwards. The jetpack was not a shortcut up the
      // slopes, it was the only way up them.
      b.y -= dy;
      b.updateCenter();
      if (!rising) b.velocity.y = 0;
      // Body only. The sprite used to take the lift too, "so the figure is not
      // drawn a frame behind" — but post-update then adds the body's own move
      // on top, so the sprite (and, next frame, the body synced from it) went
      // up by twice the correction. At rest that was a sub-pixel shiver; on a
      // slow frame, when gravity sinks the rat several pixels into the slope,
      // it threw the rat that far into the air every time: the continuous hop
      // on roofs. The figure is drawn from livePos(), which already includes
      // this correction.
      f.onRamp = !rising;
    }
  }

  private buildLevel() {
    this.platforms = this.physics.add.staticGroup();
    this.platformSet.clear();
    this.platformRects = null;
    this.solids = [];
    this.ramps = [];

    // Every ledge is baked into its own texture, once, and drawn as an image.
    //
    // The baking is the point. A Phaser Graphics is not a picture; it is a
    // display list of vector commands that gets re-tessellated and re-uploaded
    // to the GPU on every single frame. Thirty-odd platforms of brick courses,
    // rivets and moss is thousands of path fills, sixty times a second, forever.
    // Profiling the arena put `batchFillPath` and `bufferData` at the top of the
    // frame — and explained why the frame rate had refused to move whether the
    // match held seventeen rats or fifty, and whether the atmospherics were on
    // or off. None of that was ever the cost.
    //
    // Per platform rather than one big world-sized image, for two reasons that
    // both bite as the map grows: a texture wider than 4096px simply fails on a
    // lot of GPUs, and a world-sized sheet costs full memory for an area that is
    // mostly empty air. This way the memory is proportional to the art that
    // actually exists, and the camera culls the ledges you cannot see.
    for (const p of this.arena.platforms) {
      this.addPlatform(p);

      // Moss crusts over the top lip and drips run below it, so the texture is
      // padded — art clipped at the platform edge looks snapped off.
      const pad = PLATFORM_ART_PAD;
      const tw = Math.ceil(p.w) + pad * 2;
      const th = Math.ceil(p.h) + pad * 2;
      const key = `plat_${this.palette.id}_${p.mat ?? "stone"}_${p.x}_${p.y}_${p.w}_${p.h}`;

      if (!this.textures.exists(key)) {
        const g = this.make.graphics({ x: 0, y: 0 });
        // Drawn at the texture's own centre, but seeded from where the platform
        // actually stands, so identical ledges still weather differently.
        paintPlatform(g, { ...p, x: tw / 2, y: th / 2 }, this.palette, { x: p.x, y: p.y });
        this.bakeGraphics(g, key, tw, th);
      }
      this.add.image(p.x, p.y, key).setDepth(2);
    }

    // Slopes, baked the same way and for the same reason.
    for (const rp of this.arena.ramps) {
      this.addRamp(rp);
      const pad = PLATFORM_ART_PAD;
      const tw = Math.ceil(rp.w) + pad * 2;
      const th = Math.ceil(rp.h) + pad * 2;
      const key = `ramp_${this.palette.id}_${rp.mat ?? "stone"}_${rp.x}_${rp.y}_${rp.w}_${rp.h}_${rp.dir}`;
      if (!this.textures.exists(key)) {
        const g = this.make.graphics({ x: 0, y: 0 });
        paintRamp(g, { ...rp, x: tw / 2, y: th / 2 }, this.palette, { x: rp.x, y: rp.y });
        this.bakeGraphics(g, key, tw, th);
      }
      this.add.image(rp.x, rp.y, key).setDepth(2);
    }
  }

  /**
   * A painted Graphics made into a texture, then thrown away. Painted into a
   * plain canvas and handed over as a plain texture: given a key,
   * generateTexture makes a CanvasTexture, which reads every pixel back out
   * after painting for a pixel API nothing here uses. Across every ledge in
   * the level that was most of a second of the freeze as a match opened on a
   * budget phone (2026-09-29).
   */
  private bakeGraphics(g: Phaser.GameObjects.Graphics, key: string, w: number, h: number) {
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    g.generateTexture(canvas, w, h);
    g.destroy();
    // create() makes no frames; the whole-picture one is what .image(key) draws.
    this.textures.create(key, canvas, w, h)?.add("__BASE", 0, 0, 0, w, h);
  }

  /**
   * Zones. The arena defines several candidate sites but only ONE is live at any
   * moment: it pays out for a while, warns, then vanishes and reopens somewhere
   * else. With a handful of players on a large map, several permanent zones just
   * let everyone farm a corner alone — a single roaming objective forces the
   * lobby to keep colliding. An on-screen arrow points to it whenever it is
   * off-camera, so nobody loses the fight by losing track of the objective.
   */
  private buildZones() {
    for (const { x, y, w, h, label } of this.arena.zones) {
      const glow = this.add
        .image(x, y, "glow")
        .setDisplaySize(w * 1.7, h * 2)
        .setTint(0xd8ad4e)
        .setAlpha(0.22)
        .setBlendMode(ADD)
        .setDepth(2);
      const beam = this.add
        .image(x, y - h / 2 - 40, "glow")
        .setDisplaySize(w * 0.6, 180)
        .setTint(0xf0cd6e)
        .setAlpha(0.1)
        .setBlendMode(ADD)
        .setDepth(2);
      const rect = this.add.rectangle(x, y, w, h, 0xd8ad4e, 0.1).setDepth(3);
      const border = this.add.rectangle(x, y, w, h).setStrokeStyle(2, 0xf0cd6e, 0.7).setDepth(3);
      const text = this.add
        .text(x, y - h / 2 - 16, label, {
          fontFamily: "Oswald, sans-serif",
          fontSize: "18px",
          color: "#f0cd6e",
        })
        .setOrigin(0.5)
        .setDepth(3);
      this.tweens.add({ targets: glow, alpha: { from: 0.14, to: 0.34 }, duration: 1500, yoyo: true, repeat: -1 });
      this.tweens.add({ targets: border, alpha: { from: 0.4, to: 0.9 }, duration: 1000, yoyo: true, repeat: -1 });
      this.zones.push({ x, y, w, h, label, parts: [glow, beam, rect, border, text] });
    }

    // The off-screen pointer. Pinned to the camera, so it is a HUD element that
    // happens to live in the scene rather than something out in the world.
    this.zoneArrow = this.add.graphics().setScrollFactor(0).setDepth(30);
    this.zoneArrowLabel = this.add
      .text(0, 0, "", {
        fontFamily: "Oswald, sans-serif",
        fontSize: "13px",
        color: "#ff6b5e",
      })
      .setOrigin(0.5)
      .setScrollFactor(0)
      .setDepth(31);

    this.setActiveZone(Math.floor(Math.random() * this.zones.length), 0);
  }

  private setActiveZone(idx: number, now: number) {
    this.activeZone = idx;
    this.zoneEndsAt = now + ZONE_LIFETIME_MS;
    this.zones.forEach((z, i) => {
      const on = i === idx;
      for (const p of z.parts) {
        const v = p as Phaser.GameObjects.GameObject & {
          setVisible(b: boolean): unknown;
          setAlpha(a: number): unknown;
        };
        v.setVisible(on);
        if (on) v.setAlpha(1);
      }
    });
  }

  /** Move the zone somewhere it currently is not. */
  private rotateZone(now: number) {
    if (this.zones.length < 2) {
      this.zoneEndsAt = now + ZONE_LIFETIME_MS;
      return;
    }
    let next = this.activeZone;
    while (next === this.activeZone) next = Math.floor(Math.random() * this.zones.length);
    this.setActiveZone(next, now);
    sfx.play("drop");
  }

  /** Point at the live zone whenever it is off-camera. */
  private updateZoneArrow(time: number) {
    const z = this.zones[this.activeZone];
    const cam = this.cameras.main;
    const g = this.zoneArrow;
    if (!g) return;
    g.clear();
    if (!z) {
      this.zoneArrowLabel.setText("");
      return;
    }

    const view = cam.worldView;
    const margin = 60;
    const onScreen =
      z.x > view.x + margin &&
      z.x < view.right - margin &&
      z.y > view.y + margin &&
      z.y < view.bottom - margin;
    if (onScreen) {
      this.zoneArrowLabel.setText("");
      return;
    }

    // Pinned to the screen, but the camera's zoom still scales it about the
    // middle: laid out in screen units by undoing that zoom, as the countdown
    // is, or it ran off the top and bottom of the screen.
    const cx = cam.width / 2;
    const cy = cam.height / 2;
    const zoom = cam.zoom || 1;
    const unit = this.rs / zoom;
    const ang = Math.atan2(z.y - (view.y + view.height / 2), z.x - (view.x + view.width / 2));
    const r = (Math.min(cam.width, cam.height) * 0.36) / zoom;
    const ax = cx + Math.cos(ang) * r;
    const ay = cy + Math.sin(ang) * r;

    // Pulsed, so it reads as urgent rather than decorative.
    const pulse = 0.65 + 0.35 * Math.abs(Math.sin(time / 260));
    g.fillStyle(0xe5484d, pulse);
    g.lineStyle(2 * unit, 0x2a0e0e, 0.9);
    const s = 17 * unit;
    g.beginPath();
    g.moveTo(ax + Math.cos(ang) * s, ay + Math.sin(ang) * s);
    g.lineTo(ax + Math.cos(ang + 2.5) * s, ay + Math.sin(ang + 2.5) * s);
    g.lineTo(ax + Math.cos(ang - 2.5) * s, ay + Math.sin(ang - 2.5) * s);
    g.closePath();
    g.fillPath();
    g.strokePath();

    const self = this.fighters[0];
    const dist = self
      ? Math.round(Phaser.Math.Distance.Between(self.sprite.x, self.sprite.y, z.x, z.y) / 10)
      : 0;
    this.zoneArrowLabel
      .setPosition(ax - Math.cos(ang) * 26 * unit, ay - Math.sin(ang) * 26 * unit)
      .setScale(unit)
      .setText(z.label + ", " + dist + "m");
  }

  private buildFigure(idx: number, x: number, y: number): FigureParts {
    // Every part is a frame on this rat's one sheet (registerFigureTexturesFor).
    const sheet = `f${idx}_rat`;
    // The rat's parts are rasterised at FIGURE_SS and displayed at 1/FIGURE_SS,
    // so every offset and origin below stays in the original logical units while
    // the artwork itself carries far more detail than the old flat shapes did.
    const s = RIG_S;
    // The owner's own render if it loaded, and the procedural block if it did
    // not — a rat with no jetpack on its back is a rat that looks like it
    // cannot fly, and it can.
    const jetKey = this.textures.exists("it_jetpack") ? "it_jetpack" : "jetpack";
    // Strapped to the upper back of whatever torso the rig carries: the torso
    // art's back edge, a little over halfway up from the hip joint.
    const torsoRig = figureRig().find(r => r.part === "torso")!;
    const torsoTex = this.textures.getFrame(sheet, "torso");
    const torsoW = (torsoTex?.width || 0) * s, torsoH = (torsoTex?.height || 0) * s;
    const backX = torsoRig.x - torsoRig.ox * torsoW;
    const jet = this.add.image(backX + 2, torsoRig.y - torsoRig.oy * torsoH + torsoH * 0.42, jetKey).setOrigin(0.5, 0.5);
    if (jetKey === "it_jetpack") {
      const js = this.textures.get(jetKey).getSourceImage();
      // Sized by height, in the same rig units everything else is measured in:
      // 26 tall is the block it replaces, which is the size the rig was posed
      // against. Width follows the art so it is not squashed.
      jet.setDisplaySize(26 * ((js.width || 1) / (js.height || 1)), 26);
    }

    // Placed from the shared rig table rather than from numbers written out
    // here, so the arena fighter and the character creator's portrait are
    // assembled by the same data and cannot drift apart.
    const made = {} as Record<RigPartName, Phaser.GameObjects.Image>;
    const ordered: Phaser.GameObjects.Image[] = [];
    // Each arm is an upper arm at the shoulder and a forearm at the elbow.
    const pivot = armPivots();
    const shoulder = figureRig().find(r => r.part === "arm")!;
    const limb = (frame: string, o: { x: number; y: number }) =>
      this.add.image(shoulder.x, shoulder.y, sheet, frame).setOrigin(o.x, o.y).setScale(s);
    const farArm = limb("farU", pivot.upper);
    const farFore = limb("farF", pivot.fore);
    for (const r of figureRig()) {
      // The far arm goes behind the body, so only the paw on the gun shows.
      if (r.part === "torso") ordered.push(farArm, farFore);
      if (r.part === "arm") continue;
      const frame = r.part === "torso" || r.part === "head" || r.part === "tail" ? r.part : "leg";
      const img = this.add.image(r.x, r.y, sheet, frame).setOrigin(r.ox, r.oy).setScale(s);
      if (r.part === "backLeg") img.setTint(0xcccccc);
      made[r.part] = img;
      ordered.push(img);
    }

    // The weapon between the paws: over the far arm, under the near one. Origin
    // at the grip: that is the point the near fist closes on, so a pistol and a
    // launcher are held by the same fist and differ only in how the arms reach.
    const art = ITEM_ART[0];
    const gun = this.add
      .image(0, 0, art.key)
      .setOrigin(art.grip, art.hang ?? 0.5)
      .setScale(art.len / (this.textures.get(art.key).getSourceImage().width || art.len));
    ordered.push(gun);
    const arm = limb("armU", pivot.upper);
    const fore = limb("armF", pivot.fore);
    ordered.push(arm, fore);

    const all = [jet, ...ordered];
    const container = this.add.container(x, y, all).setDepth(5);

    return {
      container,
      torso: made.torso,
      head: made.head,
      backLeg: made.backLeg,
      frontLeg: made.frontLeg,
      tail: made.tail,
      jet,
      arm,
      fore,
      farArm,
      farFore,
      gun,
      all,
    };
  }

  private spawnFighter(spec: FighterSpec, idx: number, at?: { x: number; y: number }): Fighter {
    const s = at ?? this.takeSpawn();
    const sprite = this.physics.add.sprite(s.x, s.y, "body") as Phaser.Types.Physics.Arcade.SpriteWithDynamicBody;
    sprite.setVisible(false);
    sprite.setBounce(0).setCollideWorldBounds(true);
    sprite.body.setSize(BODY_W, BODY_H_STAND).setOffset(BODY_OFF_X, BODY_OFF_Y_STAND);
    // Nothing may move far enough in one step to be on the other side of a wall.
    //
    // This is the whole of "characters are still passing through walls".
    // Arcade is a discrete solver: it looks for overlap at the END of a step
    // and has no idea what a body crossed on the way there. Without a cap a
    // long fall builds past 2000px/s — 33px in a 60Hz step — and the thinnest
    // solid in either arena is 18px thick. It did not clip through the floor; it
    // stepped over it, cleanly, without ever touching it. (Gravity was halved
    // to 500px/s^2 on 2026-09-21, which reaches such speeds far more slowly, but
    // the cap is what actually guarantees it never happens.)
    //
    // 1000px/s is 16.7px per step, which is under that 18px floor with room to
    // spare, so there is no longer a speed at which a rat can be on both sides
    // of a girder in consecutive frames. The horizontal cap is set above the
    // air dive (640) so it costs the dive nothing.
    sprite.body.setMaxVelocity(760, 1000);
    sprite.setData("idx", idx);

    const fig = this.buildFigure(idx, s.x, s.y);

    // People wear their names; bots stay anonymous silhouettes. In a room the
    // other people are the point, so theirs show too, in a colour that is
    // neither "you" nor "bot".
    const label = this.add
      .text(s.x, s.y - 40, spec.isPlayer || spec.human ? spec.name : "", {
        fontFamily: "Oswald, sans-serif",
        fontSize: "12px",
        color: spec.isPlayer ? "#63c26a" : spec.human ? "#e8dcc0" : "#cf4b4b",
      })
      .setOrigin(0.5)
      .setDepth(7);

    // The player watches their own health on the HUD; everyone else wears it.
    let hpBg: Phaser.GameObjects.Image | undefined;
    let hpFill: Phaser.GameObjects.Image | undefined;
    if (!spec.isPlayer) {
      hpBg = this.add
        .image(s.x, s.y - HP_BAR_DY, "px")
        .setDisplaySize(HP_BAR_W + 2, HP_BAR_H + 2)
        .setTint(0x14110e)
        .setDepth(7);
      hpFill = this.add
        .image(s.x - HP_BAR_W / 2, s.y - HP_BAR_DY, "px")
        .setOrigin(0, 0.5)
        .setDisplaySize(HP_BAR_W, HP_BAR_H)
        .setTint(0x63c26a)
        .setDepth(7);
    }

    const bonus = gearBonuses(spec.gear);

    // A spawn weapon that is not in the arsenal would be a rat holding something
    // it does not own and cannot switch back to.
    const arsenal = spec.arsenal?.length ? [...spec.arsenal] : [0];
    const start = spec.weaponIndex ?? arsenal[0];

    const slot = spec.slot ?? -1;
    const puppet = !!this.net && slot >= 0 && !this.net.owns(slot);
    if (puppet) {
      sprite.body.moves = false;
      sprite.body.setAllowGravity(false);
    }

    return {
      idx,
      name: spec.name,
      isPlayer: spec.isPlayer,
      slot,
      puppet,
      human: !!spec.isPlayer || !!spec.human,
      wire: null,
      passive: !!spec.passive,
      traits: spec.traits,
      arsenal,
      armour: bonus.armour,
      speedMul: bonus.speedMul,
      fuelMax: bonus.fuelMax,
      invulnUntil: 0,
      crouching: false,
      crouchBlend: 0,
      lastDirX: 0,
      nextDiveAt: 0,
      diveUntil: 0,
      diveDir: 0,
      fig,
      label,
      hpBg,
      hpFill,
      sprite,
      facing: 1,
      hp: PLAYER_HP,
      kick: 0,
      flinch: 0,
      score: 0,
      kills: 0,
      deaths: 0,
      scoreTime: Number.POSITIVE_INFINITY, // never scored — sorts last, not first
      weaponIndex: arsenal.includes(start) ? start : arsenal[0],
      mags: WEAPONS.map((w) => w.magazine),
      reserves: WEAPONS.map((w) => w.reserve),
      reloading: false,
      reloadEndsAt: 0,
      nextFireAt: 0,
      nextMeleeAt: 0,
      swingAt: -1e9,
      gunClip: 1,
      armRot: 0,
      swingMs: 0,
      grenades: GRENADES_START,
      nextNadeAt: 0,
      fuel: JETPACK_MAX,
      launched: false,
      aimX: 1,
      aimY: 0,
      dead: false,
      respawnAt: 0,
      zoneAcc: 0,
      zoneProgress: 0,
      grounded: false,
      onRamp: false,
      thrusting: false,
      state: "air",
      fallVy: 0,
      ai: spec.isPlayer
        ? undefined
        : {
            nextDecision: 0,
            moveDir: Math.random() < 0.5 ? -1 : 1,
            wantFly: false,
            // Not 0. Zero is the player, and a roster of bots that all start
            // life declaring the player their target makes the attention budget
            // full before the match has drawn a frame.
            targetIdx: -1,
            crouchUntil: 0,
            aimErr: BOT_AIM_ERR_MIN + Math.random() * (BOT_AIM_ERR_MAX - BOT_AIM_ERR_MIN),
            aimBias: 0,
            acquiredAt: 0,
            burstUntil: 0,
            nextBurstAt: 0,
            ...botHabits(),
          },
    };
  }

  private randomSpawn() {
    const pts = this.arena.spawnPoints;
    const p = pts[Math.floor(Math.random() * pts.length)];
    return { x: p.x + (Math.random() - 0.5) * 40, y: p.y - Math.random() * 30 };
  }

  /**
   * Deal every fighter a starting point of its own, as far from the others as
   * the map allows.
   *
   * Picking uniformly at random gave fifty rats a scrum to open in: with fewer
   * than a hundred points and fifty draws, collisions are not bad luck, they
   * are the expected case, and two rats sharing a ledge at the whistle is a
   * fight nobody chose. The owner asked for the opposite — start far enough
   * apart that you might not see anybody, and have room to breathe before the
   * first shot.
   *
   * So the points are dealt without replacement, farthest-first: seed with one
   * at random, then repeatedly take whichever remaining point is furthest from
   * everything already dealt. That spreads the lobby across the whole world
   * instead of leaving the spread to chance, and it degrades gracefully — if a
   * pool ever fields more rats than there are points, the deck runs out and the
   * stragglers fall back to a random draw.
   */
  private dealSpawns(total: number) {
    const pts = this.arena.spawnPoints;
    const remaining = pts.map((p) => ({ ...p }));
    const dealt: typeof remaining = [];
    // Seed at random so two matches on the same map do not open identically.
    const seed = Math.floor(Math.random() * remaining.length);
    dealt.push(remaining.splice(seed, 1)[0]);

    while (dealt.length < total && remaining.length) {
      let bestIdx = 0;
      let bestDist = -1;
      for (let i = 0; i < remaining.length; i++) {
        // How lonely is this point? Its distance to the nearest rat already
        // placed — take the loneliest one going.
        let nearest = Infinity;
        for (const d of dealt) {
          const dist = Math.hypot(remaining[i].x - d.x, remaining[i].y - d.y);
          if (dist < nearest) nearest = dist;
        }
        if (nearest > bestDist) {
          bestDist = nearest;
          bestIdx = i;
        }
      }
      dealt.push(remaining.splice(bestIdx, 1)[0]);
    }
    this.spawnDeck = dealt;
  }

  /** Take the next dealt point, or fall back to a random one once dealt out. */
  private takeSpawn() {
    const p = this.spawnDeck.shift();
    if (!p) return this.randomSpawn();
    return { x: p.x + (Math.random() - 0.5) * 40, y: p.y - Math.random() * 30 };
  }

  /**
   * A point to come back to life at that is not next to someone holding a gun.
   *
   * Respawning is not the opening whistle, so this does not need the whole map
   * to itself — it needs only to avoid dropping you in front of whoever just
   * killed you. Best of a handful of random draws, scored on distance to the
   * nearest living rat, is enough for that and costs nothing.
   */
  private safeSpawn() {
    // Off every living player's screen, first of all, and a margin more so the
    // rat is not on the edge of it either. A map with nowhere out of sight falls
    // back to the old rule alone.
    const people = this.fighters.filter((o) => o.human && !o.dead);
    const inSight = (c: { x: number; y: number }) =>
      people.some((o) => Math.abs(c.x - o.sprite.x) < RESPAWN_CLEAR_HALF_W + 120 && Math.abs(c.y - o.sprite.y) < SIGHT_HALF_H + 120);
    const pts = this.arena.spawnPoints.filter((p) => !inSight(p));
    const draw = () => {
      if (!pts.length) return this.randomSpawn();
      const p = pts[Math.floor(Math.random() * pts.length)];
      return { x: p.x + (Math.random() - 0.5) * 40, y: p.y - Math.random() * 30 };
    };
    let best = draw();
    let bestDist = -1;
    for (let i = 0; i < 8; i++) {
      const c = i === 0 ? best : draw();
      let nearest = Infinity;
      for (const f of this.fighters) {
        if (!targetable(f)) continue;
        const d = Math.hypot(c.x - f.sprite.x, c.y - f.sprite.y);
        if (d < nearest) nearest = d;
      }
      if (nearest > bestDist) {
        bestDist = nearest;
        best = c;
      }
    }
    return best;
  }

  // ---------- pickups ----------

  private buildPickups() {
    this.pickups = this.physics.add.staticGroup();
    for (const d of this.arena.pickups) this.addPickup(d.x, d.y, d.kind, null);
    for (const w of this.arena.weaponSpawns) this.addPickup(w.x, w.y, "weapon", w.candidates);
  }

  private addPickup(x: number, y: number, kind: string, candidates: number[] | null) {
    const key =
      kind === "health" ? "pu_health" : kind === "fuel" ? "pu_fuel" : kind === "grenade" ? "it_gasnade" : "pu_weapon";
    const tint = kind === "health" ? 0xd8221c : kind === "grenade" ? 0x6f9f5a : 0xf0cd6e;
    const glow = this.add
      .image(x, y, "glow")
      .setDisplaySize(52, 52)
      .setTint(tint)
      .setAlpha(0.28)
      .setBlendMode(ADD)
      .setDepth(3);
    const img = this.pickups.create(x, y, key) as Phaser.Physics.Arcade.Image;
    img.setDisplaySize(kind === "weapon" ? 34 : 26, kind === "weapon" ? 30 : 26).refreshBody();
    this.pickupList.push(img);
    img.setDepth(4);
    img.setData("kind", kind);
    img.setData("candidates", candidates);
    img.setData("glow", glow);
    this.tweens.add({ targets: glow, alpha: { from: 0.16, to: 0.42 }, duration: 900, yoyo: true, repeat: -1 });
    this.tweens.add({ targets: img, y: y - 6, duration: 1100, yoyo: true, repeat: -1, ease: "Sine.inOut" });
  }

  private onPickup(sprite: Phaser.Physics.Arcade.Sprite, pickup: Phaser.Physics.Arcade.Image) {
    if (!pickup.active || !pickup.visible) return;
    const idx = sprite.getData("idx") as number;
    const f = this.fighters[idx];
    if (!f || f.dead) return;
    const kind = pickup.getData("kind") as string;
    let took = false;
    if (kind === "health") {
      // One health pickup fills the bar. In a room the server heals to full
      // and broadcasts it (it owns hp); this is the taker's immediate feedback
      // and the whole heal in a local, server-less match.
      if (f.hp < PLAYER_HP) {
        f.hp = PLAYER_HP;
        took = true;
      }
    } else if (kind === "fuel") {
      if (f.fuel < f.fuelMax) {
        f.fuel = f.fuelMax;
        took = true;
      }
    } else if (kind === "grenade") {
      if (f.grenades < 5) {
        f.grenades += 1;
        took = true;
      }
    } else {
      // An ammo crate, and it fills the gun that is actually in the paws.
      //
      // It never put a weapon in anyone's hands — every rat spawns carrying its
      // whole arsenal — so a crate has only ever been ammunition. But it picked
      // ONE weapon at random out of its candidate list and then gave up
      // entirely if that one happened to be full:
      //
      //     const wi = mine[Math.floor(Math.random() * mine.length)];
      //     if (mags[wi] >= magazine && reserves[wi] >= reserve) return;
      //
      // So walking over a crate with an empty rifle did nothing at all whenever
      // it rolled the pistol — which, with three or four candidates, is most of
      // the time. That is the owner's "I can't seem to pick up the bullets",
      // and it is a coin toss rather than a rule, which is the worst kind of
      // bug to be on the wrong side of while you are being shot at.
      //
      // The weapon in hand comes first and is always eligible, whatever the
      // crate was seeded with: a box of ammunition you cannot use because you
      // are holding the wrong gun is a box that should not have glowed. The
      // crate's own candidates follow, so a spawn still has a character. Only
      // when nothing needed anything is the crate left standing.
      const held = f.weaponIndex;
      const cand = (pickup.getData("candidates") as number[] | null) ?? [];
      // The arsenal filter applies to the crate's candidates, never to the gun
      // in the paws. Holding a weapon IS carrying it, and gating the held slot
      // on the arsenal list put the original bug straight back: a rat holding
      // something the list did not happen to mention walked over a full crate
      // with an empty gun and got nothing. Measured — it returned {mag 0, res 0}.
      const order = [held, ...cand.filter((i) => f.arsenal.includes(i))].filter(
        (i, k, all) => all.indexOf(i) === k && !isMelee(i),
      );
      for (const wi of order) {
        const def = WEAPONS[wi];
        if (f.mags[wi] >= def.magazine && f.reserves[wi] >= def.reserve) continue;
        f.mags[wi] = def.magazine;
        f.reserves[wi] = def.reserve;
        if (wi === held) f.reloading = false;
        took = true;
      }
      if (took && f.isPlayer) this.tip("Ammo replenished");
    }
    if (!took) return;
    if (this.net) this.net.sendEvent({ k: "pickup", s: f.slot, id: this.pickupList.indexOf(pickup) });
    this.takePickup(pickup, f);
  }

  /** The pickup is gone for a while, whoever took it. */
  private takePickup(pickup: Phaser.Physics.Arcade.Image, f: Fighter) {
    const glow = pickup.getData("glow") as Phaser.GameObjects.Image | undefined;
    pickup.disableBody(true, true);
    glow?.setVisible(false);
    if (f.isPlayer) sfx.play("coin");
    this.time.delayedCall(8000, () => {
      if (!pickup.scene) return;
      pickup.enableBody(false, pickup.x, pickup.y, true, true);
      glow?.setVisible(true);
    });
  }

  // ---------- the ready count ----------

  /**
   * The two lines of type the count is drawn with.
   *
   * A zero scroll factor pins them to the camera but does not undo its *zoom* —
   * a scroll-locked object still scales and spreads about the camera's centre,
   * so at the 1.8x a player might be zoomed to, "GET READY" climbed out from
   * under the weapon chip and sat across the zone readout. Position and scale
   * are therefore divided back down by the live zoom every frame, which makes
   * the count the same size in the same place whatever the player has chosen.
   */
  private buildCountdown() {
    const cam = this.cameras.main;
    const cx = cam.width / 2;
    const cy = cam.height / 2;
    this.countSub = this.add
      .text(cx, cy - 152, "GET READY", {
        fontFamily: "Oswald, sans-serif",
        fontSize: "26px",
        color: "#e8e2d6",
      })
      .setOrigin(0.5)
      .setScrollFactor(0)
      .setDepth(60)
      .setStroke("#100e0b", 6)
      .setVisible(false);
    this.countText = this.add
      .text(cx, cy - 82, "", {
        fontFamily: "Oswald, sans-serif",
        fontSize: "96px",
        color: "#f0cd6e",
      })
      .setOrigin(0.5)
      .setScrollFactor(0)
      .setDepth(60)
      .setStroke("#100e0b", 10)
      .setShadow(0, 6, "#00000099", 10)
      .setVisible(false);
    if (this.countPending) this.countSub.setVisible(true);
  }

  /**
   * A frozen frame that is still alive.
   *
   * Nobody may move, aim, shoot, throw or switch — but the world is not paused
   * outright, because a rat spawned a few pixels above a ledge should land on it
   * during the count rather than hang in the air for five seconds looking like a
   * crashed game. So gravity and the ramps still resolve, and the figures still
   * animate; only the controllers and the weapons are held.
   */
  private readyStep(time: number) {
    // Every edge-triggered control is swallowed rather than queued. A grenade
    // tapped on "3" must not fly the instant the count clears.
    arenaInput.wantMelee = false;
    arenaInput.wantGrenade = false;
    arenaInput.nadeRelease = null;
    arenaInput.wantReload = false;
    arenaInput.firing = false;
    arenaInput.nadeAiming = false;

    this.resolveRamps();
    for (const f of this.fighters) {
      f.sprite.setVelocityX(0);
      this.updateState(f);
      this.updateLabel(f);
      this.updateFigure(f, time);
    }

    const cam = this.cameras.main;
    cam.setZoom(Phaser.Math.Linear(cam.zoom, Phaser.Math.Clamp(arenaInput.zoom, 0.9, 2.6) * this.rs * this.viewFit(), 0.1));
    sfx.setListener(cam.worldView.centerX, cam.worldView.centerY, cam.worldView.width / 2);
    this.updateMap();
    this.updateHud(time);

    const left = Math.max(1, Math.ceil((this.startsAt - time) / 1000));
    if (left !== this.lastCount) {
      this.lastCount = left;
      this.countPopAt = time;
      this.countText.setText(String(left)).setVisible(true).setAlpha(1);
      sfx.play("readybeep");
    }

    // Laid out against the camera in screen units, undoing the zoom. The pop is
    // computed rather than tweened because a tween owns the scale outright and
    // would fight the zoom correction for it every frame.
    // In stage units: the canvas may be drawn smaller than the stage.
    const z = (cam.zoom || 1) / this.rs;
    const k = Math.min(1, (time - this.countPopAt) / 300);
    const pop = 1 + 0.7 * (1 - k) * (1 - k);
    this.countSub.setPosition(cam.width / 2, cam.height / 2 - 152 / z).setScale(1 / z);
    this.countText.setPosition(cam.width / 2, cam.height / 2 - 82 / z).setScale(pop / z);
  }

  /** The count has run out: start the clock here, and let go of everyone. */
  private beginFight(time: number) {
    this.startsAt = 0;
    this.startedAt = time;
    // Everyone appears together: nobody is shot in the first moment of it.
    for (const f of this.fighters) f.invulnUntil = Math.max(f.invulnUntil, time + SPAWN_PROTECT_MS);
    this.countSub.setVisible(false);
    // The zoom correction is frozen at this instant rather than tracked: the
    // flash lasts 620ms and nothing else owns the scale once it is tweening.
    const z = (this.cameras.main.zoom || 1) / this.rs;
    this.countText.setText("FIGHT!").setVisible(true).setAlpha(1).setScale(1 / z).setColor("#ff6b5e");
    this.tweens.add({
      targets: this.countText,
      scale: 1.9 / z,
      alpha: 0,
      duration: 620,
      ease: "Cubic.easeOut",
      onComplete: () => this.countText.setVisible(false),
    });
    sfx.play("gobeep");
  }

  /**
   * The whistle, in a room. The fight stops here and now, on the room's word
   * ("ended") or on this game's own clock reaching the room's deadline,
   * whichever comes first, and the board follows once the room has paid the
   * pool out. Every game used to fight on through those seconds, which read
   * as the match running past zero (owner, 2026-09-28).
   */
  private freeze() {
    if (this.frozen || this.ended) return;
    this.frozen = true;
    this.physics.world.pause();
    const cam = this.cameras.main;
    const z = (cam.zoom || 1) / this.rs;
    this.tweens.killTweensOf(this.countText);
    this.countSub.setVisible(false);
    this.countText
      .setText("TIME'S UP")
      .setVisible(true)
      .setAlpha(1)
      .setColor("#f0cd6e")
      .setScale(0.7 / z)
      .setPosition(cam.width / 2, cam.height / 2 - 82 / z);
    sfx.play("gobeep");
    // The board normally follows within seconds. If it never comes, the
    // player is not left on a frozen field; in a room that is not a result
    // either (the payout may still be on its way): back to the menu, where
    // the match waits.
    this.time.delayedCall(45_000, () => {
      if (this.ended) return;
      if (this.net) this.lose("The results are still on their way.");
      else this.endMatch();
    });
  }

  // ---------- loop ----------

  update(time: number, deltaMs: number) {
    if (this.ended || this.frozen) return;
    const player = this.fighters[0];
    if (player?.isPlayer && arenaInput.wantSwitch) {
      arenaInput.wantSwitch = false;
      this.switchWeapon(player);
    }

    // The first frame that has actually rendered is where the count begins.
    if (this.countPending) {
      this.countPending = false;
      this.startsAt = time + COUNTDOWN_SECONDS * 1000;
      this.startedAt = this.startsAt;
    }

    // Held for the count. The clock below has not started yet, so nothing here
    // costs anyone match time.
    if (this.startsAt) {
      if (time < this.startsAt) {
        this.readyStep(time);
        return;
      }
      this.beginFight(time);
    }

    const dt = deltaMs / 1000;

    // Arcade has already moved every body by the time this runs. Put whoever is
    // on a slope back on its surface before anyone reads their position.
    this.resolveRamps();

    // Switches are handled immediately above. Attacks and reloads pressed
    // during respawn are discarded so they cannot fire upon standing up.
    if (player?.dead) {
      arenaInput.wantMelee = false;
      arenaInput.wantGrenade = false;
      arenaInput.nadeRelease = null;
      arenaInput.wantReload = false;
    }

    for (const f of this.fighters) {
      if (f.dead) {
        if (time >= f.respawnAt && !f.puppet) this.respawn(f);
        continue;
      }
      if (f.puppet) this.applyPuppet(f, dt);
      else if (f.isPlayer) this.controlPlayer(f, dt, time);
      else this.controlBot(f, dt, time);

      // Remembered after the controller has read it, so next frame can tell a
      // fresh flick from a stick that was already held out.
      if (f.isPlayer) f.lastDirX = arenaInput.dirX;

      // Nothing is ever below the floor. The world bound makes this almost
      // unreachable; almost is not the same as never, and a rat under the map
      // is invisible, unkillable and shooting.
      const fb = f.sprite.body;
      // Not a puppet's: its owner's game already kept it above the floor, and
      // the sprite it is drawn from is the wire's, not this body's.
      if (!f.puppet && fb.bottom > this.floorY) {
        // The body, for the same reason resolveRamps moves the body: the
        // sprite is a frame behind until Arcade's post-update, so writing this
        // correction through it would undo the frame's walking as well.
        const over = fb.bottom - this.floorY;
        fb.y -= over;
        fb.updateCenter();
        // Body only, for the same reason as resolveRamps: post-update carries
        // the body's correction to the sprite, and doing it twice lifts twice.
        if (fb.velocity.y > 0) f.sprite.setVelocityY(0);
      }

      this.updateWeapon(f, time);
      this.updateState(f);
      this.updateLabel(f);
      this.updateFigure(f, time);
    }

    // Before anything else reads their positions: a round that crossed a wall
    // this frame never reaches the rat on the other side of it.
    this.sweepProjectiles();
    this.drawShotTrails();
    this.updateNades(time);
    this.updateGas(time);

    const cam = this.cameras.main;
    // Zoom belongs to the player alone: it moves only when they press + / -, or
    // from the default-zoom setting a match starts at. Weapons used to pull the
    // camera back while aiming, so the view lurched every time the aim stick was
    // touched and fought the player for control of their own framing. A weapon's
    // reach lives in its range and spread, not in the camera.
    cam.setZoom(Phaser.Math.Linear(cam.zoom, Phaser.Math.Clamp(arenaInput.zoom, 0.9, 2.6) * this.rs * this.viewFit(), 0.1));
    sfx.setListener(cam.worldView.centerX, cam.worldView.centerY, cam.worldView.width / 2);

    this.updateZones(dt, time);
    this.updateHud(time);
    this.updateMap();
    this.checkEnd(time);
    if (this.net && time >= this.nextNetSendAt) {
      // On the beat, not a beat after the frame that found it due: a phone
      // at 30 frames a second sent 15 a second, not 20 (review, 2026-10-19).
      this.nextNetSendAt += 1000 / STATE_HZ;
      if (this.nextNetSendAt <= time) this.nextNetSendAt = time + 1000 / STATE_HZ;
      this.sendStates();
    }
    this.samplePerf(time);
    this.sampleStall();
  }

  /**
   * The frame rate this phone held, from ten to thirty seconds into the
   * match: reported once to the room for the counts, and remembered when it
   * was low, so the next match draws fewer pixels (renderScale.ts).
   */
  /**
   * A frame that came more than a second after the last one, with the screen
   * showing all the while: the game stood still. Told to the room (five a
   * match at most), so a freeze on a player's phone shows up in the counts
   * with how many rats were in the room and how long was left (owner,
   * 2026-10-08: a few seconds' freeze late in a Free Play match).
   */
  private stalls = { last: 0, sent: 0 };
  private sampleStall() {
    const s = this.stalls;
    const now = performance.now();
    const gap = s.last ? now - s.last : 0;
    // Away from the game (another app, the screen off) is not standing still.
    if (gap > 1000 && s.sent < 5 && lastHiddenAt < s.last && !document.hidden) {
      s.sent++;
      const rats = this.fighters.filter((f) => f && !f.dead).length;
      if (this.net) this.net.sendStall(Math.round(gap), rats, hudStore.timeLeft);
      // Played on the device (Free Play): no room to tell, so a beacon, with
      // what tells a phone that stopped the game from a game that stopped:
      // focus lost meanwhile, how far into the fight, and its memory.
      else {
        const mem = (performance as Performance & { memory?: { usedJSHeapSize: number } }).memory;
        reportLocalStall(Math.round(gap), rats, hudStore.timeLeft, {
          at: Math.max(0, Math.round((this.time.now - this.startedAt) / 1000)),
          away: lastBlurAt >= s.last || !document.hasFocus(),
          heap: mem ? Math.round(mem.usedJSHeapSize / 1e6) : null,
        });
      }
      console.warn("[perf] the game stood still", Math.round(gap), "ms");
    }
    s.last = now;
  }

  private perf = { from: 0, frames: 0, done: false };
  private samplePerf(time: number) {
    const p = this.perf;
    if (p.done) return;
    if (!p.from) {
      p.from = time + 10_000;
      return;
    }
    if (time < p.from) return;
    p.frames++;
    const span = time - p.from;
    if (span < 20_000) return;
    p.done = true;
    const fps = Math.round((p.frames / span) * 1000);
    if (fps < 26) markWeakDevice();
    this.net?.sendPerf(fps, this.rs);
  }

  // ---------- the room ----------

  /**
   * The room's timestamps in this scene's clock. Phaser's `time.now` is not
   * Date.now(); the room's is the server's. The room client keeps the offset
   * between the server and Date.now(), and this maps the rest.
   */
  private sceneTime(serverMs: number): number {
    return this.time.now + (this.net!.toLocal(serverMs) - Date.now());
  }

  /** Take the room's phase and clock: the count, or a match already running. */
  private syncClock() {
    const net = this.net!;
    if (net.startsAt && net.endsAt) this.matchSeconds = Math.max(1, (net.endsAt - net.startsAt) / 1000);
    if (net.phase === "live" && net.startsAt) {
      // Dropped into a running room: the server protects the arrival for 3 s
      // (JOIN_PROTECT_MS in server/src/room.ts); show it the same here.
      const me = this.fighters[0];
      if (me) me.invulnUntil = Math.max(me.invulnUntil, this.time.now + 3000);
      this.countPending = false;
      this.startsAt = 0;
      this.startedAt = this.sceneTime(net.startsAt);
      this.countText?.setVisible(false);
      this.countSub?.setVisible(false);
      if (net.zone) this.setZoneFromRoom(net.zone.idx, net.zone.endsAt);
    } else if (net.phase === "countdown" && net.startsAt) {
      this.countPending = false;
      this.startsAt = Math.max(this.time.now + 1, this.sceneTime(net.startsAt));
      this.startedAt = this.startsAt;
    } else {
      // Waiting for the room to start the count: hold, and say so.
      this.countPending = false;
      this.startsAt = this.time.now + 1e9;
      this.startedAt = this.startsAt;
    }
    this.applyScores();
  }

  private setZoneFromRoom(idx: number, endsAt: number) {
    if (!this.zones.length) return;
    const i = Math.max(0, Math.min(this.zones.length - 1, idx));
    if (i !== this.activeZone) sfx.play("drop");
    this.setActiveZone(i, this.time.now);
    this.zoneEndsAt = this.sceneTime(endsAt);
  }

  private applyScores() {
    const net = this.net!;
    for (const f of this.fighters) {
      const sc = net.scores[f.slot];
      if (!sc) continue;
      if (sc.score !== f.score) f.scoreTime = this.time.now;
      f.score = sc.score;
      f.kills = sc.kills;
      f.deaths = sc.deaths;
      f.firstKill = sc.firstKill;
      f.firstDeath = sc.firstDeath;
      f.firstPoint = sc.firstPoint;
      // Health is the server's too, but it arrives per hit (see onNet "hp");
      // the tick's copy only catches up a rat that missed one.
      // ...unless a hit was just shown here and the tick predates it.
      // Other players' rats too: one whose hit was missed while this game
      // was reconnecting kept a wrong bar until its next hit (review,
      // 2026-10-12).
      if (!f.dead && !(sc.hp > f.hp && this.time.now - (f.predictedAt ?? -1e9) < 600)) {
        const fell = sc.hp < f.hp - 0.01;
        f.hp = sc.hp;
        if (fell && f.isPlayer) this.hitFeedback(f);
      }
    }
  }

  private fighterBySlot(slot: number): Fighter | undefined {
    const idx = this.slotToIdx.get(slot);
    return idx === undefined ? undefined : this.fighters[idx];
  }

  /** What this browser owes the wire: every rat it owns, STATE_HZ times a second. */
  private sendStates() {
    const out: WireState[] = [];
    for (const f of this.fighters) {
      if (f.puppet) continue;
      const b = f.sprite.body;
      // Where the body is now (livePos): the sprite is a frame behind it.
      const at = this.livePos(f);
      out.push({
        s: f.slot,
        x: Math.round(at.x),
        y: Math.round(at.y),
        vx: Math.round(b.velocity.x),
        vy: Math.round(b.velocity.y),
        f: f.facing,
        ax: +f.aimX.toFixed(3),
        ay: +f.aimY.toFixed(3),
        w: f.weaponIndex,
        c: f.crouching ? 1 : 0,
        t: f.thrusting ? 1 : 0,
        d: f.dead ? 1 : 0,
        r: f.reloading ? 1 : 0,
        g: f.grounded ? 1 : 0,
        ts: Math.round(performance.now()),
      });
      // The whole armed window (15 s at 15 a second), then dropped.
      if (f.isPlayer && this.anchorUntil) {
        if (performance.now() > this.anchorUntil) {
          this.anchorUntil = 0;
          this.sentAt = [];
        } else {
          this.sentAt.push({ x: f.sprite.x, y: f.sprite.y, t: performance.now() });
          if (this.sentAt.length > 240) this.sentAt.shift();
        }
      }
    }
    this.net!.sendState(out);
  }

  /**
   * A puppet follows the wire, drawn a little in the past between places it
   * really was (puppetTrail.ts): reports that come late or bunched on a phone
   * connection used to show as the rat stopping, sliding back and jumping
   * (owner, 2026-10-14: "it's skipping and lagging").
   */
  private applyPuppet(f: Fighter, dt: number) {
    const w = f.wire;
    if (!w) return;
    const b = f.sprite.body;
    const p = f.trail?.draw(performance.now(), dt);
    if (p) {
      f.sprite.setPosition(p.x, p.y);
      b.velocity.set(p.vx, p.vy);
      b.updateFromGameObject();
      f.onRamp = p.grounded;
      return;
    }
    // Carry a report forward only briefly, and not at all once it is old: a
    // guess run on for a quarter of a second took rats through walls.
    const since = (Date.now() - w.at) / 1000;
    const age = since > 0.3 ? 0 : Math.min(0.12, since);
    const tx = w.x + w.vx * age;
    const ty = w.y + w.vy * age;
    const k = Math.min(1, 14 * dt);
    const nx = f.sprite.x + (tx - f.sprite.x) * k;
    const ny = f.sprite.y + (ty - f.sprite.y) * k;
    // Far enough off that easing would be a visible slide: just be there.
    const far = Math.hypot(tx - f.sprite.x, ty - f.sprite.y) > 260;
    f.sprite.setPosition(far ? tx : nx, far ? ty : ny);
    b.velocity.set(w.vx, w.vy);
    b.updateFromGameObject();
    f.onRamp = w.grounded;
  }

  private onWireState(st: WireState) {
    const f = this.fighterBySlot(st.s);
    if (!f || !f.puppet) return;
    const first = !f.wire;
    f.wire = { x: st.x, y: st.y, vx: st.vx, vy: st.vy, at: Date.now(), grounded: !!st.g };
    const point = { x: st.x, y: st.y, vx: st.vx, vy: st.vy, grounded: !!st.g };
    const trail = (f.trail ??= new PuppetTrail());
    if (first || trail.empty) trail.reset(point, performance.now());
    else trail.push(point, performance.now(), st.ts);
    // Its first report: straight there, and seen from now on (updateLabel).
    if (first && !f.dead) {
      f.sprite.setPosition(st.x, st.y);
      f.sprite.body.updateFromGameObject();
      f.fig.container.setPosition(st.x, st.y).setVisible(true);
      f.label?.setVisible(true);
      f.hpBg?.setVisible(true);
      f.hpFill?.setVisible(true);
    }
    // Up and about in its owner's game while this copy still lies dead: the
    // respawn message was missed, and the rat went on fighting unseen.
    if (f.dead && !st.d && this.time.now >= f.respawnAt + 400) this.respawn(f, { x: st.x, y: st.y });
    f.facing = st.f < 0 ? -1 : 1;
    f.aimX = st.ax;
    f.aimY = st.ay;
    if (st.w !== f.weaponIndex && f.arsenal.includes(st.w)) {
      f.weaponIndex = st.w;
      this.dressGun(f);
    }
    // Its owner's game has already decided about headroom. The box changes
    // with the pose: setting the flag alone squashed the picture while every
    // shot here was still tested against a standing rat, so ducking hid you
    // from bots and from nobody else (full audit, 2026-10-09).
    this.setCrouch(f, !!st.c, true);
    if (st.t && !f.thrusting) f.thrusting = true;
    else if (!st.t) f.thrusting = false;
    f.reloading = !!st.r;
  }

  private onWireEvent(e: FighterEvent, at?: number) {
    const f = this.fighterBySlot(e.s);
    if (!f) return;
    const time = this.time.now;
    // A shot, slash or throw that reaches this game long after the server
    // passed it on was queued behind a stall, here or on the way. Replayed now
    // it is a round from where somebody used to be, landing on you from
    // nowhere. The server stamps what it relays; older servers do not.
    const stale = at !== undefined && this.net!.serverNow() - at > STALE_COMBAT_MS;
    switch (e.k) {
      case "fire": {
        // A shot is not proof of life. A rat this game has dead stands up when
        // its owner says so (the respawn event, or a live state after the
        // deadline in onWireState), never at the muzzle of a shot, and a live
        // one is where the wire puts it: moving it to the shot's origin made
        // rats jump to wherever an old round had left from.
        if (f.dead || stale) return;
        const w = WEAPONS[e.w] ?? WEAPONS[f.weaponIndex];
        if (e.w !== f.weaponIndex && f.arsenal.includes(e.w)) {
          f.weaponIndex = e.w;
          this.dressGun(f);
        }
        f.kick = Math.min(1, f.kick + 0.12 + w.recoil * 0.85);
        this.spawnShots(f, w, e.x, e.y, e.a, e.px, e.py, e.id ?? 0);
        this.fireSound(f, w);
        return;
      }
      case "nade":
        if (!f.dead && !stale) this.throwGrenade(f, time, e.vx, e.vy, true, e.id, { x: e.x, y: e.y });
        return;
      case "melee":
        if (!f.dead && !stale) this.melee(f, time, true, e.id);
        return;
      case "switch":
        if (f.arsenal.includes(e.w)) {
          f.weaponIndex = e.w;
          f.reloading = false;
          this.dressGun(f);
        }
        return;
      case "reload":
        this.startReload(f, time, true);
        return;
      case "respawn":
        if (f.puppet) this.respawn(f, { x: e.x, y: e.y });
        return;
      case "pickup": {
        const p = this.pickupList[e.id];
        if (p && p.active) this.takePickup(p, f);
        return;
      }
      default:
        return;
    }
  }

  private onNet(e: RoomEvent) {
    if (this.ended) return;
    const net = this.net!;
    switch (e.type) {
      case "welcome": {
        // Rebuilt mid-match before the room said where this rat is: it goes
        // there now (anchorUntil).
        const at = net.selfAt;
        const me = this.fighters.find((f) => f.isPlayer);
        if (!at || !me || net.phase !== "live" || performance.now() > this.anchorUntil) return;
        this.anchorUntil = 0;
        // Where the room has it is where this game put it lately (its moves
        // taken), or close to where it is now: in step, left alone.
        const sent = this.sentAt;
        this.sentAt = [];
        if (Math.hypot(at.x - me.sprite.x, at.y - me.sprite.y) < 300) return;
        if (sent.some((p) => Math.hypot(at.x - p.x, at.y - p.y) < 160)) return;
        me.sprite.body.reset(at.x, at.y);
        return;
      }
      case "state":
        for (const st of e.f) this.onWireState(st);
        return;
      case "ev":
        this.onWireEvent(e.e, e.at);
        return;
      case "hp": {
        const f = this.fighterBySlot(e.s);
        if (!f || f.dead) return;
        // A hit already shown here (predicted in damage()) arrives as no
        // change, so it does not flash twice.
        const fell = e.hp < f.hp - 0.01;
        f.hp = e.hp;
        if (fell && f.isPlayer) this.hitFeedback(f, e.dot ? undefined : this.fighterBySlot(e.a));
        if (fell && !e.dot) {
          f.flinch = Math.min(1, f.flinch + 0.35);
          this.flash(f);
          if (f.isPlayer || this.inView(f.sprite.x, f.sprite.y)) sfx.event("hit", f.sprite.x);
        }
        return;
      }
      case "kill": {
        const v = this.fighterBySlot(e.v);
        const a = this.fighterBySlot(e.a);
        if (!v || v.dead) return;
        this.kill(v, a, this.sceneTime(e.respawnAt), e.streak);
        return;
      }
      case "scores":
        this.applyScores();
        return;
      case "zone":
        this.setZoneFromRoom(e.idx, e.endsAt);
        return;
      case "phase":
        if (e.phase === "countdown" || e.phase === "live") this.syncClock();
        else if (e.phase === "ended") this.freeze();
        return;
      case "host":
        // The bots' reports come from the new host's game now, on its clock.
        for (const f of this.fighters) if (!f.human) f.trail?.newSender();
        this.setOwnership();
        return;
      case "seat":
        this.seatTaken(e.seat);
        return;
      case "gone":
        if (e.seat) this.seatTaken(e.seat);
        else this.seatLeft(e.slot);
        return;
      case "end":
        this.serverRanking = e.ranking;
        this.endMatch();
        return;
      case "closed":
      case "error":
        if (e.type === "error" && !e.fatal) return;
        // The room's board, if it came, is the end. Otherwise the connection
        // is lost, not the match: a PC in a browser "concluded" a match the
        // others were still playing, showed its own reward and could not get
        // back in (tester session, 2026-10-18).
        if (net.ending) {
          this.serverRanking = net.ending.ranking;
          this.endMatch();
          return;
        }
        this.lose(e.type === "error" ? e.msg : "The connection to the match was lost.");
        return;
      default:
        return;
    }
  }

  /** Who simulates what, after the host changed. */
  private setOwnership() {
    const net = this.net!;
    let changed = false;
    for (const f of this.fighters) {
      const puppet = !net.owns(f.slot);
      if (puppet === f.puppet) continue;
      f.puppet = puppet;
      changed = true;
      const b = f.sprite.body;
      b.moves = !puppet;
      b.setAllowGravity(!puppet);
      if (!puppet) {
        // Taking a bot over: it gets a brain, and stands where the wire left it.
        f.wire = null;
        f.trail?.reset();
        b.velocity.set(0, 0);
        if (!f.isPlayer && !f.ai) f.ai = this.freshAi();
        // Ours now, and seen: one still hidden for want of a first report
        // (updateLabel) would have fought on invisibly.
        if (!f.dead) {
          f.fig.container.setVisible(true);
          f.label?.setVisible(true);
          f.hpBg?.setVisible(true);
          f.hpFill?.setVisible(true);
          this.updateLabel(f);
        }
      } else {
        // Handed to another game: it stays where it is, seen, until that
        // game's first report moves it.
        f.wire = { x: f.sprite.x, y: f.sprite.y, vx: 0, vy: 0, at: Date.now(), grounded: !!f.onRamp };
        f.trail?.reset({ x: f.sprite.x, y: f.sprite.y, vx: 0, vy: 0, grounded: !!f.onRamp }, performance.now());
        f.trail?.newSender();
      }
    }
    if (changed) this.rebuildColliders();
  }

  private freshAi(): NonNullable<Fighter["ai"]> {
    return {
      nextDecision: 0,
      moveDir: Math.random() < 0.5 ? -1 : 1,
      wantFly: false,
      targetIdx: -1,
      crouchUntil: 0,
      aimErr: BOT_AIM_ERR_MIN + Math.random() * (BOT_AIM_ERR_MAX - BOT_AIM_ERR_MIN),
      aimBias: 0,
      acquiredAt: 0,
      burstUntil: 0,
      nextBurstAt: 0,
      ...botHabits(),
    };
  }

  /**
   * Only rats this browser simulates collide with the level and take
   * pickups; a puppet is placed by the wire and walks through nothing. So
   * the colliders are built from the owned rats, and rebuilt whenever that
   * set changes — a host change, a seat taken, a seat given back.
   */
  private rebuildColliders() {
    this.platformCollider?.destroy();
    this.pickupOverlap?.destroy();
    const owned = this.fighters.filter((f) => !f.puppet).map((f) => f.sprite);
    this.platformCollider = this.physics.add.collider(owned, this.platforms);
    this.pickupOverlap = this.physics.add.overlap(
      owned,
      this.pickups,
      (s, p) => this.onPickup(s as Phaser.Physics.Arcade.Sprite, p as Phaser.Physics.Arcade.Image),
      undefined,
      this,
    );
  }

  /** A seat changed hands: a player arrived, or left and a bot took the seat back. */
  private seatTaken(seat: SeatInfo) {
    const spec: FighterSpec = {
      name: seat.name,
      isPlayer: false,
      traits: seat.traits,
      arsenal: seat.arsenal,
      weaponIndex: seat.weapon,
      gear: seat.gear,
      slot: seat.slot,
      human: !seat.bot,
    };
    const existing = this.fighterBySlot(seat.slot);
    const wallet = seat.bot ? null : seat.wallet ?? null;
    const was = this.seatWallet.get(seat.slot);
    this.seatWallet.set(seat.slot, wallet);
    if (existing) {
      if (existing.isPlayer) return;
      // The same player, back after a dropped connection: nothing about the
      // rat changed. Rebuilding it made it vanish and reappear, alive and at
      // full health, wherever it had been lying dead.
      if (wallet && was === wallet && existing.human) {
        this.setOwnership();
        return;
      }
      // The same seat, a different rat: the old figure goes, a new one is
      // built in its place, standing where the old one stood. It keeps the
      // seat's life as it was: its score, and its death if it was lying dead
      // (the server carries both over), or it stood up alive at its corpse.
      const at = { x: existing.sprite.x, y: existing.sprite.y };
      const kept = {
        score: existing.score, kills: existing.kills, deaths: existing.deaths, scoreTime: existing.scoreTime,
        wire: existing.wire, trail: existing.trail, dead: existing.dead, respawnAt: existing.respawnAt, hp: existing.hp,
      };
      this.destroyFighter(existing);
      this.cfg.fighters[existing.idx] = spec;
      this.registerFigureTexturesFor(existing.idx);
      const f = this.spawnFighter(spec, existing.idx, at);
      this.fighters[existing.idx] = f;
      this.dressGun(f);
      Object.assign(f, { score: kept.score, kills: kept.kills, deaths: kept.deaths, scoreTime: kept.scoreTime, wire: kept.wire, trail: kept.trail });
      // A different rat in the seat: a different game, a different clock.
      f.trail?.newSender();
      // Its health too: rebuilt at full, the bar showed full for a moment and
      // dropped back at the next report.
      if (!kept.dead && Number.isFinite(kept.hp)) f.hp = kept.hp;
      if (kept.dead) {
        f.dead = true;
        f.state = "dead";
        f.hp = 0;
        f.respawnAt = kept.respawnAt;
        f.sprite.body.enable = false;
        f.fig.container.setVisible(false);
        f.label?.setVisible(false);
        f.hpBg?.setVisible(false);
        f.hpFill?.setVisible(false);
      }
    } else {
      const idx = this.fighters.length;
      this.cfg.fighters[idx] = spec;
      this.registerFigureTexturesFor(idx);
      const f = this.spawnFighter(spec, idx);
      this.fighters.push(f);
      this.slotToIdx.set(seat.slot, idx);
      this.dressGun(f);
      hudStore.playerCount = this.fighters.length;
    }
    this.setOwnership();
    this.rebuildColliders();
  }

  /** A seat is gone for good (a pool room, before the stakes were taken). */
  private seatLeft(slot: number) {
    const f = this.fighterBySlot(slot);
    if (!f || f.isPlayer) return;
    // Left standing, out of the way: nothing in a pool room is renumbered
    // once it is running, and a room still filling never reaches the arena.
    f.dead = true;
    f.sprite.body.enable = false;
    f.fig.container.setVisible(false);
    f.label?.setVisible(false);
    f.hpBg?.setVisible(false);
    f.hpFill?.setVisible(false);
    f.respawnAt = Number.POSITIVE_INFINITY;
  }

  private destroyFighter(f: Fighter) {
    f.sprite.destroy();
    f.fig.container.destroy(true);
    f.label?.destroy();
    f.hpBg?.destroy();
    f.hpFill?.destroy();
  }

  /** The board the room sent, as the results screen wants it. */
  private rankedFromServer(): RankedPlayer[] {
    const rows = this.serverRanking ?? [];
    const seats = this.net!.seats;
    return rows.map((r, i) => {
      const f = this.fighterBySlot(r.slot);
      const seat = seats.get(r.slot);
      return {
        rank: i + 1,
        name: f?.name ?? seat?.name ?? `Seat ${r.slot}`,
        isSelf: r.slot === this.net!.you,
        kills: r.kills,
        score: r.score,
        payout: (r.payout ?? 0) / 1e6,
        traits: f?.traits ?? seat?.traits,
        wallet: seat?.bot ? undefined : seat?.wallet,
      };
    });
  }

  /**
   * Break sideways in the air.
   *
   * The point is evasion: a burst across, a touch of lift so it does not read as
   * falling, and a short window where the rat is visibly committed to the move.
   * Velocity is set rather than added, so a dive always covers the same ground
   * regardless of what the rat was doing beforehand — evasion you cannot predict
   * the distance of is evasion you cannot aim with.
   */
  private airDive(f: Fighter, dir: number, time: number) {
    f.fuel = Math.max(0, f.fuel - DIVE_COST);
    f.nextDiveAt = time + DIVE_CD;
    f.diveUntil = time + DIVE_MS;
    f.diveDir = dir;
    f.facing = dir < 0 ? -1 : 1;
    f.sprite.setVelocityX(dir * DIVE_VX);
    f.sprite.setVelocityY(Math.min(f.sprite.body.velocity.y, DIVE_LIFT));

    this.smoke.explode(4, f.sprite.x - dir * 14, f.sprite.y + 6);
    if (f.isPlayer || this.inView(f.sprite.x, f.sprite.y)) sfx.event("jet", f.sprite.x);
  }

  /**
   * Duck or stand, honouring headroom.
   *
   * Standing is a request, not a command: a rat halfway down a low tunnel keeps
   * crawling until there is actually room to rise, which is what stops the
   * player being shoved through a ceiling when they let go of the stick. Ducking
   * always succeeds. `told`: another game's rat, whose owner already checked.
   */
  private setCrouch(f: Fighter, want: boolean, told = false) {
    if (want === f.crouching) return;
    if (!want && !told && !this.hasHeadroom(f)) return; // still under something

    f.crouching = want;
    const body = f.sprite.body;
    if (want) {
      body.setSize(BODY_W, BODY_H_CROUCH);
      body.setOffset(BODY_OFF_X, BODY_OFF_Y_CROUCH);
    } else {
      body.setSize(BODY_W, BODY_H_STAND);
      body.setOffset(BODY_OFF_X, BODY_OFF_Y_STAND);
    }
  }

  /** Is there room to stand up here? Tested against the level's solid rects. */
  private hasHeadroom(f: Fighter): boolean {
    const body = f.sprite.body;
    const feet = body.bottom;
    // The slice of space standing would newly occupy.
    const top = feet - BODY_H_STAND;
    const bottom = feet - BODY_H_CROUCH;
    const left = body.left;
    const right = body.right;

    for (const p of this.arena.platforms) {
      const pl = p.x - p.w / 2;
      const pr = p.x + p.w / 2;
      const pt = p.y - p.h / 2;
      const pb = p.y + p.h / 2;
      if (pr <= left || pl >= right) continue;
      if (pb <= top || pt >= bottom) continue;
      return false;
    }
    return true;
  }

  private inView(x: number, y: number): boolean {
    return this.cameras.main.worldView.contains(x, y);
  }

  private updateFigure(f: Fighter, time: number) {
    const { fig } = f;

    // Crawling squashes the figure toward its feet and pitches it forward, so a
    // ducked rat reads as ducked from across the arena rather than only being
    // shorter in the collision data.
    // A dive banks the whole rat into the direction of travel — the read that
    // tells everyone else this was a deliberate break, not a fall.
    if (time < f.diveUntil) {
      // A whole turn, not a lean. The dive is the one move in the game with a
      // cost, a cooldown and a commitment window, and it now looks like one:
      // the rat rolls through 360 degrees in the direction it broke and comes
      // out level. This is the midair roll the owner asked for — it is not
      // random, it is what a hard sideways flick buys you.
      //
      // The facing multiplier is not decoration: the container carries the
      // facing as scaleX = -1, which mirrors a rotation as well as the art, so
      // a world-space direction has to be multiplied by it to survive.
      const k = (f.diveUntil - time) / DIVE_MS;
      fig.container.rotation = f.diveDir * f.facing * Math.PI * 2 * k;
    } else {
      // Flight banks toward where the stick is pushing. On the ground it
      // settles back to level. Eased rather than set, so the tilt reads as the
      // rat leaning into the thrust rather than as a sprite being rotated.
      const bank = f.grounded
        ? 0
        : Phaser.Math.Clamp(f.sprite.body.velocity.x / FLY_VX, -1, 1) * 0.34 * f.facing;
      fig.container.rotation += (bank - fig.container.rotation) * 0.12;
      if (bank === 0 && Math.abs(fig.container.rotation) < 0.01) fig.container.rotation = 0;
    }

    const crouchT = f.crouching ? 1 : 0;
    f.crouchBlend += (crouchT - f.crouchBlend) * Math.min(1, 18 * (1 / 60));
    const squash = 1 - 0.34 * f.crouchBlend;
    fig.container.scaleY = squash;
    this.placeFigure(f);

    const vx = f.sprite.body.velocity.x;
    const moving = Math.abs(vx) > 12;

    // footsteps while grounded and moving (throttled inside the audio layer)
    if (f.isPlayer && f.grounded && moving) sfx.event("footstep", f.sprite.x);

    // Recoil and flinch are impulses that decay, rather than tweens: they have
    // to compose with the aim and walk poses that are rewritten every frame,
    // and a tween fighting a setRotation just loses.
    f.kick *= 0.86;
    f.flinch *= 0.9;
    const kick = f.kick;
    const flinch = f.flinch;

    // Aiming arm: rotated about the shoulder onto the stick, in world terms.
    // Recoil no longer touches it; see armAngle.
    let armRot = this.armAngle(f);

    // A swing owns the arm outright while it lasts.
    //
    // Two frames to bring it up over the forehead, then the whole rest of the
    // arc is the chop, accelerating into it — a blow is fastest where it lands,
    // and the wind-up is the part nobody watches. The first cut of this spent a
    // fifth of the swing easing UP, which at forty rats on screen was two
    // frames of a pose nobody ever saw: the arm appeared to start halfway down.
    const sk = f.swingMs > 0 ? (time - f.swingAt) / f.swingMs : 2;
    if (sk >= 0 && sk < 1) {
      if (sk < 0.12) armRot = Phaser.Math.Linear(armRot, SWING_UP, sk / 0.12);
      else {
        // Cubed: the blade gathers, then most of the arc goes in the last
        // frames, a snap rather than a sweep (owner, 2026-11-03: "sharp").
        const k = (sk - 0.12) / 0.88;
        armRot = SWING_UP + (SWING_DOWN - SWING_UP) * k * k * k;
      }
    }

    this.poseArm(f, armRot);

    // legs: tuck in the air, walk-cycle on the ground, brace under recoil
    if (!f.grounded) {
      fig.backLeg.setRotation(0.5);
      fig.frontLeg.setRotation(-0.35);
    } else if (moving) {
      const swing = Math.sin(time * 0.02) * 0.7;
      fig.backLeg.setRotation(swing);
      fig.frontLeg.setRotation(-swing);
    } else {
      // Braced stance while firing: back leg planted, front leg taking the push.
      fig.backLeg.setRotation(0.08 + kick * 0.3);
      fig.frontLeg.setRotation(-0.08 - kick * 0.18);
    }

    // Torso: leans into a run, rocks back off the gun, folds over a hit.
    const lean = Phaser.Math.Clamp((vx * f.facing) / 260, -0.18, 0.26);
    // Only a light brace off the gun now: the gun itself holds still, and a
    // body snapping back under it on every round read as the gun shaking.
    fig.torso.setRotation(lean - kick * 0.05 + flinch * 0.2);
    fig.torso.x = lean * 2 - kick * 0.5;

    // head breathe + tilt toward aim, snapped back by damage
    const idle = f.grounded && !moving ? Math.sin(time * 0.005 + f.idx) : 0;
    fig.head.setRotation(Phaser.Math.Clamp(f.aimY * 0.22, -0.28, 0.28) - kick * 0.08 + flinch * 0.42);
    fig.head.y = figureRig().find(r => r.part === "head")!.y + idle * 0.6 + flinch * 1.6;
    fig.head.x = figureRig().find(r => r.part === "head")!.x - kick * 0.5 - flinch * 1.2;
    fig.torso.scaleY = RIG_S * (1 + idle * 0.02 - flinch * 0.06);

    // tail wags; streams back while airborne and whips on a hit
    fig.tail.setRotation(
      Math.sin(time * 0.006 + f.idx) * 0.4 - (f.grounded ? 0 : 0.3) - flinch * 0.5,
    );
  }

  /** Derive locomotion state from the body + control flags; fire transition FX. */
  private updateState(f: Fighter) {
    const b = f.sprite.body;
    const grounded = f.puppet ? !!f.wire?.grounded : b.blocked.down || b.touching.down || f.onRamp;
    if (!grounded) {
      f.fallVy = Math.max(f.fallVy, b.velocity.y);
    } else if (!f.grounded && f.fallVy > 320) {
      // land puff on touching down after a fast fall (or fuel-out descent)
      this.smoke.explode(5, f.sprite.x, f.sprite.y + 26);
    }
    if (grounded) f.fallVy = 0;
    f.grounded = grounded;
    f.state = f.dead ? "dead" : f.thrusting ? "thrust" : grounded ? "ground" : "air";
  }

  private controlPlayer(f: Fighter, dt: number, time: number) {
    const b = f.sprite.body;
    const grounded = b.blocked.down || b.touching.down || f.onRamp;
    const wf = WEAPONS[f.weaponIndex].weightFactor; // heavier guns slow the carrier
    f.thrusting = false;

    // Crouch / crawl. Held down on the stick while grounded, and — critically —
    // you cannot stand back up with a ceiling over your head, or the rat would
    // pop into the geometry the moment you released the stick inside a tunnel.
    //
    // The player could never duck at all, and this line is why. Pulling the
    // stick down far enough to mean "crouch" also pushes it out of the ring,
    // which sets `thrusting` — and the crouch was gated on `!thrusting`, so the
    // two cancelled and the one rat in the match that a person controls was the
    // only one that could not crawl. The bots never touched this path, which is
    // exactly how it survived: everyone else was crouching fine.
    //
    // Resolved here rather than in the HUD because only the scene knows whether
    // the rat is standing on anything. On the ground, down is a duck and the
    // jetpack keeps out of it; in the air there is nothing to duck under, so
    // down is flight like any other direction.
    const ducking = grounded && arenaInput.crouch;
    this.setCrouch(f, ducking);

    // walk / ground momentum
    // A dive owns the rat's speed for its moment (DIVE_MS); the stick steers
    // again after it. Overwritten the same frame, the dive cost its fuel and
    // moved nothing (full audit, 2026-10-09).
    const diving = time < f.diveUntil;
    const crouchScale = f.crouching ? CROUCH_SPEED : 1;
    if (!diving) f.sprite.setVelocityX(arenaInput.moveX * MOVE_SPEED * wf * f.speedMul * crouchScale);
    if (grounded) {
      f.fuel = Math.min(f.fuelMax, f.fuel + JETPACK_REFILL * dt);
      f.launched = false;
    }

    // left stick pushed out of the ring: flick to jump, hold to jetpack.
    // Never while ducking — that push IS the duck.
    if (arenaInput.thrusting && !ducking) {
      if (grounded && arenaInput.dirY < -0.4) {
        f.sprite.setVelocityY(JUMP_V);
        f.launched = true;
        sfx.event("jump", f.sprite.x);
      } else if (!grounded && f.fuel > 0) {
        // A hard sideways flick while airborne is a dive, not steering. Checked
        // against the previous frame so holding the stick out does nothing —
        // only a fresh, decisive push counts.
        const dx = arenaInput.dirX;
        const flicked = Math.abs(dx) > 0.85 && Math.abs(f.lastDirX) < 0.6;
        if (flicked && Math.abs(arenaInput.dirY) < 0.45 && time >= f.nextDiveAt && f.fuel >= DIVE_COST) {
          this.airDive(f, Math.sign(dx), time);
        }

        f.fuel = Math.max(0, f.fuel - JETPACK_DRAIN * dt);
        if (time >= f.diveUntil) {
          const dy = arenaInput.dirY;
          f.sprite.setVelocityX(Phaser.Math.Clamp(arenaInput.dirX, -1, 1) * FLY_VX * wf);
          // Up climbs, level hovers, down dives: the stick's own angle.
          const uy = dy < -0.15 ? dy * FLY_VY_UP : dy < 0.35 ? FLY_HOVER : dy * FLY_VY_DOWN;
          f.sprite.setVelocityY(uy);
        }
        f.thrusting = true;
        this.jetThrust(f, true);
      } else if (!grounded) {
        // out of fuel — drift toward the nearest surface to land
        sfx.event("lowfuel", f.sprite.x);
        // Not over a dive that spent the last fuel (review, 2026-10-12).
        if (arenaInput.dirX === 0 && time >= f.diveUntil) {
          const p = this.nearestPlatform(f);
          if (p) f.sprite.setVelocityX(Math.sign(p.x - f.sprite.x) * MOVE_SPEED * 0.5);
        }
      }
    }

    // Mouse targets stay in world space as the camera follows, zooms, or the
    // CSS stage scales/rotates. Canvas pixels can differ from design pixels on
    // low-quality devices, so undo both transforms before using the camera.
    if (getInputMode() === "keyboard" && mouseAim.active) {
      const canvas = this.game.canvas;
      const bounds = canvas.getBoundingClientRect();
      const delta = screenToDesignDelta(mouseAim.x - (bounds.left + bounds.width / 2), mouseAim.y - (bounds.top + bounds.height / 2));
      const x = canvas.width / 2 + delta.dx * canvas.width / (canvas.clientWidth || canvas.width);
      const y = canvas.height / 2 + delta.dy * canvas.height / (canvas.clientHeight || canvas.height);
      const point = this.cameras.main.getWorldPoint(x, y);
      // Arm rotation is measured from the shoulder pivot, not the rat's feet.
      const shoulder = figureRig().find(part => part.part === "arm")!;
      const origin = this.figurePoint(f, shoulder.x, shoulder.y);
      arenaInput.aimX = point.x - origin.x;
      arenaInput.aimY = point.y - origin.y;
      arenaInput.aiming = Math.hypot(arenaInput.aimX, arenaInput.aimY) > 0.001;
    }

    // face the aim direction while aiming, else the walk direction
    if (arenaInput.aiming) {
      f.facing = arenaInput.aimX < 0 ? -1 : 1;
      const len = Math.hypot(arenaInput.aimX, arenaInput.aimY) || 1;
      f.aimX = arenaInput.aimX / len;
      f.aimY = arenaInput.aimY / len;
    } else {
      if (arenaInput.moveX !== 0) f.facing = arenaInput.moveX < 0 ? -1 : 1;
      f.aimX = f.facing;
      f.aimY = 0;
    }

    if (arenaInput.wantMelee) {
      // A tap that lands a moment before the blade is ready waits for it rather
      // than being lost, which is what made fast tapping feel slow. One much
      // earlier than that is dropped. Guns have no separate melee action.
      if (!isMelee(f.weaponIndex)) {
        arenaInput.wantMelee = false;
      } else if (time >= f.nextMeleeAt) {
        this.melee(f, time);
        arenaInput.wantMelee = false;
      } else if (f.nextMeleeAt - time > 150) {
        arenaInput.wantMelee = false;
      }
    }
    // The throw control is press-hold-drag: while it is held the arc is drawn
    // ahead of the rat, and the release is what actually throws. A tap with no
    // drag still throws, at NADE_TAP_POWER along the current aim.
    if (arenaInput.nadeAiming) {
      this.drawThrowArc(f);
    } else if (this.nadeGuide.visible) {
      this.nadeGuide.clear().setVisible(false);
    }
    if (arenaInput.wantGrenade) {
      const t = this.throwVector(f, true);
      this.throwGrenade(f, time, t.vx, t.vy);
      arenaInput.wantGrenade = false;
      arenaInput.nadeRelease = null;
    }
    if (arenaInput.wantReload) {
      this.startReload(f, time);
      arenaInput.wantReload = false;
    }
    // The rising edge of the trigger, sampled for the automation check.
    //
    // Deliberately the PRESS and not the shot. A held trigger fires on the
    // weapon's own timer, so an SMG's shots are machine-regular by design —
    // measuring those would flag every player who ever held a button down. A
    // person releasing and re-pressing has a hand in the loop and that hand is
    // ragged; a clicker driving the same control is not, and it has to press
    // discretely to fire a semi-automatic at all.
    if (arenaInput.firing && !this.wasFiring) {
      if (this.lastTapAt > 0) {
        this.taps.push(time - this.lastTapAt);
        if (this.taps.length > TAP_SAMPLES) this.taps.shift();
      }
      this.lastTapAt = time;
    }
    this.wasFiring = arenaInput.firing;

    if (arenaInput.firing) this.tryFire(f, time);
  }

  private controlBot(f: Fighter, dt: number, time: number) {
    const ai = f.ai!;
    const b = f.sprite.body;
    const grounded = b.blocked.down || b.touching.down;
    if (grounded) f.fuel = Math.min(JETPACK_MAX, f.fuel + JETPACK_REFILL * dt);
    f.thrusting = false;

    // Bots crouch for the same reason players do: they walked into something.
    // Rather than pathfind, a bot that is grounded and pressed against a wall
    // ducks and tries again — which is exactly the read a person makes at the
    // mouth of a crawl tunnel, and it stops bots piling up at the entrances.
    const shoved =
      grounded &&
      ((ai.moveDir < 0 && (b.blocked.left || b.touching.left)) ||
        (ai.moveDir > 0 && (b.blocked.right || b.touching.right)));
    if (shoved) ai.crouchUntil = time + 900;
    this.setCrouch(f, grounded && time < ai.crouchUntil);

    if (time >= ai.nextDecision) {
      ai.nextDecision = time + 700 + Math.random() * 1200;
      ai.moveDir = [-1, 0, 1][Math.floor(Math.random() * 3)];
      ai.wantFly = Math.random() < 0.4 && f.fuel > 30;
      // The wander is re-rolled with the rest of the decision rather than every
      // frame. Fresh noise per frame is not a worse shot, it is a shaking gun:
      // it averages out over a burst and the rat visibly vibrates while it does.
      ai.aimBias = (Math.random() - 0.5) * 2 * ai.aimErr;
      this.retarget(f, time);
    }

    f.sprite.setVelocityX(
      ai.moveDir *
        MOVE_SPEED *
        0.85 *
        WEAPONS[f.weaponIndex].weightFactor *
        f.speedMul *
        (f.crouching ? CROUCH_SPEED : 1),
    );
    if (ai.moveDir !== 0) f.facing = ai.moveDir < 0 ? -1 : 1;

    if (ai.wantFly && f.fuel > 0 && !f.crouching) {
      f.sprite.setVelocityY(-FLY_VY_UP * 0.75);
      f.fuel = Math.max(0, f.fuel - JETPACK_DRAIN * dt);
      f.thrusting = true;
      this.jetThrust(f, false);
    } else if (grounded && Math.random() < 0.02) {
      f.sprite.setVelocityY(JUMP_V);
    }

    const t = ai.targetIdx >= 0 ? this.fighters[ai.targetIdx] : undefined;
    if (!t || !targetable(t)) return;

    const dx = t.sprite.x - f.sprite.x;
    const dy = t.sprite.y - f.sprite.y;
    const len = Math.hypot(dx, dy) || 1;
    // Where it wants to point: the rat as it was a moment ago (a person follows
    // a moving target rather than leading it), plus the wander, which opens up
    // with distance. Point blank a bot is still dangerous, which is right;
    // across the room it is guessing, which is also right.
    const tv = (t.sprite.body as Phaser.Physics.Arcade.Body).velocity;
    const want =
      Math.atan2(dy - tv.y * BOT_AIM_LAG_S, dx - tv.x * BOT_AIM_LAG_S) + ai.aimBias * (0.4 + Math.min(1, len / 900));
    // And the gun swings there at a thumb's pace instead of snapping to it.
    const step = ai.turnRate * dt;
    ai.aimAng = Phaser.Math.Angle.Wrap(ai.aimAng + Phaser.Math.Clamp(Phaser.Math.Angle.Wrap(want - ai.aimAng), -step, step));
    const onTarget = Math.abs(Phaser.Math.Angle.Wrap(want - ai.aimAng)) <= BOT_ON_TARGET;
    f.aimX = Math.cos(ai.aimAng);
    f.aimY = Math.sin(ai.aimAng);
    f.facing = f.aimX < 0 ? -1 : 1;

    // A dummy tracks you and never pulls the trigger. Tracking matters: a rat
    // that ignores you entirely is a target, and shooting a target teaches you
    // nothing about shooting a rat.
    if (f.passive) return;

    // Never anything at a person from off their screen. Other bots are fair
    // game at any range.
    const onTheirScreen = !t.human || (Math.abs(dx) <= SIGHT_HALF_W && Math.abs(dy) <= SIGHT_HALF_H);
    const reacted = time >= ai.acquiredAt + ai.reactionMs;

    // Now and then a grenade instead of a burst: from mid range, at a rat in
    // sight, and only if the room has not just thrown one. A new rat's first
    // try is spread over its first few seconds, so a room does not open on a
    // volley.
    if (ai.nextNadeAt < 0) ai.nextNadeAt = time + Math.random() * BOT_NADE_GAP_MIN_MS;
    if (
      f.grenades > 0 &&
      reacted &&
      onTheirScreen &&
      time >= ai.nextNadeAt &&
      time >= this.nextBotNadeAt &&
      len > BOT_NADE_RANGE_MIN &&
      len < BOT_NADE_RANGE_MAX
    ) {
      ai.nextNadeAt = time + BOT_NADE_GAP_MIN_MS + Math.random() * (BOT_NADE_GAP_MAX_MS - BOT_NADE_GAP_MIN_MS);
      const lob = Math.random() < 0.6 && this.canSee(f.sprite.x, f.sprite.y, t.sprite.x, t.sprite.y) ? this.lobAt(f, t) : null;
      if (lob) {
        this.nextBotNadeAt = time + BOT_NADE_ROOM_GAP_MS;
        this.throwGrenade(f, time, lob.vx, lob.vy);
        return;
      }
    }

    const w = WEAPONS[f.weaponIndex];
    if (isMelee(f.weaponIndex)) {
      if (len < meleeReach(f.weaponIndex) + 20) this.melee(f, time);
      return;
    }
    if (len > w.range * 0.9) return;
    if (!onTheirScreen) return;
    // A beat between looking at somebody and shooting at them. Without it a bot
    // that rounds a corner fires on the frame it acquires you, which is not a
    // hard opponent, it is an unfair one — there is no moment in which you
    // could have reacted, because there was no moment. And no shot until the
    // swing has arrived: a person does not fire while still bringing the gun
    // round.
    if (!reacted || !onTarget) return;

    // Bursts, not a coin flip per frame. A 0.6 chance every frame is a bot that
    // fires as fast as its weapon allows, forever, with a bit of stutter — so
    // three of them in the open was an unbroken stream you could not cross.
    // Line of sight is checked once, here, when the burst starts.
    if (time >= ai.burstUntil && time >= ai.nextBurstAt) {
      if (!this.canSee(f.sprite.x, f.sprite.y, t.sprite.x, t.sprite.y)) return;
      ai.burstUntil = time + 220 + Math.random() * 460;
      ai.nextBurstAt = ai.burstUntil + BOT_BURST_GAP_MS + Math.random() * 700;
    }
    if (time < ai.burstUntil) this.tryFire(f, time);
  }

  /**
   * A bot's grenade throw: a lob that comes down near `t` after a short flight,
   * a little off as a person's would be, or null when the rat is out of reach.
   * Solved under the grenade's own gravity and ground drag (throwGrenade).
   */
  private lobAt(f: Fighter, t: Fighter): { vx: number; vy: number } | null {
    // A spot a little off the rat, as a person's throw would be.
    const tx = t.sprite.x + (Math.random() - 0.5) * 70;
    const ty = t.sprite.y;
    // A few lobs of different heights, each walked through the whole flight
    // (bounces, roll and fuse: nadePath, the aiming line's own prediction);
    // the one that goes off nearest the spot is thrown, if any would reach.
    let best: { vx: number; vy: number } | null = null;
    let bestD = GRENADE_RADIUS * 0.8;
    for (const T of [1.0, 1.15, 1.3, 1.45]) {
      const o = this.throwOrigin(f, tx - f.sprite.x);
      const dx = tx - o.x;
      const vx = Math.round((dx + Math.sign(dx) * 0.5 * 56 * T * T) / T);
      const vy = Math.round((ty - o.y - 0.5 * GRAVITY * T * T) / T);
      if (Math.hypot(vx, vy) > NADE_SPEED_MAX) continue;
      const path = this.nadePath(o, vx, vy);
      const end = path[path.length - 1];
      const d = Math.hypot(end.x - tx, end.y - ty);
      if (d < bestD) {
        bestD = d;
        best = { vx, vy };
      }
    }
    return best;
  }

  /**
   * Move a bot onto a new target, keeping the player's share of the room's
   * attention honest.
   */
  private retarget(f: Fighter, time: number) {
    const ai = f.ai!;
    const pick = this.pickTarget(f);
    if (pick === ai.targetIdx) return;
    if (ai.targetIdx === 0) this.huntingPlayer--;
    if (pick === 0) this.huntingPlayer++;
    ai.targetIdx = pick;
    ai.acquiredAt = time;
  }

  /**
   * Who this bot fights next.
   *
   * Every bot used to take the nearest living rat, which sounds neutral and is
   * not: the player is the one rat that moves toward the fighting on purpose, so
   * "nearest" resolves to the player for everybody in the room at once. Walking
   * into a group meant the whole group turned around together, and it read
   * exactly as the owner described it — they all hunt you.
   *
   * So the player has an attention budget. Past {@link MAX_HUNTERS} bots, the
   * next one to look around picks the nearest OTHER rat instead and goes and
   * fights that. The room stays busy, the bots stay aggressive, and the fight
   * around you stops being forty-on-one.
   */
  private pickTarget(f: Fighter): number {
    let best = -1;
    let bestD = Infinity;
    let bestBot = -1;
    let bestBotD = Infinity;
    for (const o of this.fighters) {
      if (o.idx === f.idx || !targetable(o)) continue;
      const dx = o.sprite.x - f.sprite.x;
      const dy = o.sprite.y - f.sprite.y;
      const d = dx * dx + dy * dy;
      if (d < bestD) {
        bestD = d;
        best = o.idx;
      }
      if (o.idx !== 0 && d < bestBotD) {
        bestBotD = d;
        bestBot = o.idx;
      }
    }
    if (best === 0 && this.huntingPlayer >= MAX_HUNTERS && bestBot >= 0) return bestBot;
    return best;
  }

  private nearestPlatform(f: Fighter): Phaser.Physics.Arcade.Sprite | null {
    let best: Phaser.Physics.Arcade.Sprite | null = null;
    let bestD = Infinity;
    for (const p of this.platforms.getChildren()) {
      const s = p as Phaser.Physics.Arcade.Sprite;
      if (s.y < f.sprite.y - 10) continue; // only surfaces at/below us
      const d = Phaser.Math.Distance.Between(f.sprite.x, f.sprite.y, s.x, s.y);
      if (d < bestD) {
        bestD = d;
        best = s;
      }
    }
    return best;
  }

  /** Shoulder anchor in world space (arm rotates from here). */
  /**
   * Where the gun's muzzle actually is, this frame, and where it points.
   *
   * Read off the posed arm rather than recomputed from the aim. The arm is
   * drawn rotated by the recoil kick from a shoulder that slides back under it;
   * the shot used to leave a *fixed* shoulder along the *un-kicked* aim. Hold
   * the trigger and the two diverged — the barrel climbed while the tracers
   * stayed flat, so the rounds appeared to pour out of the underside of the
   * gun. Two copies of one piece of geometry will always drift apart. There is
   * one now, and it is the copy being rendered.
   *
   * The figure container carries facing as scaleX = ±1, which mirrors a local
   * direction to `PI - angle`; the muzzle distance itself is in the same
   * logical units as the rig, because the parts are drawn at FIGURE_SS and
   * displayed at 1/FIGURE_SS.
   */
  /**
   * Where the gun arm points, in the figure's own mirrored space.
   *
   * Kept as one formula because the renderer and the shot both need it and they
   * must never disagree — the previous fix for bullets leaving the wrong part of
   * the barrel was to make the shot read the POSED arm, which guaranteed they
   * agreed but bought that agreement with a frame of lag: the arm on screen was
   * posed last frame, so a rocket left along the aim you had 48ms ago. On a slow
   * frame with fifty rats in the room that is most of a stick-flick, and it is
   * the other half of "the bazooka does not shoot where I am pointing it".
   *
   * Same formula, evaluated now. No lag, and still no way for the two to drift.
   */
  private armAngle(f: Fighter): number {
    // The stick is a WORLD direction, and the arm lives inside the container,
    // which is banked while flying (up to 0.34rad), rolling through a dive, and
    // squashed by a crouch. Taking the arm angle straight from the stick left
    // all of that on top of it: a rat flying sideways put its rounds twenty
    // degrees off the stick, and the bank eases in over a third of a second, so
    // the gun seemed to follow the thumb late. Undoing the container's own
    // transform keeps the barrel on the stick in any pose: the body leans and
    // rolls, the gun does not.
    //
    // And no recoil term. The owner's call: the gun holds steady while you fire.
    // The body may brace; the barrel stays on the crosshair.
    const c = f.fig.container;
    const cs = Math.cos(c.rotation);
    const sn = Math.sin(c.rotation);
    const dx = f.aimX * cs + f.aimY * sn;
    const dy = -f.aimX * sn + f.aimY * cs;
    return Math.atan2(dy / (c.scaleY || 1), dx / (c.scaleX || 1));
  }

  /**
   * Where the rat IS this frame, not where it was drawn last frame.
   *
   * Inside update() Arcade has already stepped every body, but the sprite only
   * catches up in post-update, by exactly `position - prevFrame`. Anything
   * placed from f.sprite during update() is therefore a step behind the body
   * and the camera; a rat jetting up at 400px/s is drawn 7px under itself and
   * its rounds used to leave from the gun it had a frame earlier still. This is
   * the value the sprite is about to be given, so the figure, the gun and the
   * round all agree with the physics and with the camera following it.
   */
  private livePos(f: Fighter): { x: number; y: number } {
    const b = f.sprite.body as Phaser.Physics.Arcade.Body;
    // Only for a body Arcade moves. A puppet's does not move (the wire places
    // it, straight onto the sprite), and Phaser never refreshes prevFrame for a
    // body that does not move, so `position - prevFrame` on a puppet was its
    // whole journey since it last respawned: every rat another phone runs was
    // drawn twice as far from its spawn as it really was, while its body and
    // its shots stayed where it really was. A rat blinked in at its spawn and
    // ran off, and whoever you could not see was shooting you (owner,
    // 2026-09-29; the "bullets from empty air" of 2026-09-28).
    if (!b || !b.enable || !b.moves) return { x: f.sprite.x, y: f.sprite.y };
    return { x: f.sprite.x + b.position.x - b.prevFrame.x, y: f.sprite.y + b.position.y - b.prevFrame.y };
  }

  /** The container onto the rat's live position, facing and crouch. */
  private placeFigure(f: Fighter) {
    const c = f.fig.container;
    const p = this.livePos(f);
    c.x = p.x;
    c.y = p.y + (BODY_H_STAND - BODY_H_CROUCH) * 0.5 * f.crouchBlend;
    c.scaleX = f.facing;
  }

  /** Gun, then both arms onto it, then the wall crop. The pose is the record. */
  private poseArm(f: Fighter, armRot: number) {
    const { fig } = f;
    // The gun is laid along the aim from the shoulder, its grip held out as far
    // as that weapon is held (holdOf), and each arm is solved to put its fist
    // on it: the near fist on the grip, the far one on the handguard or under
    // the pistol grip. Everything mirrors for free: the container carries the
    // facing, so a rat turning round takes its gun and its arms with it.
    const shoulder = figureRig().find(r => r.part === "arm")!;
    const p = holdPose(f.weaponIndex, armRot, shoulder, this.gunAspects[f.weaponIndex] ?? 0.4);
    fig.gun.setPosition(p.gun.x, p.gun.y).setRotation(p.gun.rot);
    fig.arm.setPosition(p.nearUpper.x, p.nearUpper.y).setRotation(p.nearUpper.rot);
    fig.fore.setPosition(p.nearFore.x, p.nearFore.y).setRotation(p.nearFore.rot);
    fig.farArm.setPosition(p.farUpper.x, p.farUpper.y).setRotation(p.farUpper.rot);
    fig.farFore.setPosition(p.farFore.x, p.farFore.y).setRotation(p.farFore.rot);
    // A long gun's handguard is past the far arm's own reach; it is drawn longer.
    fig.farArm.setScale(RIG_S * p.farScale, RIG_S);
    fig.farFore.setScale(RIG_S * p.farScale, RIG_S);
    // Everything that asks where the gun is pointing reads this rather than
    // working it out again from the aim.
    f.armRot = armRot;
    // Last, because it needs the arm posed and the container already placed:
    // the barrel stops at the wall rather than being painted through it.
    this.clipBarrel(f, armRot);
  }

  /**
   * A point in the figure's own rig space, put where the renderer puts it.
   *
   * The rig is drawn inside a container, and that container is not an
   * identity: it carries the facing as scaleX, the crouch squash as scaleY,
   * the crouch settle in its y, and a rotation that is the airborne bank in
   * ordinary flight and a full roll during a dive. Anything computed in rig
   * space and then simply added to the rat's position has skipped all four.
   *
   * That is not a rounding error. A bank of 0.34rad — which is just holding
   * a direction in the air — swings a point 55 units out along the arm by
   * about 18px, downward on one side and upward on the other, and turns the
   * barrel through twenty degrees. On screen that is a tracer leaving from
   * under the gun and going somewhere the crosshair is not, which is exactly
   * what the owner photographed: stable in the air, bullets below the
   * barrel. The crouch squash does the same thing more quietly, worth about
   * 11px with the rat fully ducked.
   *
   * Read straight off the container rather than recomputed from f.facing and
   * f.crouchBlend, so there is exactly one copy of this transform and it is
   * the copy the renderer used. Inside update() the container still holds
   * the position it was given from f.sprite last frame, and f.sprite still
   * holds that same value — Arcade only syncs sprites to bodies afterwards,
   * in postupdate — so the two agree to the pixel. Outside update() the
   * container is the more truthful of the two anyway.
   */
  private figurePoint(f: Fighter, lx: number, ly: number): { x: number; y: number } {
    const c = f.fig.container;
    const cs = Math.cos(c.rotation);
    const sn = Math.sin(c.rotation);
    const ux = lx * c.scaleX;
    const uy = ly * c.scaleY;
    return { x: c.x + ux * cs - uy * sn, y: c.y + ux * sn + uy * cs };
  }

  /**
   * Cut the drawn barrel off where it enters solid rock, and bring the
   * muzzle back to meet the cut.
   *
   * A rat hugging a ledge holds most of a rifle inside it. The gun is drawn
   * at depth 5 and the masonry at depth 2, so the barrel was painted OVER
   * the wall and stuck out the far side of it — which reads, correctly, as a
   * rat able to shoot through cover. It never could: every round is swept
   * from the body's centre and dies against the first wall on the way out.
   * The picture was the thing that lied, and a picture that lies about
   * whether cover works is worth as much as cover that does not.
   *
   * Cropping rather than repositioning, because the pose is right — the rat
   * really is holding the gun there. Only the part of it that is inside the
   * rock should not be visible, and the crop is in texture space, so the cut
   * lands on the barrel wherever the arm happens to be pointing.
   *
   * The muzzle follows the same fraction, so the round leaves the end of the
   * barrel you can still see rather than a point inside the wall.
   */
  private clipBarrel(f: Fighter, armRot: number) {
    const art = ITEM_ART[f.weaponIndex] ?? ITEM_ART[0];
    const reach = armMuzzle(f.weaponIndex) ?? 32;
    // The same lift the muzzle uses, bore included, so the line tested here
    // is the line the round travels rather than one a few pixels under it.
    // Without the bore term the cut is measured along the middle of the
    // sprite while the shot leaves above it, and a barrel laid along the top
    // face of a ledge tests clear while the bullet starts inside the stone.
    const lift = (art.lift ?? 0) + (this.boreLifts[f.weaponIndex] ?? 0);
    const at = (d: number) =>
      this.figurePoint(
        f,
        f.fig.arm.x + Math.cos(armRot) * d + Math.sin(armRot) * lift,
        f.fig.arm.y + Math.sin(armRot) * d - Math.cos(armRot) * lift,
      );
    const paw = at(holdOf(f.weaponIndex));
    const tip = at(reach);
    // rayHit answers null when the segment STARTS inside a solid, so a paw
    // that is itself in the rock leaves the gun alone rather than collapsing
    // it to nothing.
    const hit = this.rayHit(paw.x, paw.y, tip.x, tip.y);
    const full = Math.hypot(tip.x - paw.x, tip.y - paw.y);
    f.gunClip =
      hit && full > 0.5
        ? Phaser.Math.Clamp(Math.hypot(hit.x - paw.x, hit.y - paw.y) / full, 0, 1)
        : 1;

    const g = f.fig.gun;
    if (f.gunClip >= 0.999) {
      if (g.isCropped) g.setCrop();
      return;
    }
    // Every weapon is baked muzzle-along-+x with the paw at `grip`, so the
    // barrel is everything to the right of the grip and the cut is a single
    // fraction along it. The crop is applied before the transform, which is
    // why it survives the mirror, the arm's rotation and the container's.
    const src = g.texture.getSourceImage();
    const gx = art.grip * src.width;
    g.setCrop(0, 0, gx + (src.width - gx) * f.gunClip, src.height);
  }

  private muzzle(f: Fighter): { x: number; y: number; angle: number } {
    const arm = f.fig.arm;
    // Only as far as the barrel you can actually see. See clipBarrel.
    const hold = holdOf(f.weaponIndex);
    const len = hold + ((armMuzzle(f.weaponIndex) ?? 32) - hold) * f.gunClip;
    // Carried on the shoulder, the launcher's muzzle is on the shoulder too.
    // The same offset updateFigure draws — a rocket that left the fist while
    // the tube was visibly six units above it would be the muzzle drifting off
    // the barrel again, in the one weapon where you can see the barrel best.
    //
    // Plus the barrel line itself. `lift` moves the PICTURE; the bore offset
    // moves only the shot, from the centre of the sprite's box up onto the
    // barrel the picture already draws. updateFigure deliberately does not add
    // it — the gun is held where it is held, and the round leaves the muzzle.
    const lift = (ITEM_ART[f.weaponIndex]?.lift ?? 0) + (this.boreLifts[f.weaponIndex] ?? 0);
    // The posed angle and the posed shoulder, both read off the figure rather
    // than recomputed. A swing moves both, and a second copy of the sum drifts
    // from the first the moment either one grows a special case.
    const local = f.armRot;
    const px = arm.x + Math.cos(local) * len + Math.sin(local) * lift;
    const py = arm.y + Math.sin(local) * len - Math.cos(local) * lift;
    // The direction goes through the same transform as the position, rather
    // than being mirrored by hand. A container that is rotated turns the
    // barrel as well as moving it, and one that is squashed turns it by a
    // different amount again — two points a unit apart along the bore settle
    // both of those without a single special case for facing.
    const m = this.figurePoint(f, px, py);
    const o = this.figurePoint(f, px + Math.cos(local), py + Math.sin(local));
    return { x: m.x, y: m.y, angle: Math.atan2(o.y - m.y, o.x - m.x) };
  }

  private updateWeapon(f: Fighter, time: number) {
    // Runs after the final shot's network event, even if fire was released.
    // Also covers returning to an empty slot after cancelling a reload.
    const held = f.weaponIndex;
    if (!f.puppet && !f.reloading && !f.dead && f.mags[held] === 0 && f.reserves[held] > 0) {
      this.startReload(f, time);
    }
    if (f.reloading && time >= f.reloadEndsAt) {
      f.reloading = false;
      const i = f.weaponIndex;
      const need = WEAPONS[i].magazine - f.mags[i];
      const drawn = Math.min(need, f.reserves[i]);
      f.mags[i] += drawn;
      f.reserves[i] -= drawn;
    }
  }

  /** Begin a reload if there's reserve ammo and the clip isn't already full. */
  private startReload(f: Fighter, time: number, fromWire = false) {
    const i = f.weaponIndex;
    if (isMelee(i)) return; // nothing to load
    if (f.reloading || f.reserves[i] <= 0 || f.mags[i] >= WEAPONS[i].magazine) return;
    if (this.net && !fromWire && !f.puppet) this.net.sendEvent({ k: "reload", s: f.slot });
    f.reloading = true;
    f.reloadEndsAt = time + WEAPONS[i].reload * 1000;
    if (f.isPlayer || this.inView(f.sprite.x, f.sprite.y)) sfx.event("weapon.reload", f.sprite.x);
  }

  private tryFire(f: Fighter, time: number) {
    if (f.reloading || time < f.nextFireAt) return;
    const w = WEAPONS[f.weaponIndex];

    // The input adapters route the blade's primary attack to wantMelee;
    // firing a gun is a separate path. Touch's slash pad retains its hold
    // behavior, while mouse/controller send one strike per press.
    if (isMelee(f.weaponIndex)) {
      if (f.isPlayer && time >= f.nextFireAt) {
        f.nextFireAt = time + 900;
        if (!this.saidBlade) {
          this.saidBlade = true;
          this.tip("Use your attack control to slash");
        }
      }
      return;
    }

    if (f.mags[f.weaponIndex] <= 0) {
      // empty clip: reload if we have reserve, else a dry click
      if (f.reserves[f.weaponIndex] > 0) this.startReload(f, time);
      else if (f.isPlayer && time >= f.nextFireAt) {
        f.nextFireAt = time + 400;
        sfx.event("weapon.dryfire", f.sprite.x);
      }
      return;
    }
    f.mags[f.weaponIndex]--;
    f.nextFireAt = time + 1000 / w.fireRate;
    // Every pellet is a projectile that can hit or miss, so a shotgun's shot is
    // six of them. Counting the pull instead would let a shotgun report six
    // hits from one shot and read as an aimbot.
    if (f.isPlayer) this.shotsFired += w.pellets;
    // The rat is thrown by its own gun. A sniper rocks the whole body; an SMG
    // barely registers, which is what makes the two read differently at range.
    //
    // Weighted onto the weapon's own recoil rather than a flat 0.45 that every
    // gun paid. With the flat term dominating, an SMG and a bazooka saturated
    // the kick equally and the stat did nothing; now the SMG settles around
    // 0.4 under sustained fire and the launcher spikes to full on every shot.
    // This matters more than it used to: the shot leaves the barrel where the
    // barrel actually is, so the kick genuinely disturbs the next round.
    // Posed NOW, before the muzzle is read. The controller has just moved the
    // aim and the facing, and physics has already moved the body, but the
    // figure was last posed a frame ago, so the round used to leave the gun
    // where it had been: under a rat flying up, behind a rat falling, along the
    // stick's previous angle after a flick. updateFigure poses it again later
    // this frame from the same state, so this changes nothing on screen except
    // where the round starts: at the tip of the barrel as it is drawn.
    const swinging = f.swingMs > 0 && time - f.swingAt < f.swingMs;
    if (!swinging) {
      this.placeFigure(f);
      this.poseArm(f, this.armAngle(f));
    }
    const mz = this.muzzle(f);
    const base = mz.angle;
    // Every pellet's direction is decided here, once, so the rat's own screen
    // and everyone else's draw the same shot.
    const angles: number[] = [];
    for (let p = 0; p < (w.splashRadius ? 1 : w.pellets); p++) angles.push(base + (Math.random() - 0.5) * w.spread * 2);
    // Where the SWEEP starts, which is not where the round is drawn. The muzzle
    // of a rat standing flush against a ledge is inside the ledge, and a
    // segment that starts inside geometry has nothing to be stopped by — so a
    // shot taken with the barrel clipped into a wall went straight through it.
    // Swept from the body instead, the wall is between the two points and the
    // round dies in it, which is what firing into a wall should do.
    const bc = (f.sprite.body as Phaser.Physics.Arcade.Body).center;
    f.kick = Math.min(1, f.kick + 0.12 + w.recoil * 0.85);
    const shot = ++this.shotSeq;
    if (this.net) {
      this.net.sendEvent({
        k: "fire",
        s: f.slot,
        w: f.weaponIndex,
        x: Math.round(mz.x),
        y: Math.round(mz.y),
        a: angles.map((a) => +a.toFixed(3)),
        px: Math.round(bc.x),
        py: Math.round(bc.y),
        id: shot,
      });
    }
    if (f.isPlayer && !this.net && this.decoys && this.aimReview?.lastField !== this.decoys.since &&
        aimedAtDecoy(this.decoys, mz, base, w.range,
          () => this.fighters.filter(o => o !== f && targetable(o)).map(o => o.sprite))) {
      this.aimReview = recordAim(this.aimReview, this.decoys, performance.now()) ?? this.aimReview;
    }
    this.spawnShots(f, w, mz.x, mz.y, angles, bc.x, bc.y, shot);
    this.fireSound(f, w);
  }

  /**
   * The rounds themselves, from a muzzle, along given angles. Called for the
   * rat's own shot and, in a room, for everyone else's as the wire reports
   * them — the same projectiles, drawn the same, swept the same; only
   * `damage` knows whose they were.
   */
  private spawnShots(
    f: Fighter,
    w: (typeof WEAPONS)[number],
    mx0: number,
    my0: number,
    angles: number[],
    bcx: number,
    bcy: number,
    shot = 0,
  ) {
    const color = f.isPlayer ? 0xf0cd6e : 0xff6a6a;
    const wi = WEAPONS.indexOf(w);
    const life = Math.min(1800, (w.range / w.bulletSpeed) * 1000);
    const mz = { x: mx0, y: my0 };
    const bc = { x: bcx, y: bcy };

    // A rocket is under thrust, so it flies where it is pointed. Arcing belongs
    // to the grenade, which is thrown.
    if (w.splashRadius) {
      const ang = angles[0];
      const mx = mz.x;
      const my = mz.y;
      // The owner's own warhead art, at the rig's scale so a rocket in flight is
      // the same size as the one that was sitting in the launcher a moment ago.
      const rk = this.rockets.create(mx, my, "it_missile") as Phaser.Physics.Arcade.Image;
      rk.setDepth(6).setRotation(ang).setScale(1 / FIGURE_SS);
      rk.setData("owner", f.idx);
      rk.setData("shot", shot);
      rk.setData("w", wi);
      rk.setData("dmg", w.damage);
      rk.setData("splashDamage", w.splashDamage ?? w.damage);
      rk.setData("splashRadius", w.splashRadius);
      rk.setData("px", bc.x);
      rk.setData("py", bc.y);
      const body = rk.body as Phaser.Physics.Arcade.Body;
      body.setSize(16, 10);
      body.setAllowGravity(false);
      this.physics.velocityFromRotation(ang, w.bulletSpeed, body.velocity);
      rk.setData("trail", this.time.addEvent({
        delay: 28,
        loop: true,
        callback: () => {
          if (!rk.active) return;
          this.smoke.explode(1, rk.x, rk.y);
        },
      }));
      this.muzzleFlash(mx, my, 0xff9a4a, ang, w.kind);
      this.time.delayedCall(4000, () => rk.active && this.explodeRocket(rk));
      return;
    }

    // roundsPerFire: one projectile for most guns, a pellet cone for shotguns
    for (let p = 0; p < angles.length; p++) {
      const ang = angles[p];
      // Every pellet leaves the same hole in the end of the barrel; only the
      // direction is scattered. Spreading the origin too put half a shotgun's
      // cone inside the rat holding it.
      const muzzleX = mz.x;
      const muzzleY = mz.y;
      const bullet = this.bullets.create(muzzleX, muzzleY, "bullet") as Phaser.Physics.Arcade.Image;
      bullet.setTint(color).setBlendMode(ADD).setDepth(6);
      bullet.setRotation(ang);
      bullet.setData("visualKind", w.kind);
      bullet.setData("owner", f.idx);
      bullet.setData("shot", shot);
      bullet.setData("w", wi);
      bullet.setData("dmg", w.damage);
      bullet.setData("px", bc.x);
      bullet.setData("py", bc.y);
      this.physics.velocityFromRotation(ang, w.bulletSpeed, (bullet.body as Phaser.Physics.Arcade.Body).velocity);
      this.time.delayedCall(life, () => bullet.active && bullet.destroy());
      if (p === 0 || Math.random() < 0.5) this.muzzleFlash(muzzleX, muzzleY, color, ang, w.kind);
    }
  }

  /** The report, plus the camera kick that only the shooter feels. */
  private fireSound(f: Fighter, w: (typeof WEAPONS)[number]) {
    const ev = `weapon.${w.kind.toLowerCase()}` as
      | "weapon.pistol"
      | "weapon.smg"
      | "weapon.rifle"
      | "weapon.shotgun"
      | "weapon.sniper"
      | "weapon.rocket";
    if (f.isPlayer) {
      // No range gate on your own gun — you always hear yourself fire.
      // No camera kick. Recoil is in the rat — the gun climbs, the body rocks
      // back, the legs brace — and it is not in the room. A view that jolts on
      // every round of a ten-per-second SMG is not weight, it is the picture
      // shaking while you are trying to aim at something inside it, and it is
      // the single biggest thing standing between this game and reading as
      // smooth. The camera now belongs to the player and moves for exactly one
      // thing: a blast that caught them. See blast().
      sfx.event(ev, f.sprite.x, f.sprite.y);
    } else {
      // Off screen, range is the gate: gating on "is it on screen" alone missed
      // the rat shooting at you from just off the edge, the one shot you most
      // need to hear, while no gate at all made a fifty-rat match a wall of
      // gunfire. On screen, every shot is heard, quieter with distance: a rat
      // seen firing in silence read as a bug (owner, 2026-10-07, on a desktop
      // browser, whose view holds more than a pistol's reach).
      sfx.event(ev, f.sprite.x, f.sprite.y, this.inView(f.sprite.x, f.sprite.y) ? undefined : w.range);
    }
  }

  private impact(x: number, y: number, kind: string) {
    if (!this.inView(x, y)) return;
    // Reuse the existing emitter: heavy rounds have a wider burst without
    // allocating a tween or display object for every automatic-weapon hit.
    const count = kind === "SNIPER" ? 9 : kind === "SHOTGUN" ? 7 : kind === "SMG" ? 2 : 4;
    this.sparks.explode(prefersReducedMotion() ? 2 : count, x, y);
  }

  private makeMuzzleFlare() {
    if (this.textures.exists("muzzle_flare")) return;
    const g = this.make.graphics({ x: 0, y: 0 });
    g.fillStyle(0xffffff, 1);
    g.fillPoints([{x:0,y:8},{x:12,y:1},{x:10,y:6},{x:32,y:8},{x:10,y:10},{x:12,y:15}], true);
    g.generateTexture("muzzle_flare", 32, 16);
    g.destroy();
  }

  private muzzleFlash(x: number, y: number, color: number, angle: number, kind: string) {
    const width = kind === "SNIPER" ? 1.3 : kind === "SHOTGUN" ? 1 : kind === "SMG" ? .5 : .7;
    const flash = this.add.image(x, y, "muzzle_flare").setOrigin(0, .5)
      .setTint(color).setBlendMode(ADD).setDepth(7).setRotation(angle).setScale(width, kind === "SHOTGUN" ? .85 : .4);
    this.tweens.add({ targets: flash, alpha: 0, duration: kind === "SMG" ? 55 : 85, onComplete: () => flash.destroy() });
  }

  private drawShotTrails() {
    // One batched drawing, no extra bodies or per-round tweens. Body centres are
    // current during update; sprite transforms can still describe the last frame.
    this.shotTrails.clear();
    for (const child of this.bullets.getChildren()) {
      const bullet = child as Phaser.Physics.Arcade.Image;
      if (!bullet.active || !bullet.body) continue;
      const body = bullet.body as Phaser.Physics.Arcade.Body;
      const kind = bullet.getData("visualKind") as string;
      const length = kind === "SNIPER" ? 34 : kind === "RIFLE" ? 18 : kind === "SMG" ? 7 : 11;
      const angle = Math.atan2(body.velocity.y, body.velocity.x);
      const color = bullet.getData("owner") === 0 ? 0xf0cd6e : 0xff6a6a;
      this.shotTrails.lineStyle(kind === "SHOTGUN" ? 1 : 1.6, color, .55);
      this.shotTrails.lineBetween(body.center.x, body.center.y, body.center.x - Math.cos(angle) * length, body.center.y - Math.sin(angle) * length);
    }
  }

  /**
   * A strike with the equipped cutlass. Guns never swing as melee weapons.
   * Damage uses the blade's own `meleeDamage`.
   *
   * It also has to be in FRONT of you now. A radial test hit rats standing
   * behind the swinging rat and rats directly overhead, which is how a knife
   * ended up being the most reliable weapon in a crowd.
   */
  private melee(f: Fighter, time: number, fromWire = false, id?: number) {
    if (!isMelee(f.weaponIndex)) return;
    // A swing from the wire was already paced by the rat that made it, and two
    // taps the network delivers together are still two slashes.
    if (!fromWire && time < f.nextMeleeAt) return;
    const shot = fromWire ? (id ?? 0) : ++this.shotSeq;
    if (this.net && !fromWire && !f.puppet) this.net.sendEvent({ k: "melee", s: f.slot, id: shot });
    // The cutlass keeps its existing tempo for players and bots.
    const cd = 1000 / WEAPONS[f.weaponIndex].fireRate;
    f.nextMeleeAt = time + cd;

    // The swing itself. Not a jab: the arm goes up past the forehead, then the
    // whole thing comes down through the enemy to the rat's own belly, carrying
    // the cutlass in its fist.
    // {@link updateFigure} draws the arc, because the arm is repositioned from
    // the aim every single frame and a tween on it would simply be overwritten.
    f.swingAt = time;
    // The arc is nearly twice as long as it was and takes little more than
    // half as long to travel, which is the owner's "very fast in swinging".
    // The cadence between strikes is controlled separately from the animation.
    // What changed is the whip: 170ms of arm rather than 300, so the blade snaps
    // through and then waits, instead of drifting through and arriving late.
    // Then 110ms (owner, 2026-11-03: "when I tap it, the striking movement
    // should be fast ... very sharp", the slash every 0.6s unchanged).
    f.swingMs = Math.min(110, cd * 0.9);

    if (f.isPlayer) this.swingsTaken++;
    if (f.isPlayer || this.inView(f.sprite.x, f.sprite.y)) sfx.event("weapon.melee", f.sprite.x);

    // The blow lands part-way down the arc rather than on the button. Damage on
    // the press killed rats before the arm had left the aim pose, which reads
    // as the strike happening after the death rather than causing it.
    // On the cubed arc the blade crosses the aim line (SWING_UP 2.0 of its 3.5
    // radians) at 85% of the swing: about 94 ms after the tap, as before.
    this.time.delayedCall(f.swingMs * 0.85, () => this.meleeHit(f, shot));
  }

  /**
   * The moment the arc passes through the rat in front. One rat per slash, the
   * nearest (owner, 2026-09-30: a slash used to cut down every rat within
   * reach, so a crowd fell to a single swing). The room enforces it too.
   */
  private meleeHit(f: Fighter, shot: number) {
    if (f.dead || this.ended) return;
    const dmg = meleeDamageOf(f.weaponIndex);
    const reach = meleeReach(f.weaponIndex) + 24;
    let target: Fighter | null = null;
    let nearest = Infinity;
    for (const o of this.fighters) {
      if (o.idx === f.idx || !targetable(o)) continue;
      const dx = o.sprite.x - f.sprite.x;
      const dy = o.sprite.y - f.sprite.y;
      if (Math.hypot(dx, dy) > reach) continue;
      if (dx * f.facing < -14) continue; // behind the swing
      // And not through a wall. Every other way of hurting somebody in this
      // game is swept against the level first; melee was the one that was not,
      // so a rat could stand on its side of a 36px cistern wall and cut down
      // whoever was on the other side of it. The blade is short enough that
      // this almost never fires, which is why it went unnoticed.
      if (this.rayHit(f.sprite.x, f.sprite.y - 12, o.sprite.x, o.sprite.y - 12)) continue;
      const dist = Math.hypot(dx, dy);
      if (dist < nearest) {
        nearest = dist;
        target = o;
      }
    }
    if (target) this.damage(target, dmg, f, false, { k: "m", e: shot, w: f.weaponIndex });
  }

  /**
   * Where a grenade leaves the rat's hand. Off the shoulder rather than the
   * muzzle — the throwing arm is not the one holding the gun.
   */
  private throwOrigin(f: Fighter, vx: number): { x: number; y: number } {
    const facing = vx === 0 ? f.facing : vx > 0 ? 1 : -1;
    return { x: f.sprite.x + facing * 8, y: f.sprite.y - 15 };
  }

  /**
   * The velocity a throw would leave with, given whatever the player is doing
   * with the throw control right now.
   *
   * One function, called by both the preview and the throw itself, so the
   * dashed line cannot promise an arc the grenade does not then fly. Dragging
   * sets direction and distance together: the further out, the harder the
   * throw, between NADE_SPEED_MIN and NADE_SPEED_MAX. A tap that never drags
   * falls back to the aim direction at NADE_TAP_POWER — the old button
   * behaviour, kept so a panic throw is still one press.
   */
  private throwVector(f: Fighter, released = false): { vx: number; vy: number } {
    // Dragged, the direction is the drag. Tapped — or held without moving —
    // it is the rat's own aim, which off the aim stick is simply its facing.
    // Anything else and the throw disagrees with the rat making it.
    const release = f.isPlayer && released ? arenaInput.nadeRelease : null;
    const aiming = f.isPlayer && !released && arenaInput.nadeAiming && arenaInput.nadeDragging;
    let dx = release ? release.x : aiming ? arenaInput.nadeX : f.aimX;
    let dy = release ? release.y : aiming ? arenaInput.nadeY : f.aimY;
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;
    const power = Phaser.Math.Clamp(release ? release.power : aiming ? arenaInput.nadePower : NADE_TAP_POWER, 0, 1);
    const speed = NADE_SPEED_MIN + (NADE_SPEED_MAX - NADE_SPEED_MIN) * power;
    // The lift is part of throwing, not part of aiming: a rat lobs, it does not
    // bowl. Scaled by power so a gentle drop at your own feet stays at your
    // feet instead of sailing over your head.
    return { vx: dx * speed, vy: dy * speed - 150 * (0.45 + 0.55 * power) };
  }

  /**
   * Walk the throw forward under the same gravity the grenade will feel and
   * draw it as a dashed line, ending in the blast circle.
   *
   * Dashes rather than a solid line because a solid one reads as a wall or a
   * beam; a broken line reads as a prediction.
   *
   * It predicts the WHOLE flight, not the first contact. The walk used to stop
   * dead against the first thing it touched and draw the blast circle there,
   * which is a promise the grenade never kept: the casing bounces at 0.52, is
   * dragged along the ground, and does not go off for {@link GRENADE_FUSE_MS}
   * after it leaves the hand. So a throw down a corridor was drawn detonating
   * at the first wall and actually detonated ten feet further on, around the
   * corner, which is exactly the "the line is not accurate" the owner is
   * describing. Every term below — gravity, the linear drag, the bounce, the
   * fuse — is read from the same place the thrown object gets it.
   */
  private drawThrowArc(f: Fighter) {
    const g = this.nadeGuide;
    g.clear().setVisible(true);

    if (f.dead || f.grenades <= 0) {
      // Out of grenades: show the control is live but the throw is not.
      g.setVisible(false);
      return;
    }

    const { vx, vy } = this.throwVector(f);
    const pts = this.nadePath(this.throwOrigin(f, vx), vx, vy);

    // Dash on, dash off, in pairs of segments. Brightness rises with power so
    // the control reads even when the arc runs off the edge of the screen.
    const power = Phaser.Math.Clamp(arenaInput.nadePower, 0, 1);
    const colour = Phaser.Display.Color.Interpolate.ColorWithColor(
      new Phaser.Display.Color(0xd8, 0xad, 0x4e),
      new Phaser.Display.Color(0xff, 0x6a, 0x3a),
      100,
      Math.round(power * 100),
    );
    const tint = Phaser.Display.Color.GetColor(colour.r, colour.g, colour.b);
    g.lineStyle(2.5, tint, 0.9);
    for (let i = 0; i + 1 < pts.length; i++) {
      if (Math.floor(i / 4) % 2) continue; // the gaps
      g.beginPath();
      g.moveTo(pts[i].x, pts[i].y);
      g.lineTo(pts[i + 1].x, pts[i + 1].y);
      g.strokePath();
    }

    // Where it lands, and what that costs anyone standing there.
    const end = pts[pts.length - 1];
    g.lineStyle(2, tint, 0.75);
    g.strokeCircle(end.x, end.y, GRENADE_RADIUS);
    // The gas ring inside the blast ring. A throw that lands where you aimed it
    // still costs you the ground you are standing on if you aimed it at your
    // own feet, and this is the only warning of that you get before you let go.
    g.lineStyle(1.5, 0xd8221c, 0.85);
    g.strokeCircle(end.x, end.y, GAS_RADIUS);
    g.lineStyle(2, 0xff8a3a, 0.9);
    g.fillStyle(tint, 0.1);
    g.fillCircle(end.x, end.y, GRENADE_RADIUS);
    g.lineStyle(2, 0xffffff, 0.85);
    g.strokeCircle(end.x, end.y, 5);
  }

  /**
   * Where a grenade thrown from `o` at (vx, vy) travels until its fuse runs
   * out, the last point being where it goes off. Shared by the aiming line
   * and the bots' throws (lobAt), so neither promises an arc the grenade
   * does not fly.
   */
  private nadePath(o: { x: number; y: number }, vx: number, vy: number): { x: number; y: number }[] {
    const gravity = this.physics.world.gravity.y;
    const step = 1 / 60;
    const steps = Math.ceil(GRENADE_FUSE_MS / 1000 / step);
    // The casing, exactly as throwGrenade builds it.
    const R = 6;
    const DRAG = 56;
    const BOUNCE = 0.52;
    // Static bodies only: the level, not the other rats. A rat is a thing that
    // moves out of the way in the time it takes the grenade to get there, and
    // drawing a bounce off one would be a worse prediction than ignoring it.
    // And of those, the platforms alone: they are all a live grenade collides
    // with. A pickup is a static body too, and the line used to bounce off
    // pickups the grenade then flew straight through (review 2026-10-08).
    //
    // Asked as overlapRect asks its tree (edges touching count), without the
    // arrays it makes on every call: this runs up to 192 times a frame while
    // a grenade is aimed (review, 2026-10-19).
    const rects = (this.platformRects ??= [...this.platformSet].map((go) => {
      const b = (go as Phaser.Physics.Arcade.Sprite).body as Phaser.Physics.Arcade.StaticBody;
      return { l: b.left, t: b.top, r: b.right, b: b.bottom };
    }));
    const solid = (px: number, py: number) => {
      const x0 = px - R, y0 = py - R, x1 = px + R, y1 = py + R;
      for (const q of rects) if (x0 <= q.r && y0 <= q.b && x1 >= q.l && y1 >= q.t) return true;
      return false;
    };

    let x = o.x;
    let y = o.y;
    let sx = vx;
    let sy = vy;
    const pts: { x: number; y: number }[] = [{ x, y }];
    for (let i = 0; i < steps; i++) {
      sy += gravity * step;
      // Arcade's linear drag: a fixed bite out of the speed each step, never
      // taken past zero. This is the term that makes a grenade stop rolling.
      const d = DRAG * step;
      sx = sx > d ? sx - d : sx < -d ? sx + d : 0;
      // Resolved per axis, which is how the body itself is separated: that is
      // what makes a grenade skid along a floor instead of stopping on it.
      const nx = x + sx * step;
      const ny = y + sy * step;
      if (solid(nx, y)) sx = -sx * BOUNCE;
      else x = nx;
      if (solid(x, ny)) sy = -sy * BOUNCE;
      else y = ny;
      pts.push({ x, y });
      if (x < 0 || x > this.worldW || y > this.worldH) break;
    }
    return pts;
  }

  private throwGrenade(f: Fighter, time: number, vx?: number, vy?: number, fromWire = false, id?: number, from?: { x: number; y: number }) {
    if (!fromWire && (f.grenades <= 0 || time < f.nextNadeAt)) return;
    if (!fromWire) f.grenades--;
    f.nextNadeAt = time + 800;
    // Rounded once, here, and thrown with the same numbers that go on the
    // wire, so every screen flies the identical arc.
    const raw = vx === undefined || vy === undefined ? this.throwVector(f) : { vx, vy };
    const v = { vx: Math.round(raw.vx), vy: Math.round(raw.vy) };
    if (v.vx !== 0) f.facing = v.vx > 0 ? 1 : -1;
    // Another game's throw leaves from where it was thrown, as it says: from
    // this copy of the thrower, a frame or two behind, it bounced and burst
    // somewhere else near a ledge (review, 2026-10-12).
    const at = from && Number.isFinite(from.x) && Number.isFinite(from.y) ? from : this.throwOrigin(f, v.vx);
    const o = { x: Math.round(at.x), y: Math.round(at.y) };
    const shot = fromWire ? (id ?? 0) : ++this.shotSeq;
    if (this.net && !fromWire && !f.puppet) {
      this.net.sendEvent({ k: "nade", s: f.slot, x: o.x, y: o.y, vx: v.vx, vy: v.vy, id: shot });
    }
    const nade = this.nades.create(o.x, o.y, "nade") as Phaser.Physics.Arcade.Image;
    nade.setDepth(6).setData("owner", f.idx).setData("shot", shot);
    // Bouncy enough to skip off a wall and rebound out of a corner, damped
    // enough to settle rather than rattle for the whole fuse.
    (nade.body as Phaser.Physics.Arcade.Body).setCircle(6).setBounce(0.52).setDrag(56, 0);
    nade.setVelocity(v.vx, v.vy);
    nade.setAngularVelocity(v.vx >= 0 ? 520 : -520);
    // The fuse, held where everything can read it. Longer than the 1.1s it was:
    // a grenade you cannot get away from is not a grenade, it is a delayed
    // hitscan, and 1.1s does not leave time to see one land and move.
    nade.setData("fuseAt", time + GRENADE_FUSE_MS);
    if (f.isPlayer) sfx.play("click");
    this.time.delayedCall(GRENADE_FUSE_MS, () => nade.active && this.explodeNade(nade));
  }

  /**
   * Live grenades: tick, swell, and shout at whoever is standing next to one.
   *
   * A fuse nobody can see is a coin flip. The casing strobes faster as the fuse
   * runs down, and once a grenade is close enough to actually hurt the player it
   * draws its blast circle on the floor and starts beeping — with a second ring
   * closing inward that reaches the rim exactly when it goes off. So "there is a
   * grenade at your feet, and this is how long you have" is something the game
   * tells you in time to use, rather than something you read on the results
   * board afterwards.
   */
  private updateNades(time: number) {
    const g = this.nadeWarn.clear();
    const me = this.fighters[0];
    let nearest = Infinity;
    for (const o of [...this.nades.getChildren()]) {
      const n = o as Phaser.Physics.Arcade.Image;
      if (!n.active) continue;
      const fuseAt = (n.getData("fuseAt") as number | undefined) ?? time;
      const left = Math.max(0, fuseAt - time);
      const urgency = 1 - left / GRENADE_FUSE_MS;
      const lit = Math.sin(time * (0.012 + urgency * 0.055)) > 0;
      n.setScale(1 + urgency * 0.35);
      n.setTint(lit ? 0xffdd88 : 0xffffff);

      if (me.dead) continue;
      const d = Phaser.Math.Distance.Between(n.x, n.y, me.sprite.x, me.sprite.y);
      if (d > GRENADE_RADIUS * 1.25) continue;
      // A wall between you and it is already the warning, and drawing a ring
      // through the floor would give away grenades you have no business seeing.
      if (!this.canSee(n.x, n.y, me.sprite.x, me.sprite.y)) continue;
      nearest = Math.min(nearest, left);
      g.lineStyle(3, 0xff5a3a, lit ? 0.8 : 0.35);
      g.strokeCircle(n.x, n.y, GRENADE_RADIUS);
      g.lineStyle(2, 0xffb46a, 0.55);
      g.strokeCircle(n.x, n.y, Math.max(2, GRENADE_RADIUS * (1 - urgency)));
    }
    this.nadeWarn.setVisible(nearest < Infinity);
    if (nearest < Infinity && time > this.nextNadeBeepAt) {
      // Faster beeps the less time is left, which is the whole message.
      this.nextNadeBeepAt = time + Math.max(90, nearest * 0.34);
      sfx.play("click");
    }
  }

  private explodeNade(nade: Phaser.Physics.Arcade.Image) {
    if (!nade.active) return;
    const owner = nade.getData("owner") as number;
    const shot = (nade.getData("shot") as number) ?? 0;
    const x = nade.x;
    const y = nade.y;
    nade.destroy();
    this.blast(x, y, owner, GRENADE_DAMAGE, GRENADE_RADIUS, 1, { k: "s", e: shot, w: -1 });
    this.spawnGas(x, y, owner, shot);
  }

  /**
   * Lay the cloud.
   *
   * Five soft puffs rather than one disc, offset and counter-rotating, so the
   * edge of the danger is ragged and reads as gas instead of as a hitbox. They
   * are tweened once on the way in and once on the way out and are otherwise
   * inert — see {@link GasCloud} for why that matters more than it looks.
   *
   * The cap is a frame-rate guarantee, not a rule about grenades. Forty rats
   * holding three each can put a hundred and twenty clouds in the room inside a
   * minute, and the oldest one is always the one nobody is fighting over.
   */
  private spawnGas(x: number, y: number, owner: number, shot = 0) {
    while (this.gas.length >= MAX_GAS_CLOUDS) this.clearGas(this.gas[0]);

    const now = this.time.now;
    const puffs: Phaser.GameObjects.Image[] = [];
    for (let i = 0; i < 5; i++) {
      const a = (i / 5) * Math.PI * 2 + Math.random();
      const d = i === 0 ? 0 : GAS_RADIUS * 0.42;
      const p = this.add
        .image(x + Math.cos(a) * d, y + Math.sin(a) * d * 0.7, "smoke")
        // Two reds rather than one: the cloud is lit unevenly, which is most of
        // what stops five circles reading as five circles.
        .setTint(i % 2 ? 0xd8221c : 0x8f1410)
        .setDepth(5)
        .setAlpha(0)
        .setScale(GAS_RADIUS / 30);
      this.tweens.add({
        targets: p,
        alpha: 0.42,
        scale: (GAS_RADIUS / 30) * 1.35,
        angle: Math.random() < 0.5 ? 120 : -120,
        duration: 420,
        ease: "Quad.easeOut",
      });
      // It thins out before it goes, so the last second of a cloud looks like
      // the last second of a cloud rather than a wall that blinks off.
      this.tweens.add({
        targets: p,
        alpha: 0,
        scale: (GAS_RADIUS / 30) * 1.6,
        delay: GAS_DURATION_MS - 1400,
        duration: 1400,
        ease: "Quad.easeIn",
      });
      puffs.push(p);
    }

    this.gas.push({ x, y, owner, until: now + GAS_DURATION_MS, nextBiteAt: now + GAS_TICK_MS, puffs, shot });
    if (this.inView(x, y)) sfx.event("gas", x, y);
  }

  private clearGas(cloud: GasCloud) {
    for (const p of cloud.puffs) {
      this.tweens.killTweensOf(p);
      p.destroy();
    }
    const at = this.gas.indexOf(cloud);
    if (at >= 0) this.gas.splice(at, 1);
  }

  /**
   * Who is standing in gas, and what it costs them.
   *
   * Cover counts, for the same reason it counts for a blast: without it a cloud
   * laid on a walkway kills the rat in the room below, through the floor, and
   * the only answer to a grenade is to not be on that half of the map. Three
   * samples up the body, and one of them seeing the cloud's heart is enough —
   * gas fills a space, so being partly behind something is not being out of it.
   */
  private updateGas(time: number) {
    for (let i = this.gas.length - 1; i >= 0; i--) {
      const c = this.gas[i];
      if (time >= c.until) {
        this.clearGas(c);
        continue;
      }
      if (time < c.nextBiteAt) continue;
      c.nextBiteAt = time + GAS_TICK_MS;
      const bite = (GAS_DPS * GAS_TICK_MS) / 1000;
      for (const f of this.fighters) {
        if (!targetable(f)) continue;
        const dx = f.sprite.x - c.x;
        const dy = f.sprite.y - c.y;
        if (dx * dx + dy * dy >= GAS_RADIUS * GAS_RADIUS) continue;
        if (
          !this.canSee(c.x, c.y, f.sprite.x, f.sprite.y) &&
          !this.canSee(c.x, c.y, f.sprite.x, f.sprite.y - 14) &&
          !this.canSee(c.x, c.y, f.sprite.x, f.sprite.y + 14)
        )
          continue;
        this.damage(f, bite, this.fighters[c.owner], true, { k: "g", e: c.shot, w: -1 });
      }
    }
  }

  private explodeRocket(rocket: Phaser.Physics.Arcade.Image) {
    if (!rocket.active) return;
    const owner = rocket.getData("owner") as number;
    const dmg = rocket.getData("splashDamage") as number;
    const radius = rocket.getData("splashRadius") as number;
    const x = rocket.x;
    const y = rocket.y;
    const src: HitSource = { k: "s", e: (rocket.getData("shot") as number) ?? 0, w: (rocket.getData("w") as number) ?? -1 };
    (rocket.getData("trail") as Phaser.Time.TimerEvent | undefined)?.remove();
    rocket.destroy();
    this.blast(x, y, owner, dmg, radius, 1.5, src);
  }

  /**
   * One blast, shared by the grenade and the rocket. Damage falls off linearly
   * to nothing at the rim, so standing at the edge of a rocket is survivable
   * and standing on top of one is not.
   */
  private blast(x: number, y: number, owner: number, damage: number, radius: number, scale = 1, src?: HitSource) {
    this.sparks.explode(Math.round(24 * scale), x, y);
    this.smoke.explode(Math.round(10 * scale), x, y);
    const ring = this.add
      .image(x, y, "glow")
      .setTint(0xff8a3a)
      .setBlendMode(ADD)
      .setDepth(7)
      .setScale(0.5 * scale);
    this.tweens.add({
      targets: ring,
      scale: 2.2 * scale,
      alpha: 0,
      duration: 360,
      onComplete: () => ring.destroy(),
    });
    if (this.inView(x, y)) sfx.event("explode", x);
    // The one thing left in the game that moves the camera: a warhead that went
    // off close enough to touch the rat being played. Not "an explosion I can
    // see" — with forty rats and a launcher among them, that was most seconds
    // of a match. Scaled by how near it landed, so a rocket at your feet throws
    // the room and one at the rim of its own blast only nudges it.
    const me = this.fighters[0];
    if (me && !me.dead) {
      const d = Phaser.Math.Distance.Between(x, y, me.sprite.x, me.sprite.y);
      if (d < radius) this.shake(0.003 + 0.009 * scale * (1 - d / radius), 220);
    }
    for (const o of this.fighters) {
      if (!targetable(o)) continue;
      const d = Phaser.Math.Distance.Between(x, y, o.sprite.x, o.sprite.y);
      if (d >= radius) continue;
      // Cover. A blast used to be pure distance, so a grenade on the far side of
      // a wall killed you through it and there was no reason to ever break line
      // of sight — the only viable play was to keep moving in the open. Three
      // samples up the body rather than one point, so the damage degrades as you
      // take cover instead of switching off the instant your centre is hidden:
      // leaning out of a doorway costs you, and being fully behind the wall does
      // not.
      const sx = o.sprite.x;
      const sy = o.sprite.y;
      let seen = 0;
      for (const oy of [-14, 0, 14]) if (this.canSee(x, y, sx, sy + oy)) seen++;
      if (seen === 0) continue;
      const exposure = seen / 3;
      const dealt = Math.round(damage * (1 - d / radius) * exposure);
      if (dealt > 0) this.damage(o, dealt, this.fighters[owner], false, src);
    }
  }

  /**
   * Next weapon in the rat's own arsenal.
   *
   * Cycles what this fighter owns, not the whole table. A rat that owns only the
   * free pistol has nothing to switch to, so the button does nothing rather than
   * quietly handing out a bazooka — which is what it used to do.
   */
  private switchWeapon(f: Fighter) {
    if (f.arsenal.length < 2) {
      if (f.isPlayer) {
        sfx.event("weapon.dryfire", f.sprite.x);
        this.tip("Choose a backup in Profile before your next match");
      }
      return;
    }
    const at = Math.max(0, f.arsenal.indexOf(f.weaponIndex));
    f.weaponIndex = f.arsenal[(at + 1) % f.arsenal.length];
    f.reloading = false;
    this.dressGun(f);
    if (this.net && !f.puppet) this.net.sendEvent({ k: "switch", s: f.slot, w: f.weaponIndex });
    if (f.isPlayer) sfx.play("click");
  }

  /**
   * Put the right weapon in the rat's hand.
   *
   * Origin and scale move with the texture because every gun is a different
   * length and grips at a different point along itself — a launcher held at the
   * balance point and a pistol held at the butt are the same operation, with
   * different numbers, and reading both off the art table is what keeps the
   * muzzle where {@link armMuzzle} says it is.
   */
  private dressGun(f: Fighter) {
    const art = ITEM_ART[f.weaponIndex] ?? ITEM_ART[0];
    const src = this.textures.get(art.key).getSourceImage();
    f.fig.gun
      .setTexture(art.key)
      .setOrigin(art.grip, art.hang ?? 0.5)
      .setScale(art.len / (src.width || art.len));
  }

  /**
   * `dot` marks damage that arrives as a rate rather than as an event — gas,
   * today. It still kills, and the kill still belongs to whoever laid it, but
   * it does not flinch the rat, whiten it, shake the camera or crack a hit
   * sound four times a second. A body reacting to being shot eight times in two
   * seconds is not the same picture as a body walking through a cloud, and the
   * ordinary feedback at that repetition rate reads as a bug rather than as
   * damage.
   */
  private damage(victim: Fighter, dmg: number, attacker?: Fighter, dot = false, src?: HitSource) {
    // Damage that is not a number is a bug somewhere upstream, and it is a bug
    // that hides: NaN is never less than or equal to zero, so a rat whose health
    // has been poisoned by one cannot die again for the rest of the match. It
    // reads in play as an invulnerable opponent, which is the last thing anyone
    // would suspect a stray undefined of. One comparison, and it stays visible.
    if (!targetable(victim) || !Number.isFinite(dmg)) return;

    // Spawn protection. Without it a rat can be shot the instant it materialises,
    // which turns a respawn into a punishment rather than a second chance.
    if (this.time.now < victim.invulnUntil) return;

    // In a room, health is the server's. A hit landed by a rat this browser
    // owns is reported and the server answers with the new health (onNet
    // "hp"); a hit by anyone else's rat is theirs to report, and the round
    // that landed here was only ever a picture of it.
    if (this.net) {
      const dealt = Math.round(dmg * (1 - victim.armour) * 100) / 100;
      // Shown now, confirmed later. The bar used to wait for the server's
      // answer, a round trip after the round visibly landed — the owner saw
      // health drain a beat behind the hit. The server's figure still wins
      // when it comes (onNet "hp"); it only no longer has to arrive first.
      // Never predicted to zero: a death is the server's to call.
      const predict = () => {
        victim.hp = Math.max(0.01, victim.hp - dealt);
        victim.predictedAt = this.time.now;
        if (victim.isPlayer && dealt > 0) this.hitFeedback(victim, dot ? undefined : attacker);
      };
      if (attacker && attacker.puppet && victim.isPlayer && !victim.dead) {
        // Someone else's round, landing on you: theirs to report, but it is
        // your health bar, so it moves when you see the hit.
        predict();
        if (!dot) {
          victim.flinch = Math.min(1, victim.flinch + 0.35 + Math.min(0.65, dmg / 90));
          this.flash(victim);
          sfx.event("hit", victim.sprite.x);
        }
        return;
      }
      if (attacker && !attacker.puppet && !victim.dead) {
        this.net.sendHit(victim.slot, attacker.slot, dealt, dot, src);
        predict();
        if (!dot) {
          victim.flinch = Math.min(1, victim.flinch + 0.35 + Math.min(0.65, dmg / 90));
          this.flash(victim);
          if (attacker.isPlayer || this.inView(victim.sprite.x, victim.sprite.y)) sfx.event("hit", victim.sprite.x);
        }
      }
      return;
    }

    // Worn armour shaves a capped slice off everything, so gear changes how long
    // a fight lasts rather than who is allowed to win it.
    victim.hp -= dmg * (1 - victim.armour);
    if (victim.isPlayer && dmg > 0) this.hitFeedback(victim, dot ? undefined : attacker);
    if (!dot) {
      // Bigger hits fold the rat further, so a sniper round looks like a sniper
      // round and a stray pellet looks like a graze.
      victim.flinch = Math.min(1, victim.flinch + 0.35 + Math.min(0.65, dmg / 90));
      this.flash(victim);
      if (victim.isPlayer || attacker?.isPlayer || this.inView(victim.sprite.x, victim.sprite.y))
        sfx.event("hit", victim.sprite.x);
    }
    if (victim.hp <= 0) this.kill(victim, attacker);
  }

  private hitFeedback(me: Fighter, source?: Fighter) {
    const x = source && source !== me && (!source.puppet || source.wire)
      ? source.sprite.x - me.sprite.x : 0;
    hudStore.hp = Math.max(0, Math.ceil(me.hp));
    matchPresentation.hit?.(x < -20 ? "left" : x > 20 ? "right" : "center", hudStore.hp);
  }

  private kill(victim: Fighter, attacker?: Fighter, respawnAt?: number, confirmed?: KillStreak) {
    // "Blood & gore" setting drives kill-burst intensity and colour.
    const blood = getSettings().blood;
    const reduced = prefersReducedMotion();
    this.sparks.explode(reduced ? 3 : blood ? 22 : 8, victim.sprite.x, victim.sprite.y);
    this.smoke.explode(reduced ? 1 : blood ? 6 : 3, victim.sprite.x, victim.sprite.y);
    const ring = this.add
      .image(victim.sprite.x, victim.sprite.y, "glow")
      .setTint(blood ? 0xd8221c : 0x9a9088)
      .setBlendMode(ADD)
      .setDepth(7)
      .setScale(0.4);
    this.tweens.add({ targets: ring, scale: reduced ? .4 : blood ? 1.2 : .9, alpha: 0, duration: reduced ? 120 : 240, onComplete: () => ring.destroy() });

    this.scatter(victim);

    victim.dead = true;
    victim.streak = undefined;
    victim.state = "dead";
    victim.thrusting = false;
    victim.hp = 0;
    victim.deaths++;
    if (!this.net && this.cfg.tierId) {
      const order = this.fighters.reduce((n, f) => n + f.deaths, 0);
      victim.firstDeath ??= order;
      if (attacker && attacker.idx !== victim.idx) {
        attacker.firstKill ??= order;
        attacker.firstPoint ??= this.time.now - this.startedAt;
      }
    }
    victim.zoneProgress = 0;
    victim.respawnAt = respawnAt ?? this.time.now + 2200;
    victim.sprite.setVelocity(0, 0);
    victim.sprite.body.enable = false;
    victim.fig.container.setVisible(false);
    victim.label?.setVisible(false);
    victim.hpBg?.setVisible(false);
    victim.hpFill?.setVisible(false);

    if (attacker && attacker.idx !== victim.idx) {
      // In a room the score is the server's (applyScores); the feed is ours.
      const now = performance.now();
      let streak: KillStreak | undefined;
      if (!this.net) {
        // Lingering damage can still earn base points while dead, but cannot seed a new streak.
        if (this.cfg.training || attacker.dead) {
          attacker.score += KILL_POINTS;
          attacker.kills++;
        } else {
          streak = creditKill(attacker, now);
        }
        attacker.scoreTime = this.time.now;
      } else if (confirmed && attacker.isPlayer && !attacker.dead) {
        // Align with the room's deadline, even if several kills arrived together.
        const remaining = this.net.toLocal(confirmed.expiresAt) - Date.now();
        if (remaining > 0) {
          streak = { count: confirmed.count, expiresAt: now + remaining };
          attacker.streak = streak;
        }
      }
      if (attacker.isPlayer && streak && streak.count >= 2) sfx.announce(streak.count);
      this.pushFeed(attacker.name, victim.name);
    }
    if (victim.isPlayer || attacker?.isPlayer || this.inView(victim.sprite.x, victim.sprite.y))
      sfx.event("death", victim.sprite.x);
    if (victim.isPlayer) {
      hudStore.alive = false;
      hudStore.streak = undefined;
      sfx.stopAnnouncement();
      if (attacker === victim && !this.cfg.training) {
        hudStore.selfKO = {
          until: performance.now() + 720,
          x: 36 + Math.random() * 28,
          y: Math.random() < .5 ? 36 : 66,
          angle: reduced ? 0 : Math.random() * 12 - 6,
        };
        sfx.announceSelfKO();
      }
      this.selfMark?.setVisible(false);
    }
  }

  private respawn(f: Fighter, at?: { x: number; y: number }) {
    // A puppet stands up where its owner stood it up; a rat we own stands
    // up somewhere safe and tells the room where that was.
    if (this.net && f.puppet && !at) return;
    const s = at ?? this.safeSpawn();
    if (this.net && !f.puppet) this.net.sendEvent({ k: "respawn", s: f.slot, x: Math.round(s.x), y: Math.round(s.y) });
    // The wire still held where the rat died. Until its owner's next report
    // the puppet was pulled back to its corpse, a snap straight there if the
    // spawn was far: it blinked in at its spawn and was gone.
    if (f.puppet) {
      f.wire = { x: s.x, y: s.y, vx: 0, vy: 0, at: Date.now(), grounded: false };
      f.trail?.reset({ x: s.x, y: s.y, vx: 0, vy: 0, grounded: false }, performance.now());
    }
    // A blink still running from a life that ended inside its protection.
    this.tweens.killTweensOf(f.fig.container);
    f.dead = false;
    f.hp = PLAYER_HP;
    f.kick = 0;
    f.flinch = 0;
    f.fuel = JETPACK_MAX;
    f.grenades = GRENADES_START;
    f.mags = WEAPONS.map((w) => w.magazine);
    f.reserves = WEAPONS.map((w) => w.reserve);
    f.reloading = false;
    f.grounded = false;
    f.thrusting = false;
    f.state = "air";
    f.fallVy = 0;
    f.launched = false;
    f.sprite.body.enable = true;
    // reset() moves the sprite and the body together and zeroes the frame's
    // movement, so livePos reads the new spot and not the corpse's last step.
    f.sprite.body.reset(s.x, s.y);
    f.sprite.setVelocity(0, 0);
    f.fig.container.setPosition(s.x, s.y).setVisible(true);
    // Posed here, because the frame a rat respawns on is the one frame the
    // update loop skips it: it comes back, and `continue` takes it past
    // updateFigure. Left alone it wore the previous life's pose for a frame —
    // including the barrel crop measured against a ledge on the far side of
    // the arena, and the shortened muzzle that goes with it. One frame is
    // enough to fire in.
    this.updateFigure(f, this.time.now);
    // The tag and bar too, before they show: shown first, they stood for a
    // frame where the rat had died, a flash of a health bar in an empty spot
    // (owner, 2026-10-08).
    this.updateLabel(f);
    for (const p of f.fig.all) p.clearTint();
    f.label?.setVisible(true);
    f.hpBg?.setVisible(true);
    f.hpFill?.setVisible(true);
    if (f.isPlayer) {
      hudStore.alive = true;
      hudStore.selfKO = undefined;
    }

    // Blink through spawn protection, so both the player and everyone shooting
    // at them can see that this rat is briefly untouchable.
    f.invulnUntil = this.time.now + SPAWN_PROTECT_MS;
    // A steady translucency, for everyone: the blink (down to a quarter,
    // every 130 ms) read on a phone as rats vanishing here and there (tester
    // session, 2026-10-18).
    f.fig.container.setAlpha(0.6);
    this.time.delayedCall(SPAWN_PROTECT_MS, () => f.fig.container.setAlpha(1));
  }

  /**
   * Throw the body apart on death.
   *
   * The figure is already built from separate parts, so the cheapest convincing
   * death is to let those parts keep existing for a moment and fling them —
   * a rat coming apart reads far better than the sprite simply blinking out,
   * and it costs one tween each.
   */
  private scatter(f: Fighter) {
    if (prefersReducedMotion()) return;
    const blood = getSettings().blood;
    const cx = f.sprite.x;
    const cy = f.sprite.y;
    const facing = f.facing;

    for (const part of f.fig.all) {
      if (!part.visible) continue;
      const piece = this.add
        .image(cx + part.x * facing, cy + part.y, part.texture.key, part.frame.name)
        .setScale(part.scaleX * facing, part.scaleY)
        .setOrigin(part.originX, part.originY)
        .setDepth(6);

      const dir = Math.random() < 0.5 ? -1 : 1;
      this.tweens.add({
        targets: piece,
        x: piece.x + dir * (30 + Math.random() * 90),
        y: piece.y - (20 + Math.random() * 70),
        angle: dir * (140 + Math.random() * 260),
        alpha: { from: 1, to: 0 },
        scaleX: piece.scaleX * 0.8,
        scaleY: piece.scaleY * 0.8,
        ease: "Quad.easeOut",
        duration: blood ? 720 : 460,
        onComplete: () => piece.destroy(),
      });
    }
  }

  private flash(f: Fighter) {
    for (const p of f.fig.all) {
      if (prefersReducedMotion()) p.setTint(0xffdfb3);
      else p.setTintFill(0xffead0);
    }
    this.time.delayedCall(60, () => {
      if (f.dead) return;
      for (const p of f.fig.all) p.clearTint();
    });
  }

  private jetThrust(f: Fighter, isPlayer: boolean) {
    const nx = f.sprite.x - f.facing * 11;
    const ny = f.sprite.y + 9;
    this.flame.emitParticleAt(nx, ny, 2);
    if (isPlayer) {
      sfx.event("jet", f.sprite.x);
      if (Math.random() < 0.5) {
        const light = this.add.image(nx, ny, "glow").setTint(0xffb04a).setBlendMode(ADD).setDepth(4).setScale(0.4).setAlpha(0.5);
        this.tweens.add({ targets: light, alpha: 0, duration: 160, onComplete: () => light.destroy() });
      }
    }
  }

  private shake(intensity: number, duration: number) {
    if (getSettings().screenShake && !prefersReducedMotion()) this.cameras.main.shake(Math.min(duration, 160), Math.min(intensity, .006), false);
  }

  private updateLabel(f: Fighter) {
    // Another game's rat before its first report stands at a guessed spawn:
    // drawn there, its tag and bar flashed in a spot it never was, then
    // jumped away (owner, 2026-10-08). Unseen until it is somewhere.
    if (f.puppet && !f.wire) {
      f.fig.container.setVisible(false);
      f.label?.setVisible(false);
      f.hpBg?.setVisible(false);
      f.hpFill?.setVisible(false);
      return;
    }
    // The tag and marker both ride the rendered rat position.
    const p = this.livePos(f);
    if (f.isPlayer && this.selfMark) {
      const bob = prefersReducedMotion() ? 0 : Math.sin(this.time.now * 0.005) * 3;
      this.selfMark.setPosition(p.x, p.y - 68 + bob).setVisible(!f.dead);
    }
    if (f.label) f.label.setPosition(p.x, p.y - 40);
    if (!f.hpBg || !f.hpFill) return;
    const x = p.x;
    const y = p.y - HP_BAR_DY;
    const frac = Math.max(0, Math.min(1, f.hp / PLAYER_HP));
    f.hpBg.setPosition(x, y);
    // Grown from the left edge, so damage eats the bar from the right the way
    // every health bar the player has ever seen does.
    f.hpFill.setPosition(x - HP_BAR_W / 2, y);
    f.hpFill.setDisplaySize(Math.max(0, HP_BAR_W * frac), HP_BAR_H);
    f.hpFill.setTint(frac > 0.6 ? 0x63c26a : frac > 0.3 ? 0xd8ad4e : 0xcf4b4b);
  }

  private tip(text: string) {
    hudStore.tip = { text, until: performance.now() + 1600 };
  }

  private pushFeed(killer: string, victim: string) {
    hudStore.killFeed = [{ id: ++this.feedId, killer, victim }, ...hudStore.killFeed].slice(0, 4);
  }

  private updateZones(dt: number, time: number) {
    if (time > this.zoneEndsAt && !this.net) this.rotateZone(time);
    const live = this.zones[this.activeZone];
    const secsLeft = Math.max(0, Math.ceil((this.zoneEndsAt - time) / 1000));
    const closing = this.zoneEndsAt - time < ZONE_WARN_MS;

    // Flicker the zone as its time runs out — the tell that it is about to move.
    if (live && closing) {
      const a = prefersReducedMotion() ? .8 : 0.35 + 0.65 * Math.abs(Math.sin(time / 120));
      for (const p of live.parts) {
        (p as Phaser.GameObjects.GameObject & { setAlpha(v: number): unknown }).setAlpha(a);
      }
    }

    for (const f of this.fighters) {
      if (!targetable(f)) continue;
      let inZone: Zone | null = null;
      if (
        live &&
        Math.abs(f.sprite.x - live.x) < live.w / 2 &&
        Math.abs(f.sprite.y - live.y) < live.h / 2
      ) {
        inZone = live;
      }
      if (inZone) {
        f.zoneAcc += dt;
        if (f.isPlayer) this.zoneSecs += dt;
        if (f.zoneAcc >= 1) {
          // In a room the server counts this, from where it saw everyone stand.
          if (!this.net) {
            f.score += Math.floor(f.zoneAcc) * ZONE_POINTS_PER_SEC;
            f.firstPoint ??= time - this.startedAt;
            f.scoreTime = time;
          }
          f.zoneAcc -= Math.floor(f.zoneAcc);
        }
        f.zoneProgress = Math.min(100, f.zoneProgress + 26 * dt);
        if (f.isPlayer) hudStore.zoneLabel = inZone.label + ", " + secsLeft + "s";
      } else {
        f.zoneProgress = Math.max(0, f.zoneProgress - 18 * dt);
        if (f.isPlayer) {
          hudStore.zoneLabel = live
            ? (closing ? "MOVING" : live.label) + ", " + secsLeft + "s"
            : "No Zone";
        }
      }
    }

    this.updateZoneArrow(time);
  }

  private updateHud(time: number) {
    // Live scores are presentation-only and need four refreshes a second,
    // not a sort per physics frame. Never sort the simulation's fighter array.
    if (time >= this.nextStandingsAt) {
      this.nextStandingsAt = time + 250;
      matchPresentation.standings = this.fighters.map(f => ({
        name: f.name, score: f.score, kills: f.kills, self: f.isPlayer, slot: f.slot,
        firstKill: f.firstKill, firstDeath: f.firstDeath, firstPoint: f.firstPoint,
      })).sort(this.cfg.tierId ? comparePool : (a, b) => b.score - a.score || b.kills - a.kills || a.slot - b.slot);
    }
    const p = this.fighters[0];
    const w = WEAPONS[p.weaponIndex];
    hudStore.hp = Math.max(0, Math.round(p.hp));
    hudStore.fuel = Math.round(p.fuel);
    hudStore.maxFuel = Math.round(p.fuelMax);
    hudStore.lowFuel = p.fuel < 22;
    hudStore.weapon = w.name;
    hudStore.weaponKind = w.kind;
    // A blade reports -1 rather than 0/0, which the HUD renders as a dash. "0/0"
    // on a weapon that works perfectly reads as broken.
    hudStore.mag = isMelee(p.weaponIndex) ? -1 : p.mags[p.weaponIndex];
    hudStore.reserve = isMelee(p.weaponIndex) ? -1 : p.reserves[p.weaponIndex];
    hudStore.reloading = p.reloading;
    hudStore.score = p.score;
    hudStore.kills = p.kills;
    hudStore.streak = p.streak && p.streak.expiresAt > performance.now() ? p.streak : undefined;
    hudStore.lives = Math.max(0, START_LIVES - p.deaths);
    hudStore.grenades = p.grenades;
    hudStore.zonePercent = Math.round(p.zoneProgress);
    hudStore.alive = !p.dead;
    if (hudStore.selfKO && (hudStore.alive || performance.now() >= hudStore.selfKO.until)) hudStore.selfKO = undefined;
    hudStore.respawnIn = p.dead ? Math.max(0, Math.ceil((p.respawnAt - time) / 1000)) : 0;
    if (hudStore.tip && (p.dead || performance.now() >= hudStore.tip.until)) hudStore.tip = undefined;
    const elapsed = Math.max(0, time - this.startedAt) / 1000;
    hudStore.timeLeft = Math.max(0, Math.ceil(this.matchSeconds - elapsed));
  }

  private updateMap() {
    const p = this.fighters[0];
    const cam = this.cameras.main;
    const m = hudStore.map;
    m.self.x = p.sprite.x;
    m.self.y = p.sprite.y;
    m.facing = p.facing;
    m.view.x = cam.worldView.x;
    m.view.y = cam.worldView.y;
    m.view.w = cam.worldView.width;
    m.view.h = cam.worldView.height;
    // Every living rat, wherever it is (testers, 2026-09-29): a rat at the far
    // end of the map can see where the fight is and go to it.
    const enemies: typeof m.enemies = [];
    for (const f of this.fighters) {
      if (f.isPlayer || !targetable(f)) continue;
      enemies.push({ x: f.sprite.x, y: f.sprite.y });
    }
    if (!this.net && !this.cfg.training) {
      const now = performance.now();
      if (!this.decoys || now - this.decoys.since >= FIELD_MS) {
        this.decoys = placeDecoys(this.arena.spawnPoints, this.fighters.length, now);
      }
      // Raw map readers can find these positions. No physics, AI or drawing.
      for (const pt of this.decoys.points) enemies.push({ ...pt, observationOnly: true });
    }
    m.enemies = enemies;
  }

  private checkEnd(time: number) {
    const elapsed = (time - this.startedAt) / 1000;

    // Heartbeat. Cheap, and it is the only thing standing between a locked phone
    // and a forfeited stake.
    if (this.cfg.onSnapshot && time > this.nextSnapshotAt) {
      this.nextSnapshotAt = time + 1500;
      const snapshot = (f: Fighter) => ({
        score: f.score, kills: f.kills, deaths: f.deaths,
        firstKill: f.firstKill, firstDeath: f.firstDeath, firstPoint: f.firstPoint,
      });
      this.cfg.onSnapshot({
        self: snapshot(this.fighters[0]),
        rivals: this.fighters
          .filter((f) => !f.isPlayer)
          .map((f) => ({ name: f.name, ...snapshot(f) })),
      });
    }

    // The room says when; this game stops the fight at the room's deadline
    // by the room's clock too, not the moment the room's word arrives. By
    // the room's clock: this game's own reckoning, on a PC whose clock or
    // tab had slipped, stopped a match the others were still playing.
    if (this.net) {
      const end = this.net.endsAt;
      if (!this.startsAt && end && this.net.serverNowMono() >= end) this.freeze();
      return;
    }
    if (elapsed >= this.matchSeconds) this.endMatch();
  }

  endMatch() {
    if (this.ended) return;
    // A room match ends on the room's board and nothing else.
    if (this.net && !this.serverRanking) {
      this.lose("The connection to the match was lost.");
      return;
    }
    this.ended = true;
    this.offNet?.();
    this.offNet = null;
    if (this.net) {
      const ranked = this.serverRanking ? this.rankedFromServer() : this.localRanking();
      this.cfg.onEnd(ranked, this.report());
      return;
    }
    this.cfg.onEnd(this.localRanking(), this.report());
  }

  /** Out of a room match without its board: see ArenaSceneConfig.onLost. */
  private lose(why: string) {
    if (this.ended) return;
    this.ended = true;
    this.offNet?.();
    this.offNet = null;
    if (this.cfg.onLost) this.cfg.onLost(why);
    else this.cfg.onEnd(this.localRanking(), this.report());
  }

  private report(): MatchReport {
    return {
      elapsedMs: Math.max(0, this.time.now - this.startedAt),
      aimReview: this.aimReview && { total: this.aimReview.total, peak: this.aimReview.peak },
      shots: this.shotsFired,
      hits: this.shotsLanded,
      swings: this.swingsTaken,
      kills: this.fighters[0].kills,
      score: this.fighters[0].score,
      zoneSeconds: this.zoneSecs,
      taps: this.taps.slice(),
    };
  }

  private localRanking(): RankedPlayer[] {
    // Ranking, most-decisive first: points, then kills, then who got there
    // first, then the name.
    //
    // The last two clauses exist because of a real board. A match that ended
    // with nobody having scored used to fall through to array order, and the
    // player is always index 0 — so an empty board crowned the player champion
    // of nothing. Unscored fighters now carry an infinite scoreTime, so they
    // sort behind anyone who actually put a number up, and a genuinely
    // all-square board is broken by name: arbitrary, but not rigged.
    const ranked = [...this.fighters]
      .sort(this.cfg.tierId ? comparePool :
        (a, b) =>
          b.score - a.score ||
          b.kills - a.kills ||
          a.scoreTime - b.scoreTime ||
          a.name.localeCompare(b.name),
      )
      .map<RankedPlayer>((f, i) => ({
        rank: i + 1,
        name: f.name,
        isSelf: f.isPlayer,
        kills: f.kills,
        score: f.score,
        payout: 0,
        traits: f.traits,
      }));
    return ranked;
  }
}
