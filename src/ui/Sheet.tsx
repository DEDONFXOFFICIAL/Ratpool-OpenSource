import { useEffect, useRef } from "react";
import { Panel } from "./widgets";

/** A focused window over the current screen. */
export function Sheet({ title, onClose, children, width = 440 }: { title: string; onClose: () => void; children: React.ReactNode; width?: number }) {
  const close = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const opener = document.activeElement;
    close.current?.focus();
    return () => { if (opener instanceof HTMLElement) opener.focus(); };
  }, []);

  return (
    <div
      className="fade-in"
      data-controller-modal
      onClick={onClose}
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 20,
        background: "rgba(0,0,0,0.6)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Panel
        className="gold-frame"
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.stopPropagation();
            onClose();
          }
          if (e.key !== "Tab") return;
          const targets = Array.from(e.currentTarget.querySelectorAll<HTMLElement>("button:not(:disabled), a[href], input:not(:disabled), [tabindex='0']"));
          const first = targets[0];
          const last = targets[targets.length - 1];
          const edge = e.shiftKey ? first : last;
          if (document.activeElement === edge) {
            e.preventDefault();
            (e.shiftKey ? last : first)?.focus();
          }
        }}
        style={{ width, maxWidth: "92%", maxHeight: "90%", padding: 0, display: "flex", flexDirection: "column", overflow: "hidden" }}
      >
        <Panel header style={{ padding: "12px 16px 12px 22px", display: "flex", alignItems: "center" }}>
          <div className="font-display" style={{ fontSize: "var(--text-title)", letterSpacing: 1.5, flex: 1 }}>
            {title}
          </div>
          <button className="btn" ref={close} onClick={onClose} aria-label="Close" style={{ fontSize: "var(--text-body)", padding: "4px 11px", lineHeight: 1 }}>
            ✕
          </button>
        </Panel>
        <div className="sheet-body">{children}</div>
      </Panel>
    </div>
  );
}
