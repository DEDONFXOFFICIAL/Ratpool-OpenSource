import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  HUD_CONTROLS,
  HUD_SCALE_MAX,
  HUD_SCALE_MIN,
  resetHudControl,
  resetHudLayout,
  updateHudControl,
  useSettings,
  type HudControlId,
} from "@/state/settings";
import { HUD } from "@/arena/HUD";
import { Panel, StoneButton } from "@/ui/widgets";
import { screenToDesignDelta } from "@/ui/Stage";
import { sfx } from "@/audio/sfx";

/**
 * Combat HUD layout editor.
 *
 * The match's own HUD, drawn full screen at its real size with nothing behind
 * it — not a model of it. It used to be a set of stand-in boxes, shrunk into a
 * preview frame, at positions copied by hand from the HUD; they drifted, so a
 * control set here landed somewhere else in the match (the owner found it
 * bunched towards the middle here and at the edges in play). Now the only
 * thing that decides where a control sits is the HUD, in both places.
 *
 * Tap a control to pick it, drag to move it. The small panel in the middle —
 * where the arena is, and no control lives — sizes, fades, hides and resets
 * the one picked. What is stored is still an offset from the shipped position,
 * so "reset" restores the stock layout exactly.
 */
export function HudLayoutEditor({ onClose }: { onClose: () => void }) {
  const s = useSettings();
  const [selected, setSelected] = useState<HudControlId>("move");
  const drag = useRef<{ id: HudControlId; px: number; py: number; dx: number; dy: number } | null>(null);
  const stage = document.querySelector(".stage");

  const meta = HUD_CONTROLS.find((c) => c.id === selected)!;
  const tweak = s.hud[selected];

  // Caught on the way down, before any control sees it: in the editor a stick
  // is something to move, not something to steer with.
  const onDown = (e: React.PointerEvent) => {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-hud-control]");
    const id = el?.dataset.hudControl as HudControlId | undefined;
    if (!id || !HUD_CONTROLS.some((c) => c.id === id)) return;
    e.preventDefault();
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    sfx.play("click");
    setSelected(id);
    drag.current = { id, px: e.clientX, py: e.clientY, dx: s.hud[id].dx, dy: s.hud[id].dy };
  };

  const onMove = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    // Screen pixels are not stage units: the stage is scaled to the screen.
    const moved = screenToDesignDelta(e.clientX - d.px, e.clientY - d.py);
    updateHudControl(d.id, { dx: Math.round(d.dx + moved.dx), dy: Math.round(d.dy + moved.dy) });
  };

  const onUp = () => {
    drag.current = null;
  };

  const editor = (
    <div className="hud-editor field-surface">
      <style>{`.hud-editor [data-hud-control="${selected}"] { outline: 2px solid var(--gold-bright); outline-offset: 4px; }`}</style>
      <div
        className="hud-editing"
        onPointerDownCapture={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        style={{ position: "absolute", inset: 0, touchAction: "none" }}
      >
        <HUD editing onLeave={() => {}} staked={false} />
      </div>

      <Panel className="hud-editor-tools">
        <div className="hud-editor-tools__row">
          <span className="font-display hud-editor-tools__name">{meta.label}</span>
          <StoneButton
            aria-pressed={tweak.visible !== false}
            onClick={() => updateHudControl(selected, { visible: tweak.visible === false })}
            style={{ fontSize: "var(--text-caption)", padding: "6px 12px" }}
          >
            {tweak.visible === false ? "Hidden" : "Shown"}
          </StoneButton>
        </div>
        <Slider
          label="Size"
          value={tweak.scale}
          min={HUD_SCALE_MIN}
          max={HUD_SCALE_MAX}
          step={0.05}
          onChange={(v) => updateHudControl(selected, { scale: v })}
        />
        <Slider
          label="Opacity"
          value={tweak.opacity}
          min={0.25}
          max={1}
          step={0.05}
          onChange={(v) => updateHudControl(selected, { opacity: v })}
        />
        <div className="hud-editor-tools__row">
          <StoneButton
            onClick={() => {
              sfx.play("click");
              resetHudControl(selected);
            }}
            style={{ fontSize: "var(--text-caption)", padding: "6px 12px" }}
          >
            Reset
          </StoneButton>
          <StoneButton
            onClick={() => {
              sfx.play("click");
              resetHudLayout();
            }}
            style={{ fontSize: "var(--text-caption)", padding: "6px 12px" }}
          >
            Reset All
          </StoneButton>
          <StoneButton variant="gold" onClick={onClose} style={{ fontSize: "var(--text-caption)", padding: "6px 18px" }}>
            Done
          </StoneButton>
        </div>
      </Panel>
    </div>
  );

  // Over the whole stage, the size the match is drawn at — not inside the
  // settings screen's margins.
  return stage ? createPortal(editor, stage) : editor;
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (v: number) => void;
}) {
  const pct = `${Math.round(value * 100)}%`;
  return (
    <label className="layout-editor-slider">
      <span style={{ fontSize: "var(--text-caption)", color: "var(--bone-dim)", whiteSpace: "nowrap" }}>{label}</span>
      <input
        type="range"
        aria-valuetext={pct}
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        style={{ width: "100%", minWidth: 0, accentColor: "var(--gold)", minHeight: "var(--control-size)" }}
      />
      <span className="font-display" style={{ minWidth: "4ch", textAlign: "right", color: "var(--gold-bright)", fontSize: "var(--text-body)" }}>
        {pct}
      </span>
    </label>
  );
}
