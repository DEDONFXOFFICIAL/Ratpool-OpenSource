import { useEffect, useRef, useState } from "react";

export function setControlValue(input: HTMLInputElement | HTMLTextAreaElement, value: string) {
  const prototype = input instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  input.dispatchEvent(new Event("change", { bubbles: true }));
}

export function ControllerKeyboard({ target, onClose }: { target: HTMLInputElement | HTMLTextAreaElement | null; onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  const [value, setValue] = useState("");
  const [upper, setUpper] = useState(false);
  useEffect(() => {
    if (target) { setValue(target.value); setUpper(false); ref.current?.showModal(); }
    else if (ref.current?.open) ref.current.close();
  }, [target]);
  const numeric = target instanceof HTMLInputElement && ["number", "tel"].includes(target.type);
  const keys = numeric ? "1234567890.-" : upper ? "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789.-_@" : "abcdefghijklmnopqrstuvwxyz0123456789.-_@";
  const append = (key: string) => {
    const max = target?.maxLength && target.maxLength > 0 ? target.maxLength : 128;
    setValue(previous => (previous + key).slice(0, max));
  };
  const done = () => { if (target?.isConnected) setControlValue(target, value); onClose(); };
  return <dialog ref={ref} className="panel controller-dialog controller-keyboard" aria-labelledby="controller-keyboard-title" onCancel={onClose} onClose={() => { const input = target; onClose(); input?.focus({ preventScroll: true }); }} onKeyDown={event => {
    if (event.key === "Enter") { event.preventDefault(); done(); }
    else if (event.key === "Backspace") { event.preventDefault(); setValue(previous => previous.slice(0, -1)); }
    else if (event.key.length === 1 && !event.ctrlKey && !event.metaKey) { event.preventDefault(); append(event.key); }
  }}>
    <div className="controller-dialog__heading"><h2 id="controller-keyboard-title" className="font-display">{target?.getAttribute("aria-label") || target?.placeholder || "Enter text"}</h2><button type="button" className="btn" onClick={onClose}>Cancel typing</button></div>
    <output className="controller-keyboard__value" aria-label="Entered text">{target instanceof HTMLInputElement && target.type === "password" ? "•".repeat(value.length) : value || " "}</output>
    <div className="controller-keyboard__keys">{[...keys].map((key, index) => <button type="button" key={key} className="btn" aria-label={`Type ${key}`} autoFocus={index === 0} onClick={() => append(key)}>{key}</button>)}</div>
    <div className="controller-keyboard__actions">
      {!numeric && <><button type="button" className="btn" onClick={() => setUpper(v => !v)}>Upper / lower case</button><button type="button" className="btn" onClick={() => append(" ")}>Space</button></>}
      <button type="button" className="btn" onClick={() => setValue(previous => previous.slice(0, -1))}>Backspace</button>
      <button type="button" className="btn btn--primary" onClick={done}>Done typing</button>
    </div>
    <p>D-pad / left stick: choose a key · A / Cross: type · B / Circle: cancel</p>
  </dialog>;
}
