import { matchPresentation } from "./matchPresentation";
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { KILL_POINTS, STREAK_WINDOW_MS, streakBonus, type KillStreak } from "./shared";
import { arenaInput, BLADE_HOLD_REPEAT_MS, hudStore, NADE_TAP_POWER, WEAPONS, type HudState } from "./shared";
import { Badge } from "@/ui/widgets";
import { Icon, type IconName } from "@/ui/icons";
import { ItemArt, type WeaponKind } from "@/ui/ItemArt";
import { FieldIcon } from "@/ui/FieldIcon";
import { sfx, streakTitle } from "@/audio/sfx";
import { getSettings, updateSettings, useSettings, hudStyle, type HudControlId } from "@/state/settings";
import { useArenaControls } from "./desktopInput";
import { useInputMode } from "./inputMode";
import { ControlsGuide } from "./ControlsGuide";

// The live zoom range, and it has to be the SAME range the settings slider
// offers or the two disagree about what the game allows: the slider ran
// 0.9-2.0 while these buttons clamped to 0.75-1.5, so a player who set 2.0 as
// their default had it silently dragged down the first time they touched the
// + / - controls, and could never get back to the framing they had chosen.
// src/state/settings.ts holds the matching pair.
// The ceiling is 2.6, not 2.0.
//
// The owner asked for characters two and a half times bigger. Bigger on
// screen is the camera's job and only the camera's: a rat that is actually
// larger relative to the world stops fitting the world, and both arenas are
// authored tight enough that even a 10% larger body fails the geometry
// checker (scripts/check-level.mjs reports 80 impassable gaps, unreachable
// spawns and pinch points at 2.5x). So the knob that moves is this one.
//
// It does not reach 2.5x on its own — the default is already 1.75, and the
// arena is 10400px wide, so past about 2.6 you are looking through a
// keyhole and taking fire from rats you cannot see. This is as far as the
// view can be pushed while the match is still readable; the rest is a level
// rebuilt around a bigger rat, which is design work rather than a constant.
const ZOOM_MIN = 0.9;
const ZOOM_MAX = 2.6;

/**
 * The aim stick's three bands.
 *
 * Below AIM_AT the stick is at rest and the rat holds its facing. Between
 * AIM_AT and FIRE_AT it aims and does not shoot — this is the band the owner
 * asked for, and the whole reason it exists is that lining a shot up used to
 * cost a magazine. At FIRE_AT, out at the rim, the gun opens up.
 *
 * FIRE_OFF is below FIRE_AT on purpose. A single threshold makes a thumb
 * resting exactly on it stutter the trigger on and off several times a
 * second; the gap is hysteresis, so firing starts at the rim and keeps going
 * until the thumb has come meaningfully back in.
 *
 * The band uses the stick's displacement magnitude and is controlled by a
 * setting. Turning it off makes any deflection past the dead zone fire.
 */
// The stick is relative, so this is how far the thumb slides before the rat
// turns to it: under 4px of the 52px throw. It was 13px, then 8px, and the
// gun still answered the stick late (owner, 2026-10-18: "not as sharp as it's
// supposed to be").
const AIM_AT = 0.07;
const FIRE_AT = 0.9;
const FIRE_OFF = 0.78;

function StreakMeter({ streak }: { streak: KillStreak }) {
  const { count, expiresAt } = streak;
  const bonus = streakBonus(count);
  const remaining = () => Math.max(0, Math.min(STREAK_WINDOW_MS, expiresAt - performance.now()));
  const [ms, setMs] = useState(remaining);
  useEffect(() => {
    const id = window.setInterval(() => setMs(remaining()), 100);
    return () => clearInterval(id);
  }, [expiresAt]);

  if (!ms) return null;
  return (
    <div className="hud-streak" data-tier={count >= 10 ? "max" : count >= 5 ? "hot" : "normal"}>
      <div className="hud-streak__count font-display">×{count}</div>
      <div>
        <div className="hud-streak__title font-display" role="status">
          {count === 1 ? "Elimination" : streakTitle(count)}
        </div>
        <div className="hud-streak__details">
          <span>{bonus ? `+${bonus} bonus` : `+${KILL_POINTS} pts`}</span>
          <span>{(Math.ceil(ms / 100) / 10).toFixed(1)}s</span>
        </div>
      </div>
      <div className="hud-streak__time" style={{ transform: `scaleX(${ms / STREAK_WINDOW_MS})` }} />
    </div>
  );
}

export function HUD({
  onLeave,
  startingWeapon,
  openingSeconds,
  staked = true,
  editing = false,
  practice = false,
}: {
  onLeave: () => void;
  startingWeapon?: number;
  openingSeconds?: number;
  staked?: boolean;
  /** The walkthrough: it runs until it is done, so no clock is shown. */
  practice?: boolean;
  /**
   * Drawn by the layout editor: the same HUD, in the same places, with nothing
   * live under it. Hidden controls show faint so they can be found again.
   */
  editing?: boolean;
}) {
  const [s, setS] = useState<HudState>(() => {
    const weapon = startingWeapon === undefined ? undefined : WEAPONS[startingWeapon];
    return weapon ? {
      ...hudStore,
      timeLeft: openingSeconds ?? hudStore.timeLeft,
      killFeed: [],
      tip: undefined,
      weapon: weapon.name,
      weaponKind: weapon.kind,
      mag: weapon.kind === "MELEE" ? -1 : weapon.magazine,
      reserve: weapon.kind === "MELEE" ? -1 : weapon.reserve,
    } : { ...hudStore };
  });
  const [muted, setMuted] = useState(sfx.muted);
  const [confirmLeave, setConfirmLeave] = useState(false);
  const [scoresOpen, setScoresOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const helpId = useId();
  const hitFrame = useRef<HTMLDivElement>(null);
  const [killNotice, setKillNotice] = useState(0);
  const previousKills = useRef(s.kills);
  const inputMode = useInputMode();
  const touchControls = editing || inputMode === "touch";
  useArenaControls({
    enabled: !editing,
    blocked: confirmLeave || scoresOpen || helpOpen,
    onMenu: () => {
      if (helpOpen) { setHelpOpen(false); return; }
      setScoresOpen(false);
      setConfirmLeave(open => !open);
    },
    onScores: () => { if (!confirmLeave && !helpOpen) setScoresOpen(open => !open); },
    onHelp: () => { setConfirmLeave(false); setScoresOpen(false); setHelpOpen(true); },
  });

  // Set an already-mounted element directly on impact. A burst extends one
  // warning instead of flashing the entire screen once per pellet.
  useEffect(() => {
    const frame = hitFrame.current;
    if (editing || !frame) return;
    let timer = 0;
    const hit: NonNullable<typeof matchPresentation.hit> = (side, hp) => {
      frame.dataset.side = side;
      frame.dataset.critical = String(hp <= 30);
      frame.hidden = false;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => { frame.hidden = true; }, 420);
    };
    matchPresentation.hit = hit;
    return () => {
      window.clearTimeout(timer);
      if (matchPresentation.hit === hit) matchPresentation.hit = undefined;
    };
  }, [editing]);
  useEffect(() => {
    if (s.kills > previousKills.current) setKillNotice(s.kills - previousKills.current);
    previousKills.current = s.kills;
    const timer = window.setTimeout(() => setKillNotice(0), 1200);
    return () => clearTimeout(timer);
  }, [s.kills]);
  useSettings(); // re-render when the player edits their HUD layout

  const lay = (id: HudControlId) => hudStyle(id, editing);

  // Polled, but only redrawn when something shown has changed: a copy every
  // tick re-rendered the whole HUD fourteen times a second while standing still.
  // Checked every frame, so a hit shows on the bar in the frame it lands.
  useEffect(() => {
    let last = "";
    let raf = 0;
    const tick = () => {
      raf = requestAnimationFrame(tick);
      const feed = hudStore.killFeed;
      const sig = `${JSON.stringify({
        ...hudStore,
        hp: Math.ceil(hudStore.hp),
        fuel: Math.ceil(hudStore.fuel),
        killFeed: 0,
        map: 0,
      })}|${feed.length}|${feed[0]?.id ?? ""}`;
      if (sig === last) return;
      last = sig;
      setS({ ...hudStore, killFeed: [...feed] });
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  const toggleMute = () => {
    sfx.unlock();
    const next = !muted;
    updateSettings({ soundOn: !next }); // keeps the persisted settings store in sync
    setMuted(next);
  };

  const zoom = (dir: number) => {
    sfx.play("click");
    arenaInput.zoom = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, arenaInput.zoom + dir * 0.15));
  };

  // The cutlass is out: the aim stick becomes the slash button (never in the
  // layout editor, which lays out the stick).
  const blade = s.weaponKind === "MELEE" && !editing;
  const magazine = WEAPONS.find(w => w.kind === s.weaponKind)?.magazine ?? 1;
  const empty = s.mag === 0;
  const lowAmmo = s.mag > 0 && s.mag <= Math.ceil(magazine * .2);
  const ammoState = s.reloading ? "RELOADING" : empty && s.reserve === 0 ? "OUT · FIND AMMO" : empty ? "EMPTY" : lowAmmo ? "LOW AMMO" : s.mag < 0 ? "MELEE" : "READY";
  const timeStr = `${Math.floor(s.timeLeft / 60)}:${String(s.timeLeft % 60).padStart(2, "0")}`;

  return (
    // Edge to edge, like the arena under it. It used to be held inside the
    // safe area, which on a phone with the camera in the middle of the long
    // edge pulled every control and the hit flash in by the camera's width,
    // along the whole edge — a frame inside the screen. The controls live in
    // the corners and the camera does not, so nothing is covered.
    <div
      className="hud-readouts field-surface"
      data-input-mode={inputMode}
      style={{
        position: "absolute",
        inset: 0,
        pointerEvents: "none",
        zIndex: 20,
      }}
    >
      {!editing && <div ref={hitFrame} className="hud-hit-frame" aria-hidden="true" hidden />}
      {s.alive && killNotice > 0 && !s.streak && !editing && <div className="hud-kill-notice font-display" role="status">ELIMINATION +{killNotice}</div>}
      {/* top-left: avatar + health bar + rocket bar + lives */}
      <div className="hud-status-row">
        <div data-hud-control="status" className="panel hud-live" style={{ padding: "8px 10px", display: "flex", gap: 10, alignItems: "center", ...lay("status") }}>
          <Badge size={44} />
          <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <FieldIcon name="health" size={22} />
              <Bar label="Health" value={s.hp} max={s.maxHp} width={168} height="calc(var(--text-caption) + var(--space-3))" color="var(--meter-health)" />
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <FieldIcon name="fuel" size={22} />
              <Bar
                label={s.lowFuel ? "Low fuel" : "Jet fuel"}
                value={s.fuel}
                max={s.maxFuel}
                width={168}
                height="calc(var(--text-caption) + var(--space-3))"
                color={s.lowFuel ? "var(--meter-health)" : "var(--meter-fuel)"}
              />
            </div>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 1 }}>
              <Lives count={s.lives} max={s.maxLives} />
              <span style={{ display: "inline-flex", alignItems: "center", gap: 4, fontSize: "var(--text-caption)", color: "var(--bone-dim)" }}>
                <Icon name="score" size={10} /> {s.score}
                <Icon name="kills" size={10} style={{ marginLeft: 4 }} /> {s.kills}
              </span>
            </div>
          </div>
          <button
            onClick={toggleMute}
            className="btn"
            style={{ pointerEvents: "auto", width: 34, height: 30, padding: 0, display: "grid", placeItems: "center", alignSelf: "flex-start" }}
            title={muted ? "Unmute" : "Mute"}
          >
            <Icon name={muted ? "sound-off" : "sound-on"} size={15} />
          </button>
        </div>
        {s.streak && !editing && (
          <div className="hud-streak-slot">
            <StreakMeter key={s.streak.expiresAt} streak={s.streak} />
          </div>
        )}
      </div>

      <div className="hud-match-controls">
        <div data-hud-control="timer" className="hud-live" style={lay("timer")}>
          {!practice && (
            <div className="panel font-display" style={{ padding: "6px 26px", fontSize: 30, color: "var(--gold-bright)" }}>
              {s.timeLeft < 0 ? "–:––" : timeStr}
            </div>
          )}
          <div data-coach="zone" style={{ marginTop: 6, width: 220 }}>
            <Segments percent={s.zonePercent} />
            <div style={{ fontSize: "var(--text-caption)", color: "var(--bone-dim)", marginTop: 2 }}>
              {s.zoneLabel}: {s.zonePercent}%
            </div>
          </div>
        </div>
        {touchControls && <button
          type="button"
          className="btn hud-weapon-swap"
          data-coach="switch"
          data-hud-control="swap"
          aria-label="Switch weapon"
          onPointerDown={(e) => {
            e.preventDefault();
            sfx.play("click");
            arenaInput.wantSwitch = true;
          }}
          onClick={(e) => { if (e.detail === 0) arenaInput.wantSwitch = true; }}
          style={lay("swap")}
        >
          <ItemArt kind={s.weaponKind as WeaponKind} height={15} maxWidth={38} />
          <span className="font-display">{s.weapon.toUpperCase()}</span>
          <Icon name="swap" size={13} />
        </button>}
      </div>

      {/* top-right: minimap */}
      <div data-hud-control="minimap" className="panel hud-live" style={{ position: "absolute", top: 12, right: 16, padding: 5, ...lay("minimap") }}>
        <MiniMap />
        <div style={{ fontSize: 12, color: "var(--bone-dim)", textAlign: "center", letterSpacing: 2, marginTop: 2 }}>
          MAP, {s.playerCount} RATS
        </div>
      </div>

      {/* Left of the minimap, not under it.

          This sat at top:118, right:16 — tucked into the gap between the minimap
          above and the kill feed below, on numbers measured when every panel was
          a hairline border. The plates gave .panel a 13px cast rim on all four
          sides, so the minimap grew 26px taller and its box came down to y=148.
          The centre of this button is y=146. Two pixels — and the one pixel a
          click aims at was inside the minimap, so elementFromPoint returned the
          map and leaving a match with real money in it silently did nothing.

          It only looked flaky because touch rescued it: Chrome adjusts a tap to
          the nearest clickable element within a radius, so a finger still found
          the button and a mouse never did — which is why the suite failed on the
          phone one run and the desktop the next.

          Moved out of that gap rather than re-tuned into it. The space between
          two panels whose heights depend on their own content is not somewhere
          to keep a button. */}
      {touchControls && <button
        onClick={() => {
          sfx.play("click");
          setConfirmLeave(true);
        }}
        className="btn"
        style={{
          position: "absolute",
          top: 12,
          right: 216,
          pointerEvents: "auto",
          fontSize: 12,
          padding: "6px 12px",
          display: "flex",
          alignItems: "center",
          gap: 6,
        }}
      >
        {/* "Quit", not "Leave". The owner went looking for a way out of a match
            and did not find one, with this on screen the whole time — a word
            people scan past next to a word they scan for. */}
        <Icon name="power" size={12} /> Quit
      </button>}

      {/* Real money is in the pool, so leaving is a decision, not a stray tap. */}
      {confirmLeave && (
        <div
          className="scrim"
          style={{ pointerEvents: "auto", zIndex: 40 }}
          onClick={() => setConfirmLeave(false)}
        >
          <div
            className="panel fade-in"
            role="dialog"
            aria-modal="true"
            aria-label="Quit the match"
            onClick={(e) => e.stopPropagation()}
            style={{ width: 430, padding: 20, textAlign: "center" }}
          >
            <div className="font-display" style={{ fontSize: 22, marginBottom: 8 }}>
              Quit the match?
            </div>
            <p className="quit-copy">
              {staked
                ? "You keep your points. The match continues and your stake stays in the pool."
                : practice ? "Your practice round will end." : "Only completed rounds earn leaderboard points."}
            </p>
            <div className="quit-actions">
              <button className="btn" onClick={() => setConfirmLeave(false)}>Keep Fighting</button>
              <button className="btn btn--primary" onClick={onLeave}>Quit Game</button>
            </div>
          </div>
        </div>
      )}

      {!editing && s.alive && s.tip && <div role="status" className="hud-tip">{s.tip.text}</div>}
      {/* kill feed */}
      <div data-hud-control="killfeed" className="panel hud-feed hud-live" style={{ position: "absolute", top: 158, right: 16, width: 200, padding: "8px 10px", fontSize: 13, ...lay("killfeed") }}>
        {s.killFeed.length === 0 && <div style={{ color: "var(--bone-dim)" }}>No kills yet…</div>}
        {s.killFeed.map((k) => (
          <div key={k.id} style={{ whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            <span style={{ color: "var(--bone)" }}>{k.killer}</span>
            <span style={{ color: "var(--bone-dim)" }}> killed </span>
            <span style={{ color: "var(--loss)" }}>{k.victim}</span>
          </div>
        ))}
      </div>

      {!s.alive && !editing && s.selfKO && performance.now() < s.selfKO.until && (
        <div key={s.selfKO.until} className="hud-self-ko font-display" role="status"
          style={{ left: s.selfKO.x + "%", top: s.selfKO.y + "%", transform: `translate(-50%, -50%) rotate(${s.selfKO.angle}deg)` }}>
          SUICIDE!
        </div>
      )}

      {/* dead overlay */}
      {!s.alive && !editing && (
        <div
          className="font-display"
          style={{
            position: "absolute",
            inset: 0,
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            color: "var(--loss)",
            fontSize: 44,
            textShadow: "0 3px 10px #000",
          }}
        >
          RESPAWNING IN {s.respawnIn}
        </div>
      )}

      {/* left thumb: move / flick-jump / hold-to-jetpack */}
      {touchControls && <>
      <Joystick
        side="left"
        tweak={lay("move")}
        onChange={(nx, ny, active) => {
          const mag = Math.hypot(nx, ny);
          arenaInput.moveX = active ? Math.max(-1, Math.min(1, nx)) : 0;
          arenaInput.dirX = active ? nx : 0;
          arenaInput.dirY = active ? ny : 0;
          arenaInput.thrusting = active && mag > 0.55;
          // Down on the stick is a duck, whether or not you are also walking —
          // the old `Math.abs(nx) < 0.5` meant a rat could only crouch standing
          // perfectly still, so crawling under anything while moving was
          // impossible. Which of the two this becomes is settled in the scene,
          // where "am I on the ground" is actually known: see controlPlayer.
          arenaInput.crouch = active && ny > 0.5;
        }}
      />

      {/* right thumb: aim + fire — or, with the cutlass out, one big slash
          button in the same place. A blade has nothing to aim, and swinging it
          from the small melee key meant tapping a corner button all fight. */}
      {blade ? (
        <SlashPad tweak={lay("aim")} />
      ) : (
      <Joystick
        side="right"
        tweak={lay("aim")}
        onChange={(nx, ny, active) => {
          const st = getSettings();
          const mag = Math.hypot(nx, ny);
          if (active && mag > AIM_AT) {
            arenaInput.aiming = true;
            arenaInput.aimX = nx * st.sensitivity * (st.invertX ? -1 : 1);
            arenaInput.aimY = ny * st.sensitivity * (st.invertY ? -1 : 1);
            // Aim in the inner band, fire at the rim — with hysteresis, so a
            // thumb parked on the threshold does not chatter the trigger.
            arenaInput.firing = st.aimBeforeFire
              ? mag >= (arenaInput.firing ? FIRE_OFF : FIRE_AT)
              : true;
          } else {
            arenaInput.aiming = false;
            arenaInput.firing = false;
          }
        }}
      />
      )}
      </>}

      {!editing && <>
        {touchControls && <button
          type="button"
          className="btn hud-controls-toggle font-display"
          style={{ bottom: touchControls ? 218 : 14 }}
          aria-label="Controls guide"
          title="Controls guide"
          aria-expanded={helpOpen}
          aria-controls={helpId}
          onClick={() => { setScoresOpen(false); setHelpOpen(true); }}
        >?</button>}
        <ControlsGuide id={helpId} open={helpOpen} mode={inputMode} onClose={() => setHelpOpen(false)} />
      </>}

      {/* zoom control (left, above the move stick) */}
      {touchControls && <div data-hud-control="zoom" style={{ position: "absolute", left: 222, bottom: 70, display: "flex", flexDirection: "column", gap: 8, pointerEvents: "auto", ...lay("zoom") }}>
        <ActionBtn icon="zoom-in" title="Zoom in" size={40} onPress={() => zoom(1)} />
        <ActionBtn icon="zoom-out" title="Zoom out" size={40} onPress={() => zoom(-1)} />
      </div>}

      {/* Touch keeps drag-to-throw and reload. Desktop has no combat buttons. */}
      {touchControls && <div data-hud-control="grenade" className="hud-action-slot hud-action-slot--grenade" style={{ position: "absolute", right: 222, bottom: 132, pointerEvents: "auto", ...lay("grenade") }}>
        <ThrowPad count={s.grenades} />
      </div>}
      {touchControls && <div data-hud-control="reload" className="hud-action-slot hud-action-slot--reload" style={{ position: "absolute", right: 222, bottom: 70, pointerEvents: "auto", ...lay("reload") }}>
        <ActionBtn icon="reload" title="Reload" size={44} onPress={() => (arenaInput.wantReload = true)} />
      </div>}

      <div data-hud-control="weapon" className={`panel hud-live hud-ammo ${empty ? "hud-ammo--empty" : lowAmmo ? "hud-ammo--low" : ""}`} style={{ position: "absolute", right: 16, bottom: touchControls ? 216 : 16, ...lay("weapon") }}>
        <ItemArt kind={s.weaponKind as WeaponKind} height={28} maxWidth={65} />
        <div className="hud-ammo__readout">
          <span className="font-display" style={{ fontSize: "var(--text-caption)" }}>{s.weapon}</span>
          {s.mag >= 0 && <div className="hud-ammo__numbers" aria-label={`${s.mag} loaded, ${s.reserve} in reserve`}>
            <FieldIcon name="ammo" size={24} />
            <strong>{s.mag}</strong><span>/ {s.reserve}</span>
          </div>}
          <div className="hud-ammo__state" role="status">{ammoState}</div>
          {!touchControls && <span className="hud-gas" aria-label={`${s.grenades} gas grenades`}><FieldIcon name="gas" size={18} /> {s.grenades}</span>}
        </div>
        {s.mag >= 0 && <div className={`hud-magazine ${s.reloading ? "hud-magazine--reload" : ""}`} aria-label="Magazine">
          <span style={{ width: `${Math.max(0, s.mag / magazine) * 100}%` }} />
        </div>}
      </div>
      {touchControls && <button data-hud-control="scores" className="btn hud-scores-toggle" style={lay("scores")} aria-expanded={scoresOpen} onClick={() => setScoresOpen(!scoresOpen)}>Scores</button>}
      {scoresOpen && <div className="panel hud-scoreboard" role="dialog" aria-label="Live scores">
        <div className="hud-scoreboard__heading"><strong className="font-display">Live Scores</strong><button className="btn" onClick={() => setScoresOpen(false)}>Close scores</button></div>
        {/* Every rat with its place, and the player's own line pinned under
            the list however far down it is (owner, 2026-10-14). */}
        <div className="hud-scoreboard__rows"><table><colgroup><col className="hud-scoreboard__place" /><col /><col className="hud-scoreboard__num" /><col className="hud-scoreboard__num" /></colgroup><thead><tr><th>#</th><th>Rat</th><th>Score</th><th>Kills</th></tr></thead><tbody>
          {matchPresentation.standings.map((row, i) => <tr key={i} className={row.self ? "is-self" : undefined}><td>{i + 1}</td><td>{row.name}</td><td>{row.score}</td><td>{row.kills}</td></tr>)}
        </tbody></table></div>
        {(() => {
          const i = matchPresentation.standings.findIndex((row) => row.self);
          const me = matchPresentation.standings[i];
          return me ? <table className="hud-scoreboard__you"><colgroup><col className="hud-scoreboard__place" /><col /><col className="hud-scoreboard__num" /><col className="hud-scoreboard__num" /></colgroup><tbody><tr className="is-self"><td>{i + 1}</td><td>You</td><td>{me.score}</td><td>{me.kills}</td></tr></tbody></table> : null;
        })()}
      </div>}
    </div>
  );
}

function Lives({ count, max }: { count: number; max: number }) {
  return (
    <div style={{ display: "flex", gap: 3, alignItems: "center" }}>
      {Array.from({ length: max }).map((_, i) => (
        <div
          key={i}
          title="lives"
          style={{
            width: 9,
            height: 9,
            borderRadius: "50%",
            background: i < count ? "var(--win, #63c26a)" : "#2a251f",
            border: "1px solid var(--stone-edge)",
          }}
        />
      ))}
    </div>
  );
}

function MiniMap() {
  const ref = useRef<HTMLCanvasElement>(null);
  // Eight frames a second, not sixty, and the level drawn once and reused.
  // Redrawing the whole map every frame made the phone re-upload and
  // re-composite this canvas sixty times a second, which on a budget Android
  // cost a third of the game's frame rate (measured 2026-09-26: 14 → 21 fps
  // with it hidden). A radar that moves eight times a second reads the same.
  useEffect(() => {
    const W = 150;
    const H = 84;
    const pad = 4;
    let level: HTMLCanvasElement | null = null;
    let levelOf: unknown = null;
    const draw = () => {
      const c = ref.current;
      if (!c) return;
      const ctx = c.getContext("2d");
      if (!ctx) return;
      const m = hudStore.map;
      const sx = (W - pad * 2) / m.w;
      const sy = (H - pad * 2) / m.h;
      const X = (x: number) => pad + x * sx;
      const Y = (y: number) => pad + y * sy;
      if (!level || levelOf !== m.platforms) {
        level = document.createElement("canvas");
        level.width = W;
        level.height = H;
        const lc = level.getContext("2d")!;
        lc.fillStyle = "rgba(10,12,13,0.9)";
        lc.fillRect(0, 0, W, H);
        lc.fillStyle = "rgba(150,130,90,0.4)";
        for (const p of m.platforms) lc.fillRect(X(p.x - p.w / 2), Y(p.y - p.h / 2), Math.max(1, p.w * sx), Math.max(1, p.h * sy));
        levelOf = m.platforms;
      }
      ctx.clearRect(0, 0, W, H);
      ctx.drawImage(level, 0, 0);
      ctx.strokeStyle = "rgba(240,205,110,0.85)";
      ctx.lineWidth = 1;
      for (const z of m.zones) ctx.strokeRect(X(z.x - z.w / 2), Y(z.y - z.h / 2), z.w * sx, z.h * sy);
      ctx.strokeStyle = "rgba(233,224,208,0.45)";
      ctx.strokeRect(X(m.view.x), Y(m.view.y), m.view.w * sx, m.view.h * sy);
      ctx.fillStyle = "#e5484d";
      for (const e of m.enemies) {
        if (e.observationOnly) continue;
        ctx.beginPath();
        ctx.arc(X(e.x), Y(e.y), 2.4, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = "#63c26a";
      ctx.beginPath();
      ctx.arc(X(m.self.x), Y(m.self.y), 3.4, 0, Math.PI * 2);
      ctx.fill();
    };
    draw();
    const id = window.setInterval(draw, 125);
    return () => window.clearInterval(id);
  }, []);
  return <canvas ref={ref} width={150} height={84} style={{ display: "block", borderRadius: 4 }} />;
}

/**
 * A meter — health, and jetpack fuel.
 *
 * It reads its own width off the value, which is all it ever did. What broke it
 * was the frame: `.panel` wears the cast plate as a 13px nine-slice border, and
 * `box-sizing: border-box` is global. A 14px-tall bar with a 13px border top and
 * bottom has a content box of *zero*, so the fill inside it was laid out at zero
 * height and painted nothing. Both bars sat on screen as empty slots at full
 * health and a full tank, which is exactly the "doesn't seem to refill" the
 * owner reported — they were never filling, at any value, ever.
 *
 * The plate scales rather than crops, so the fix is to ask for a thinner one and
 * leave room inside it for the thing the bar is for. --bw is the whole knob:
 * 4px of rim, and the rest is fill.
 */
function Bar({
  label,
  value,
  max,
  width,
  color,
  height = 18,
}: {
  label: string;
  value: number;
  max: number;
  width: number;
  color: string;
  height?: CSSProperties["height"];
}) {
  const pct = Math.max(0, Math.min(100, (value / max) * 100));
  return (
    <div
      className="panel hud-meter"
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={max}
      aria-valuenow={Math.max(0, Math.min(max, value))}
      style={
        {
          width,
          height,
          padding: 0,
          overflow: "hidden",
          ["--bw"]: "4px",
          ["--face"]: "var(--meter-track)",
        } as CSSProperties
      }
    >
      <div
        style={{
          height: "100%",
          width: `${pct}%`,
          background: color,
          // A lit edge on the leading end, so a bar that is moving reads as
          // moving rather than as a rectangle that changed length.
          boxShadow: pct > 2 ? "inset -2px 0 0 rgba(255,255,255,0.45)" : "none",
          // No width transition: it re-laid the bar out every frame of every
          // change, and the fuel bar changes all the time you fly.
        }}
      />
      <span className="hud-meter__value">{label} {Math.ceil(value)}</span>
    </div>
  );
}

function Segments({ percent }: { percent: number }) {
  const n = 10;
  const filled = Math.round((percent / 100) * n);
  return (
    <div style={{ display: "flex", gap: 3, justifyContent: "center" }}>
      {Array.from({ length: n }).map((_, i) => (
        <div
          key={i}
          style={{
            width: 16,
            height: 10,
            borderRadius: 2,
            background: i < filled ? (i < 6 ? "var(--blood-bright)" : "var(--gold)") : "#2a251f",
            border: "1px solid var(--stone-edge)",
          }}
        />
      ))}
    </div>
  );
}

function ActionBtn({
  icon,
  title,
  onPress,
  size = 52,
}: {
  icon: IconName;
  title: string;
  onPress: () => void;
  size?: number;
}) {
  return (
    <button
      className="btn"
      title={title}
      aria-label={title}
      onPointerDown={(e) => {
        e.preventDefault();
        sfx.play("click");
        onPress();
      }}
      onClick={(e) => { if (e.detail === 0) onPress(); }}
      style={{
        position: "relative",
        width: size,
        height: size,
        borderRadius: 12,
        padding: 0,
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {icon === "reload" ? <FieldIcon name="ammo" size={Math.round(size * 0.65)} /> : <Icon name={icon} size={Math.round(size * 0.46)} />}
    </button>
  );
}

/**
 * The throw control: press, hold, drag, release.
 *
 * A grenade was a button. You pressed it and one left your hand along whatever
 * the aim stick happened to be doing, at a speed you had no say in — which on a
 * map this size meant a throw was a guess, and a guess with a blast radius is
 * a way to kill yourself. It is an aimed weapon now, and this is its stick.
 *
 * Drag *towards where you want it to land*: the direction of the drag is the
 * direction of the throw, and how far you drag is how hard. The arc is drawn
 * out in the world while you hold, so the distance is measured on the level
 * rather than guessed from a thumb position. Let go to throw; slide back to
 * the centre first and it is a soft drop at your own feet. A press with no
 * drag at all still throws, exactly as the button did.
 *
 * DRAG_MAX is in stage units, so the reach of the control is the same fraction
 * of the screen on a phone as on a desktop.
 */
function ThrowPad({ count }: { count: number }) {
  const DRAG_MAX = 108;
  const SIZE = 54;
  const [drag, setDrag] = useState<{ x: number; y: number } | null>(null);
  const origin = useRef<{ x: number; y: number } | null>(null);
  const empty = count <= 0;

  // Stage units, not CSS pixels: the stage is letterboxed and scaled, so a raw
  // clientX delta would make the control reach further on a big screen than a
  // small one. Measuring the pad's own on-screen size against its known stage
  // size gives the scale without having to know anything about the letterbox.
  const scaleRef = useRef(1);

  const end = (throwIt: boolean) => {
    if (origin.current) {
      if (throwIt && !empty) {
        // Keep the release independent of drag state until the scene consumes it.
        arenaInput.nadeRelease = arenaInput.nadeDragging
          ? { x: arenaInput.nadeX, y: arenaInput.nadeY, power: arenaInput.nadePower }
          : null;
        arenaInput.wantGrenade = true;
      }
      arenaInput.nadeAiming = false;
      arenaInput.nadeDragging = false;
    }
    origin.current = null;
    setDrag(null);
  };

  return (
    <div
      title="Throw — hold and drag to aim"
      onPointerDown={(e) => {
        e.preventDefault();
        (e.target as HTMLElement).setPointerCapture(e.pointerId);
        sfx.unlock();
        sfx.play("click");
        const r = e.currentTarget.getBoundingClientRect();
        scaleRef.current = r.width / SIZE || 1;
        origin.current = { x: e.clientX, y: e.clientY };
        setDrag({ x: 0, y: 0 });
        // Before the thumb has moved there is no direction to report, and
        // reporting one anyway is what threw grenades backwards: this used to
        // copy arenaInput.aimX, which is the aim STICK's last resting value and
        // has nothing to do with which way the rat is facing. The scene knows
        // the facing; it uses it whenever nadeDragging is false.
        arenaInput.nadePower = NADE_TAP_POWER;
        arenaInput.nadeDragging = false;
        arenaInput.nadeAiming = true;
      }}
      onPointerMove={(e) => {
        const o = origin.current;
        if (!o) return;
        const dx = (e.clientX - o.x) / scaleRef.current;
        const dy = (e.clientY - o.y) / scaleRef.current;
        const mag = Math.hypot(dx, dy);
        setDrag({ x: dx, y: dy });
        if (mag < 6) {
          // Still effectively on the button — keep the tap throw.
          arenaInput.nadeDragging = false;
          arenaInput.nadePower = NADE_TAP_POWER;
          return;
        }
        arenaInput.nadeDragging = true;
        arenaInput.nadeX = dx / mag;
        arenaInput.nadeY = dy / mag;
        arenaInput.nadePower = Math.min(1, mag / DRAG_MAX);
      }}
      onPointerUp={() => end(true)}
      onPointerCancel={() => end(false)}
      style={{
        position: "relative",
        width: SIZE,
        height: SIZE,
        touchAction: "none",
        opacity: empty ? 0.45 : 1,
      }}
    >
      {/* The stalk: drawn from the button towards where the throw is going, so
          the control shows its own state even before you look at the arc. */}
      {drag && Math.hypot(drag.x, drag.y) > 6 && (
        <div
          style={{
            position: "absolute",
            left: "50%",
            top: "50%",
            width: Math.min(DRAG_MAX, Math.hypot(drag.x, drag.y)),
            height: 4,
            marginTop: -2,
            transformOrigin: "0 50%",
            transform: `rotate(${Math.atan2(drag.y, drag.x)}rad)`,
            background: "linear-gradient(90deg, rgba(216,173,78,0.9), rgba(255,106,58,0.95))",
            boxShadow: "0 0 10px rgba(240,205,110,0.6)",
            borderRadius: 2,
            pointerEvents: "none",
          }}
        />
      )}
      <button
        className="btn"
        tabIndex={-1}
        style={{
          width: SIZE,
          height: SIZE,
          borderRadius: 12,
          padding: 0,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          pointerEvents: "none",
        }}
      >
        <FieldIcon name="gas" size={Math.round(SIZE * 0.62)} />
      </button>
      <span
        style={{
          position: "absolute",
          top: -4,
          right: -4,
          background: "var(--blood-bright)",
          color: "#fff",
          borderRadius: 9,
          fontSize: "var(--text-caption)",
          minWidth: 18,
          textAlign: "center",
          padding: "0 4px",
          pointerEvents: "none",
        }}
      >
        {count}
      </span>
    </div>
  );
}

/** The sticks' ring, in stage units. Bigger than it was (150): the owner found them small. */
export const STICK_BASE = 180;

function Joystick({
  side,
  onChange,
  tweak,
}: {
  side: "left" | "right";
  onChange: (nx: number, ny: number, active: boolean) => void;
  tweak?: CSSProperties;
}) {
  const baseRef = useRef<HTMLDivElement>(null);
  const knobRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef(false);
  // Where the thumb first landed. THIS is the stick's centre for the life of the
  // gesture — see below.
  const originRef = useRef({ x: 0, y: 0 });
  // Screen pixels per stage unit for this gesture: the stage is scaled to the
  // screen, and the player may have resized the stick in the layout editor.
  const scaleRef = useRef(1);
  const rectRef = useRef({ left: 0, top: 0 });
  const BASE = STICK_BASE;
  const RADIUS = BASE / 2;
  const KNOB = 70;
  // A shorter throw than the ring is wide, because the stick is measured from
  // wherever the thumb went down rather than from the middle: you need to be
  // able to reach full deflection without running out of glass.
  const THROW = 60;

  /**
   * The knob is moved straight on the element, never through React state.
   *
   * It used to be state: every pointer move re-rendered the stick, and on a
   * phone already short of frames the knob visibly trailed the thumb — the
   * "stiff" the owner felt. A transform written directly lands on the next
   * frame with nothing in between.
   */
  const place = (x: number, y: number, held: boolean) => {
    const k = knobRef.current;
    if (!k) return;
    k.style.transition = held ? "none" : "transform 0.14s ease-out";
    k.style.transform = `translate(${x}px, ${y}px)`;
    k.dataset.held = held ? "1" : "";
  };

  const local = (clientX: number, clientY: number) => ({
    x: (clientX - rectRef.current.left) / scaleRef.current,
    y: (clientY - rectRef.current.top) / scaleRef.current,
  });

  /**
   * Stroke, not point: wherever the thumb lands is zero, and the vector is
   * measured from there. Put it down and nothing happens; slide, and the rat
   * goes.
   */
  const handle = (px: number, py: number) => {
    let dx = px - originRef.current.x;
    let dy = py - originRef.current.y;
    const mag = Math.hypot(dx, dy);
    if (mag > THROW) {
      dx = (dx / mag) * THROW;
      dy = (dy / mag) * THROW;
    }
    place(originRef.current.x - RADIUS + dx, originRef.current.y - RADIUS + dy, true);
    onChange(dx / THROW, dy / THROW, true);
  };

  const begin = (px: number, py: number) => {
    // Clamped into the ring, so a press on the very edge still leaves somewhere
    // to stroke back toward.
    let ox = px - RADIUS;
    let oy = py - RADIUS;
    const mag = Math.hypot(ox, oy);
    const lim = RADIUS - 20;
    if (mag > lim) {
      ox = (ox / mag) * lim;
      oy = (oy / mag) * lim;
    }
    originRef.current = { x: ox + RADIUS, y: oy + RADIUS };
    place(ox, oy, true);
    onChange(0, 0, true);
  };

  const end = () => {
    activeRef.current = false;
    place(0, 0, false);
    onChange(0, 0, false);
  };

  return (
    <div
      ref={baseRef}
      className="hud-stick-base"
      // Named so the stick can be addressed the same way in the live HUD as in
      // the layout editor.
      data-hud-control={side === "left" ? "move" : "aim"}
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        sfx.unlock();
        const r = e.currentTarget.getBoundingClientRect();
        scaleRef.current = r.width / BASE || 1;
        rectRef.current = { left: r.left, top: r.top };
        activeRef.current = true;
        const p = local(e.clientX, e.clientY);
        begin(p.x, p.y);
      }}
      onPointerMove={(e) => {
        if (!activeRef.current) return;
        const p = local(e.clientX, e.clientY);
        handle(p.x, p.y);
      }}
      onPointerUp={end}
      onPointerCancel={end}
      style={
        {
          position: "absolute",
          bottom: 22,
          [side]: 22,
          width: BASE,
          height: BASE,
          pointerEvents: "auto",
          touchAction: "none",
          ...tweak,
        } as CSSProperties
      }
    >
      <div ref={knobRef} className="hud-stick-knob" style={{ left: RADIUS - KNOB / 2, top: RADIUS - KNOB / 2, width: KNOB, height: KNOB }} />
    </div>
  );
}

/**
 * The right thumb while the cutlass is out: one big button where the aim stick
 * was, the same size and wherever the player put the stick. Every tap is one
 * slash; held past a moment, it keeps slashing at the blade's quickest.
 */
function SlashPad({ tweak }: { tweak?: CSSProperties }) {
  const held = useRef(0);
  const stop = () => {
    window.clearTimeout(held.current);
    window.clearInterval(held.current);
    held.current = 0;
  };
  useEffect(() => {
    // Whatever the stick was doing when the blade came out stops here.
    arenaInput.aiming = false;
    arenaInput.firing = false;
    return stop;
  }, []);
  return (
    <button
      className="hud-slash"
      data-coach="slash"
      title="Slash"
      onPointerDown={(e) => {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        sfx.unlock();
        arenaInput.wantMelee = true;
        stop();
        // Repeats only once the press has been held a moment, so a quick tap is
        // exactly one slash however fast the taps come.
        held.current = window.setTimeout(() => {
          arenaInput.wantMelee = true;
          held.current = window.setInterval(() => (arenaInput.wantMelee = true), BLADE_HOLD_REPEAT_MS);
        }, 220);
      }}
      onPointerUp={stop}
      onPointerCancel={stop}
      style={
        {
          position: "absolute",
          bottom: 22,
          right: 22,
          width: STICK_BASE,
          height: STICK_BASE,
          padding: 0,
          pointerEvents: "auto",
          touchAction: "none",
          ...tweak,
        } as CSSProperties
      }
    >
      {/* A blade's cut, not a weapon: the stone plate and the knife icon read
          as another fire button (a tester mistook it for shooting). */}
      <svg viewBox="0 0 100 100" width="74%" height="74%" aria-hidden="true">
        <defs>
          <linearGradient id="slash-edge" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0" stopColor="#fff4dc" stopOpacity="0" />
            <stop offset="0.45" stopColor="#fff4dc" />
            <stop offset="1" stopColor="#ffd27a" />
          </linearGradient>
        </defs>
        <path d="M10 90 C 30 74, 56 48, 92 8 C 72 56, 42 80, 10 90 Z" fill="url(#slash-edge)" />
        <path d="M28 90 C 44 80, 62 64, 80 42" stroke="#fff4dc" strokeOpacity="0.8" strokeWidth="7" strokeLinecap="round" fill="none" />
        <path d="M8 68 C 22 58, 36 44, 52 26" stroke="#fff4dc" strokeOpacity="0.6" strokeWidth="6" strokeLinecap="round" fill="none" />
      </svg>
    </button>
  );
}
