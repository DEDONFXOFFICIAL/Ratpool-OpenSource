import { useEffect, useRef } from "react";
import type { InputMode } from "./inputMode";

const BINDINGS = [
  ["Move / steer", "A/D or left/right arrows", "Left stick"],
  ["Jump / jetpack", "Hold W, up arrow or Space", "Hold A / Cross or LT / L2"],
  ["Duck / crawl", "S or down arrow, plus sideways movement", "Left stick down, plus sideways movement"],
  ["Aim", "Move the mouse", "Right stick"],
  ["Fire / cutlass strike", "Left click (one click per strike)", "RT / R2 (one press per strike)"],
  ["Reload", "R or right click", "X / Square"],
  ["Switch weapon", "Q", "Y / Triangle"],
  ["Throw gas", "Aim, then press G", "Aim, then press LB / L1"],
  ["Zoom", "+ / −", "D-pad up / down"],
  ["Scores", "Tab", "View / Share"],
  ["Controls guide", "H", "Press the right stick"],
  ["Quit menu", "Escape", "Menu / Options"],
];

export function ControlsGuide({ id, open, mode, onClose }: {
  id: string;
  open: boolean;
  mode: InputMode;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    else if (!open && dialog.open) dialog.close();
  }, [open]);

  return <dialog
    ref={ref}
    id={id}
    className="panel controls-guide"
    aria-labelledby={`${id}-title`}
    onClose={() => {
      onClose();
      // Resume keyboard play immediately instead of leaving Space focused on
      // the question-mark button that opened the guide.
      document.querySelector<HTMLCanvasElement>("[data-arena-world] canvas")?.focus({ preventScroll: true });
    }}
    onCancel={onClose}
    onClick={event => {
      if (event.target !== event.currentTarget) return;
      const rect = event.currentTarget.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) onClose();
    }}
  >
    <div className="controls-guide__heading">
      <h2 id={`${id}-title`} className="font-display">Controls guide</h2>
      <button type="button" className="controls-guide__close" onClick={onClose} aria-label="Close controls guide" autoFocus>×</button>
    </div>
    <p className="controls-guide__intro">{mode === "gamepad" ? "Controller active. Release the sticks and triggers before returning to the fight." : mode === "touch" ? "Touch controls active. Use both thumbs to move and fight together." : "Use the keyboard to move and the mouse to aim and fire."}</p>
    <p><strong>Menus:</strong> D-pad or left stick moves focus. A / Cross selects, B / Circle goes back, and LB / RB moves to the previous / next control. Select a text field to open the controller keyboard. Controller setup and a live input test are in Settings.</p>
    <div className="controls-guide__table">
      <table>
        <thead><tr><th scope="col">Action</th><th scope="col">Keyboard + mouse</th><th scope="col">Controller</th></tr></thead>
        <tbody>{BINDINGS.map(([action, keyboard, controller]) => <tr key={action}><th scope="row">{action}</th><td>{keyboard}</td><td>{controller}</td></tr>)}</tbody>
      </table>
    </div>
    <p><strong>Touch:</strong> Left stick moves, ducks and jets. Right stick aims in its inner range and fires at the rim when Aim Before Fire is on. With the cutlass equipped, the right stick becomes the slash pad. Use the gas, reload and weapon buttons for those actions.</p>
    <p className="controls-guide__note">Opening this guide does not pause the match.</p>
  </dialog>;
}
