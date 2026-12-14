import { useEffect, useRef, useState } from "react";
import { controllerCapture, controllerKeys, rawGamepads, saveControllerProfile, clearControllerProfile, updateControllerStatus, useControllerStatus, type ControllerProfile } from "./gamepads";

export const OPEN_CONTROLLER_SETUP = "ratpool:controller-setup";
export function ControllerSettings() {
  const status = useControllerStatus();
  return <div className="controller-settings">
    <strong className="font-display">Controller</strong>
    <p role="status">{status.state === "ready" ? `Connected: ${status.name}${status.custom ? " (custom layout)" : ""}` : status.state === "setup" ? `Detected: ${status.name}. Set up its buttons to use it.` : status.state === "unavailable" ? "This browser is not exposing controller input." : "Connect your pad, click the game once, then press and release a pad button."}</p>
    {status.state === "ready" && <p>D-pad / left stick: navigate · A / Cross: select · B / Circle: back · LB / RB: previous / next control</p>}
    <button type="button" className="btn" onClick={() => window.dispatchEvent(new Event(OPEN_CONTROLLER_SETUP))}>Controller setup / test</button>
  </div>;
}

export function ControllerSetup({ open, onClose }: { open: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const draft = useRef<ControllerProfile | null>(null);
  const baseline = useRef<number[]>([]);
  const [step, setStep] = useState(-1);
  const [sample, setSample] = useState({ name: "", axes: [] as number[], pressed: [] as number[], standard: false });
  const [saved, setSaved] = useState(false);
  const status = useControllerStatus();
  const capturing = step >= 0 && step < controllerKeys.length;

  useEffect(() => {
    const el = dialog.current;
    if (open && !el?.open) { setStep(-1); setSaved(false); el?.showModal(); }
    if (!open && el?.open) el.close();
  }, [open]);
  useEffect(() => {
    controllerCapture.active = open && capturing;
    return () => { controllerCapture.active = false; };
  }, [open, capturing]);

  useEffect(() => {
    if (!open) return;
    let raf = 0;
    let last = 0;
    let neutral = false;
    const poll = (now: number) => {
      raf = requestAnimationFrame(poll);
      const pads = rawGamepads();
      const pad = capturing && draft.current ? pads.find(p => p.id === draft.current!.id) : pads.find(p => p.index === status.index) || pads[0];
      if (now - last > 100) {
        last = now;
        setSample(pad ? { name: pad.id, axes: pad.axes.map(v => Math.round(v * 100) / 100), pressed: pad.buttons.flatMap((b, i) => b.pressed || b.value > .5 ? [i + 1] : []), standard: pad.mapping === "standard" } : { name: "", axes: [], pressed: [], standard: false });
      }
      if (!capturing || !pad || !draft.current) return;
      const base = baseline.current;
      const down = pad.buttons.some(b => b.pressed || b.value > .5);
      const delta = pad.axes.map((v, i) => v - (base[i] ?? 0));
      if (!down && delta.every(v => Math.abs(v) < .2)) neutral = true;
      if (!neutral) return;
      const task = controllerKeys[step];
      let found = false;
      if (task.target === "axis") {
        const index = delta.findIndex((v, i) => Math.abs(v) > .65 && !draft.current!.axes.some(a => a?.index === i));
        if (index >= 0) { draft.current.axes[task.index] = { index, sign: delta[index] < 0 ? -1 : 1 }; found = true; }
      } else {
        const index = pad.buttons.findIndex(b => b.pressed || b.value > .5);
        if (index >= 0) { draft.current.buttons[task.index] = { kind: "button", index }; found = true; }
        else {
          const axis = delta.findIndex((v, i) => Math.abs(v) > (task.index >= 12 ? .25 : .65) && !draft.current!.axes.some(a => a?.index === i));
          if (axis >= 0) {
            draft.current.buttons[task.index] = { kind: "axis", index: axis, rest: base[axis] ?? 0, sign: delta[axis] < 0 ? -1 : 1, ...(task.index >= 12 ? { target: pad.axes[axis] } : {}) };
            found = true;
          }
        }
      }
      if (found) { neutral = false; setStep(n => n + 1); }
    };
    raf = requestAnimationFrame(poll);
    return () => cancelAnimationFrame(raf);
  }, [open, step, capturing, status.index]);

  const start = () => {
    const pad = rawGamepads().find(p => p.index === status.index) || rawGamepads()[0];
    if (!pad) return;
    baseline.current = [...pad.axes];
    draft.current = { id: pad.id, axes: Array(4).fill(null), buttons: Array(17).fill(null) };
    setSaved(false);
    setStep(0);
  };
  const completed = step === controllerKeys.length;
  const canSave = !!draft.current?.buttons[0] && !!draft.current?.buttons[1];
  return <dialog ref={dialog} className="panel controller-dialog" aria-labelledby="controller-setup-title" onClose={onClose} onCancel={onClose}>
    <div className="controller-dialog__heading"><h2 id="controller-setup-title" className="font-display">Controller setup</h2><button type="button" className="btn" onClick={onClose} aria-label="Close controller setup">Close</button></div>
    <p role="status">{sample.name || "No controller visible yet. Connect it, click the game, then press and release a pad button."}</p>
    {sample.name && <>
      <p>{sample.standard ? "The browser supplies a standard layout. You can play directly or remap it below." : "This pad needs a layout. The guided setup records your sticks and buttons on this browser."}</p>
      <div className="controller-raw" aria-label="Live controller input">Buttons pressed: {sample.pressed.join(", ") || "none"}<br />Axes: {sample.axes.map((v, i) => `${i + 1}: ${v}`).join(" · ") || "none"}</div>
      {capturing ? <section className="controller-capture" aria-live="polite"><p>Step {step + 1} of {controllerKeys.length}</p><h3>{controllerKeys[step].label}</h3><p>{controllerKeys[step].hint} Release all controls between steps.</p><button type="button" className="btn" onClick={() => setStep(n => n + 1)}>Skip this control</button><button type="button" className="btn" onClick={() => setStep(-1)}>Cancel setup</button></section>
        : completed ? <section><h3>Layout recorded</h3><p>{canSave ? "Save this layout to use the controller in menus and matches." : "Confirm and Back must be mapped. Restart setup to record those buttons."}</p><button type="button" className="btn btn--primary" disabled={!canSave} onClick={() => { saveControllerProfile(draft.current!); updateControllerStatus(); setStep(-1); setSaved(true); }}>Save controller layout</button><button type="button" className="btn" onClick={start}>Restart setup</button></section>
        : <><p>Release all sticks and triggers before starting. Use the mouse for setup buttons while inputs are being recorded.</p><button type="button" className="btn btn--primary" onClick={start}>Start guided setup</button><button type="button" className="btn" onClick={() => { clearControllerProfile(sample.name); updateControllerStatus(); setSaved(false); }}>Reset saved layout</button></>}
      {saved && <p role="status">Layout saved. Close this panel, release the controls, then press a pad button to continue.</p>}
    </>}
  </dialog>;
}
