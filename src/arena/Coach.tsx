import { useEffect, useRef, useState } from "react";
import { arenaInput, hudStore } from "./shared";
import { Icon, type IconName } from "@/ui/icons";
import { sfx } from "@/audio/sfx";
import { screenToDesignDelta } from "@/ui/Stage";
import { CONTROL_ACTIVITY } from "./desktopInput";
import { useInputMode } from "./inputMode";

/**
 * The controls walkthrough, played inside a real match: the Yards, against
 * rats that will not shoot back, on this phone alone (no room, no stake).
 *
 * Step by step, with the owner's own shape for it (2026-10-20): the screen
 * goes dark but for the one control the step is about, a ring round it and an
 * arrow at it ("most of them don't know which one is for walking, which one
 * is for shooting"); the moment the player touches it the dark lifts and the
 * rat does the thing; only then does the step count, and once it is done
 * the walkthrough stops on it before lighting up the next, so a thumb still
 * held from one step never finishes the next by itself. No clock: it runs
 * until every step is done.
 *
 * It reads {@link arenaInput} and {@link hudStore}, and finds the controls by
 * their marks in the HUD (data-hud-control, data-coach). The scene has no
 * idea a tutorial is running: every step is the real control doing the real
 * thing.
 */

/** Which way a stick is to be pushed, drawn on it. */
type Hint = "sideways" | "up" | "down";

interface Step {
  id: string;
  icon: IconName;
  title: string;
  /** One line. */
  body: string;
  /** The same on a keyboard, for a game in a PC's browser. */
  keys?: string;
  /** The controls lit up, as selectors into the HUD. */
  targets: string[];
  hint?: Hint;
  /** Lifted by any touch or key: a step with no one control (the zone). */
  anyInput?: boolean;
  /** Seconds of `held` needed. */
  hold?: number;
  held?: () => boolean;
  done?: (start: Snapshot) => boolean;
}

interface Snapshot {
  kills: number;
  grenades: number;
  mag: number;
  zoom: number;
}

const snap = (): Snapshot => ({
  kills: hudStore.kills,
  grenades: hudStore.grenades,
  mag: hudStore.mag,
  zoom: arenaInput.zoom,
});

const MOVE = '[data-hud-control="move"]';
const AIM = '[data-hud-control="aim"]';
const up = () => arenaInput.dirY < -0.45;

const STEPS: Step[] = [
  {
    id: "walk",
    icon: "gamepad",
    title: "Walk",
    body: "Drag the left stick left, then right.",
    keys: "A and D",
    targets: [MOVE],
    hint: "sideways",
  },
  {
    id: "fly",
    icon: "fuel",
    title: "Fly",
    body: "Push the left stick up and hold it.",
    keys: "W",
    targets: [MOVE],
    hint: "up",
    hold: 1.2,
    held: () => arenaInput.thrusting && up(),
  },
  {
    id: "duck",
    icon: "rat",
    title: "Duck",
    body: "Pull the left stick down.",
    keys: "S",
    targets: [MOVE],
    hint: "down",
    hold: 0.8,
    held: () => arenaInput.crouch,
  },
  {
    id: "shoot",
    icon: "kills",
    title: "Shoot",
    body: "Drag the right stick toward a rat and hold it. Aiming is firing.",
    targets: [AIM],
    done: (s) => s.mag - hudStore.mag >= 6 || hudStore.reloading,
  },
  {
    id: "walk-shoot",
    icon: "kills",
    title: "Walk and shoot",
    body: "Both sticks at once.",
    targets: [MOVE, AIM],
    hold: 1.5,
    held: () => arenaInput.moveX !== 0 && arenaInput.firing,
  },
  {
    id: "fly-shoot",
    icon: "fuel",
    title: "Fly and shoot",
    body: "Left stick up, right stick firing.",
    targets: [MOVE, AIM],
    hint: "up",
    hold: 1.2,
    held: () => arenaInput.thrusting && up() && arenaInput.firing,
  },
  {
    id: "reload",
    icon: "reload",
    title: "Reload",
    body: "Tap reload to refill your gun.",
    keys: "R",
    targets: ['[data-hud-control="reload"]'],
    done: () => hudStore.reloading,
  },
  {
    id: "kill",
    icon: "kills",
    title: "Take one down",
    body: "Shoot a rat until it drops. These ones don't shoot back.",
    targets: [AIM],
    done: (s) => hudStore.kills > s.kills,
  },
  {
    id: "to-blade",
    icon: "swap",
    title: "Switch weapon",
    body: "Tap here to switch to the cutlass.",
    keys: "Q",
    targets: ['[data-coach="switch"]'],
    done: () => hudStore.weaponKind === "MELEE",
  },
  {
    id: "strike",
    icon: "melee",
    title: "Strike",
    body: "The cutlass takes the right stick's place. Tap it to strike.",
    targets: ['[data-coach="slash"]'],
    done: () => strikes >= 3,
  },
  {
    id: "to-gun",
    icon: "swap",
    title: "Back to the gun",
    body: "Tap here again to switch back.",
    keys: "Q",
    targets: ['[data-coach="switch"]'],
    done: () => hudStore.weaponKind !== "MELEE",
  },
  {
    id: "grenade",
    icon: "grenade",
    title: "Throw gas",
    body: "Press the grenade, drag to aim, let go.",
    keys: "G",
    targets: ['[data-hud-control="grenade"]'],
    done: (s) => hudStore.grenades < s.grenades,
  },
  {
    id: "zoom",
    icon: "zoom-in",
    title: "Zoom",
    body: "Tap + or - to see more or less of the arena.",
    targets: ['[data-hud-control="zoom"]'],
    done: (s) => Math.abs(arenaInput.zoom - s.zoom) >= 0.1,
  },
  {
    id: "scores",
    icon: "players",
    title: "Scores",
    body: "Tap Scores to see who is leading, then close it.",
    targets: ['[data-hud-control="scores"]'],
    done: () => {
      if (document.querySelector(".hud-scoreboard")) boardSeen = true;
      return boardSeen && !document.querySelector(".hud-scoreboard");
    },
  },
  {
    id: "zone",
    icon: "score",
    title: "Hold the zone",
    body: "Follow the arrow to the glowing zone and stand in it. This bar fills.",
    targets: ['[data-coach="zone"]'],
    anyInput: true,
    done: () => hudStore.zonePercent >= 40,
  },
];

const KEYBOARD_HELP: Record<string, string> = {
  walk: "Hold A to walk left, then D to walk right. Arrow keys work too.",
  fly: "Hold W or Space to jump, then keep holding to use the jetpack. A/D steers.",
  duck: "Hold S or the down arrow to duck. Add A/D to crawl.",
  shoot: "Move the mouse to aim at a rat. Hold left click to shoot.",
  "walk-shoot": "Hold A or D while aiming with the mouse and holding left click.",
  "fly-shoot": "Hold W or Space while aiming with the mouse and holding left click.",
  reload: "Press R or right-click in the arena to reload your gun.",
  kill: "Aim with the mouse and shoot a rat until it drops. These ones don't shoot back.",
  "to-blade": "Press Q to switch to the cutlass.",
  strike: "Left-click three times to strike with the cutlass.",
  "to-gun": "Press Q again to switch back to the gun.",
  grenade: "Aim with the mouse, then press G to lob gas in that direction.",
  zoom: "Press + or - to see less or more of the arena.",
  scores: "Press Tab to open the scores, then Tab again to close them.",
};

const GAMEPAD_HELP: Record<string, string> = {
  walk: "Move the left stick left, then right.",
  fly: "Hold A / Cross or LT / L2 to jump and jet. Steer with the left stick.",
  duck: "Pull the left stick down to duck. Move it sideways to crawl.",
  shoot: "Aim with the right stick and hold RT / R2 to shoot.",
  "walk-shoot": "Move with the left stick, aim with the right, and hold RT / R2.",
  "fly-shoot": "Hold A / Cross or LT / L2 to jet while aiming and firing with RT / R2.",
  reload: "Press X / Square to reload.",
  kill: "Aim and fire until a rat drops. These ones don't shoot back.",
  "to-blade": "Press Y / Triangle to switch to the cutlass.",
  strike: "Press RT / R2 three times to strike with the cutlass.",
  "to-gun": "Press Y / Triangle again to switch back to the gun.",
  grenade: "Aim with the right stick, then press LB / L1 to lob gas.",
  zoom: "Press D-pad up or down to change the zoom.",
  scores: "Press View / Share to open scores, then press it again to close them.",
};

/** Seconds on one step before it can be passed over: nobody is stuck in the guide. */
const STUCK_S = 25;
/** Lit and never touched this long (a control laid out where it cannot be reached): passable too. */
const SHOWN_STUCK_S = 60;
/** How long a finished step is shown done before the next lights up. */
const PAUSE_MS = 1000;
/** Seconds each way for the walk. */
const WALK_S = 0.6;

let strikes = 0;
let boardSeen = false;
/** When the slash pad went down, and by which finger, while it is held: held, it keeps striking. */
let slashSince = 0;
let slashPointer = -1;

type Phase = "show" | "do" | "done";

/** A lit control, in the stage's own units (the stage is scaled, and rotated on an upright phone). */
interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * `onFinish` once the last step is done (the walkthrough counts as seen from
 * then, however the player leaves); `onDone` when they head into the Yards.
 */
export function Coach({ onDone, onFinish }: { onDone: () => void; onFinish?: () => void }) {
  const inputMode = useInputMode();
  const [at, setAt] = useState(0);
  const [phase, setPhase] = useState<Phase>("show");
  const [progress, setProgress] = useState(0);
  const [stuck, setStuck] = useState(false);
  const [boxes, setBoxes] = useState<Box[]>([]);
  const [size, setSize] = useState({ w: 1280, h: 720 });
  const finished = at >= STEPS.length;
  const step = STEPS[Math.min(at, STEPS.length - 1)];

  const start = useRef<Snapshot>(snap());
  const held = useRef(0);
  const walked = useRef({ left: 0, right: 0 });
  const stepSince = useRef(Date.now());
  const shownSince = useRef(Date.now());
  const pause = useRef(0);
  const phaseRef = useRef<Phase>("show");
  phaseRef.current = phase;
  const atRef = useRef(0);
  atRef.current = at;
  const layer = useRef<HTMLDivElement>(null);
  const origin = useRef<HTMLDivElement>(null);

  // Strikes and the scores button, caught as they happen (the scene clears
  // wantMelee the next frame, so a poll misses most of them); and what lifts
  // the dark: a touch on a lit control, or any key on a PC.
  useEffect(() => {
    strikes = 0;
    boardSeen = false;
    slashSince = 0;
    const onKey = (e: KeyboardEvent) => {
      // A held key repeats: one press is one strike, and starts nothing new.
      if (e.repeat) return;
      // Begun first, so the press that begins a step also counts in it.
      if (phaseRef.current === "show") begin();
    };
    const onPointer = (e: PointerEvent) => {
      const el = e.target as HTMLElement | null;
      // Begun first, so the touch that begins a step also counts in it.
      const s = STEPS[atRef.current];
      if (phaseRef.current === "show" && s && (s.anyInput || s.targets.some((t) => el?.closest?.(t)))) begin();
      if (el?.closest?.('[data-coach="slash"]')) {
        strikes++;
        if (el.closest('[data-coach="slash"]')) {
          slashSince = Date.now();
          slashPointer = e.pointerId;
        }
      }
    };
    // Only that finger lifting ends the hold: the thumb on the move stick may lift meanwhile.
    const onUp = (e: PointerEvent) => {
      if (e.pointerId !== slashPointer) return;
      slashSince = 0;
      slashPointer = -1;
    };
    const onControl = (event: Event) => {
      if (phaseRef.current === "show") begin();
      if ((event as CustomEvent<string>).detail === "melee") strikes++;
    };
    window.addEventListener(CONTROL_ACTIVITY, onControl);
    window.addEventListener("keydown", onKey);
    window.addEventListener("pointerdown", onPointer, true);
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", onUp, true);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("pointerdown", onPointer, true);
      window.removeEventListener("pointerup", onUp, true);
      window.removeEventListener("pointercancel", onUp, true);
      window.removeEventListener(CONTROL_ACTIVITY, onControl);
      window.clearTimeout(pause.current);
    };
  }, []);

  // Where the lit controls are, in the stage's units, while they are lit.
  // Measured again and again: the HUD can be laid out by the player, and the
  // cutlass swaps the right stick for the slash pad.
  useEffect(() => {
    if (finished || phase !== "show") return;
    const measure = () => {
      const o = origin.current?.getBoundingClientRect();
      const l = layer.current;
      if (!o || !l) return;
      setSize({ w: l.clientWidth, h: l.clientHeight });
      const found: Box[] = [];
      for (const sel of step.targets) {
        // On screen: a control the player's layout put out of view is not one to wait for.
        const el = [...document.querySelectorAll<HTMLElement>(sel)].find((e) => {
          const r = e.getBoundingClientRect();
          return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < window.innerWidth && r.top < window.innerHeight;
        });
        if (!el) continue;
        const r = el.getBoundingClientRect();
        const a = screenToDesignDelta(r.left - o.left, r.top - o.top);
        const b = screenToDesignDelta(r.right - o.left, r.bottom - o.top);
        found.push({ x: Math.min(a.dx, b.dx), y: Math.min(a.dy, b.dy), w: Math.abs(b.dx - a.dx), h: Math.abs(b.dy - a.dy) });
      }
      setBoxes((prev) => (JSON.stringify(prev) === JSON.stringify(found) ? prev : found));
      // Nothing of it on screen (hidden by the player's layout): nothing to
      // point at, so the step simply runs.
      if (!found.length && !step.anyInput) begin();
    };
    measure();
    const id = window.setInterval(measure, 200);
    return () => window.clearInterval(id);
  }, [at, phase, finished, step]);

  // The step itself: counted only once the player has the control in hand.
  useEffect(() => {
    if (finished) return;
    const TICK = 90;
    const id = window.setInterval(() => {
      // A held slash pad keeps striking.
      if (slashSince && Date.now() - slashSince > 800) strikes = Math.max(strikes, 3);
      if (phaseRef.current === "show") {
        if (Date.now() - shownSince.current > SHOWN_STUCK_S * 1000) setStuck(true);
        return;
      }
      if (phaseRef.current !== "do") return;
      // A step nobody can finish (a lost dummy, a zone out of reach) never
      // holds the player in the walkthrough. Counted from the touch that
      // began it: the yard may take a while to load before the first.
      if (Date.now() - stepSince.current > STUCK_S * 1000) setStuck(true);
      let complete = false;
      if (step.id === "walk") {
        const w = walked.current;
        if (arenaInput.moveX < 0) w.left += TICK / 1000;
        if (arenaInput.moveX > 0) w.right += TICK / 1000;
        const p = (Math.min(w.left, WALK_S) + Math.min(w.right, WALK_S)) / (2 * WALK_S);
        setProgress(p);
        complete = p >= 1;
      } else if (step.hold && step.held) {
        if (step.held()) held.current += TICK / 1000;
        setProgress(Math.min(1, held.current / step.hold));
        complete = held.current >= step.hold;
      } else if (step.done) {
        complete = step.done(start.current);
      }
      if (complete) finishStep();
    }, TICK);
    return () => window.clearInterval(id);
  }, [at, finished, step]);

  // Seen once its last step is done, however the player then leaves.
  useEffect(() => {
    if (finished) onFinish?.();
  }, [finished, onFinish]);

  /** The dark lifts; the step counts from now. */
  function begin() {
    if (phaseRef.current !== "show") return;
    phaseRef.current = "do";
    stepSince.current = Date.now();
    // Counted from here: what happened while it was only lit (a dummy shot
    // down on the way) is not this step done. Taken before the touch reaches
    // the HUD (this listens first), so the touch itself counts.
    start.current = snap();
    held.current = 0;
    walked.current = { left: 0, right: 0 };
    strikes = 0;
    boardSeen = false;
    setStuck(false);
    setPhase("do");
  }

  function finishStep() {
    if (phaseRef.current === "done") return;
    sfx.play("coin");
    setPhase("done");
    phaseRef.current = "done";
    window.clearTimeout(pause.current);
    pause.current = window.setTimeout(next, PAUSE_MS);
  }

  function next() {
    held.current = 0;
    walked.current = { left: 0, right: 0 };
    strikes = 0;
    boardSeen = false;
    setProgress(0);
    setStuck(false);
    setBoxes([]);
    stepSince.current = Date.now();
    shownSince.current = Date.now();
    start.current = snap();
    setPhase("show");
    setAt((n) => n + 1);
  }

  const lit = !finished && phase === "show" && boxes.length > 0;
  // The panel keeps clear of what is lit: low when the controls are high.
  const high = boxes.some((b) => b.y + b.h / 2 < size.h / 2);
  const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  const instructions = inputMode === "keyboard" ? KEYBOARD_HELP : inputMode === "gamepad" ? GAMEPAD_HELP : {};

  return (
    <>
      {/* The dark, with a hole for each lit control. */}
      <div
        ref={layer}
        aria-hidden="true"
        style={{
          position: "absolute",
          inset: 0,
          pointerEvents: "none",
          zIndex: 29,
          opacity: lit ? 1 : 0,
          transition: "opacity .25s ease",
        }}
      >
        <div ref={origin} style={{ position: "absolute", left: 0, top: 0, width: 0, height: 0 }} />
        <svg width="100%" height="100%" style={{ position: "absolute", inset: 0, overflow: "visible" }}>
          <defs>
            <mask id="coach-spot">
              <rect x="0" y="0" width="100%" height="100%" fill="white" />
              {boxes.map((b, i) => {
                const pad = 10;
                return (
                  <rect
                    key={i}
                    x={b.x - pad}
                    y={b.y - pad}
                    width={b.w + pad * 2}
                    height={b.h + pad * 2}
                    rx={Math.min(b.w, b.h) / 2 + pad}
                    fill="black"
                  />
                );
              })}
            </mask>
          </defs>
          <rect x="0" y="0" width="100%" height="100%" fill="rgba(6,5,4,0.78)" mask="url(#coach-spot)" />
          {boxes.map((b, i) => {
            const pad = 10;
            return (
              <rect
                key={i}
                className={reduced ? undefined : "coach-ring"}
                x={b.x - pad}
                y={b.y - pad}
                width={b.w + pad * 2}
                height={b.h + pad * 2}
                rx={Math.min(b.w, b.h) / 2 + pad}
                fill="none"
                stroke="#f0cd6e"
                strokeWidth={4}
              />
            );
          })}
          {boxes.map((b, i) => (
            <Pointer key={i} box={b} w={size.w} h={size.h} still={reduced} />
          ))}
          {step.hint && boxes[0] && <Nudge box={boxes[0]} hint={step.hint} still={reduced} />}
        </svg>
      </div>

      {/* What to do. */}
      <div
        style={{
          position: "absolute",
          top: high ? "auto" : 84,
          bottom: high ? 250 : "auto",
          left: "50%",
          transform: "translateX(-50%)",
          width: 520,
          maxWidth: "calc(100% - 32px)",
          pointerEvents: "none",
          zIndex: 30,
        }}
      >
        <div className="panel gold-frame fade-in" style={{ padding: "14px 16px", display: "flex", gap: 14, alignItems: "flex-start" }}>
          <div
            style={{
              flexShrink: 0,
              width: 48,
              height: 48,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              borderRadius: 10,
              border: "1px solid rgba(216,173,78,0.3)",
              background: phase === "done" || finished ? "rgba(120,200,110,0.18)" : "rgba(216,173,78,0.08)",
            }}
          >
            <Icon name={phase === "done" || finished ? "check" : step.icon} size={26} />
          </div>

          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "baseline", gap: 8 }}>
              <span className="font-display" style={{ fontSize: 21, color: "var(--bone)" }}>
                {finished ? "That's everything" : phase === "done" ? "Nice" : step.title}
              </span>
              {!finished && (
                <span style={{ fontSize: 13, color: "var(--bone-dim)", letterSpacing: "0.12em" }}>
                  {at + 1} / {STEPS.length}
                </span>
              )}
            </div>
            <div style={{ fontSize: 14, lineHeight: 1.45, color: "var(--bone-dim)", marginTop: 3 }}>
              {finished
                ? "Next, the Yards: rats that fight back, nothing staked."
                : phase === "done"
                  ? step.title + " done."
                  : instructions[step.id] ?? step.body}
            </div>

            {!finished && phase === "do" && (step.hold || step.id === "walk") && (
              <div style={{ marginTop: 8, height: 5, borderRadius: 3, background: "rgba(0,0,0,0.45)", overflow: "hidden" }}>
                <div
                  style={{
                    width: `${Math.round(progress * 100)}%`,
                    height: "100%",
                    background: "linear-gradient(90deg,#d8ad4e,#f0cd6e)",
                    transition: "width 0.09s linear",
                  }}
                />
              </div>
            )}

            {!finished && stuck && phase !== "done" && (
              <button
                className="btn"
                onClick={() => {
                  sfx.play("click");
                  finishStep();
                }}
                style={{ marginTop: 8, fontSize: 13, padding: "5px 14px", pointerEvents: "auto" }}
              >
                Skip
              </button>
            )}

            {finished && (
              <button
                className="btn btn--primary"
                onClick={() => {
                  sfx.play("select");
                  onDone();
                }}
                style={{ marginTop: 10, fontSize: 15, padding: "8px 20px", pointerEvents: "auto" }}
              >
                <span style={{ display: "inline-flex", alignItems: "center", gap: 7 }}>
                  <Icon name="play" size={13} /> Into the Yards
                </span>
              </button>
            )}
          </div>
        </div>
      </div>
    </>
  );
}

/**
 * An arrow at a lit control, straight down onto one in the lower half of the
 * screen and straight up at one in the upper, bobbing toward it: from the
 * middle of the screen it came in at a slant and ended beside a neighbour
 * (the zoom buttons by the left stick), as if pointing at that.
 */
function Pointer({ box, h, still }: { box: Box; w: number; h: number; still: boolean }) {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const low = cy > h / 2;
  const tipX = cx;
  const tipY = low ? box.y - 16 : box.y + box.h + 16;
  const angle = low ? 90 : -90;
  return (
    <g transform={`translate(${tipX} ${tipY}) rotate(${angle})`}>
      <g className={still ? undefined : "coach-bob"}>
        <path
          d="M0 0 L-30 -20 L-30 -8 L-86 -8 L-86 8 L-30 8 L-30 20 Z"
          fill="#f0cd6e"
          stroke="#2a1d08"
          strokeWidth={3}
          strokeLinejoin="round"
        />
      </g>
    </g>
  );
}

/** Which way to push a stick, drawn on it. */
function Nudge({ box, hint, still }: { box: Box; hint: Hint; still: boolean }) {
  const cx = box.x + box.w / 2;
  const cy = box.y + box.h / 2;
  const r = Math.min(box.w, box.h) / 2;
  const chevron = (angle: number, key: string) => (
    <g key={key} transform={`translate(${cx} ${cy}) rotate(${angle})`}>
      <g className={still ? undefined : "coach-nudge"}>
        {[
          { stroke: "#2a1d08", width: 14 },
          { stroke: "#f0cd6e", width: 8 },
        ].map((l) => (
          <path
            key={l.stroke}
            d={`M${r * 0.5} -24 L${r * 0.5 + 26} 0 L${r * 0.5} 24`}
            fill="none"
            stroke={l.stroke}
            strokeWidth={l.width}
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ))}
      </g>
    </g>
  );
  if (hint === "sideways") return <>{[chevron(180, "l"), chevron(0, "r")]}</>;
  return chevron(hint === "up" ? -90 : 90, hint);
}
