import { useEffect, useState } from "react";
import { newerAppVersion, openPlayStore, type AppUpdate } from "@/native/updateCheck";
import { IN_APP } from "@/native/appShell";
import type { PluginListenerHandle } from "@capacitor/core";
import { Panel, StoneButton } from "./widgets";
import { sfx } from "@/audio/sfx";

/**
 * A newer build is available on Google Play: a card over a dimmed screen, the
 * same gold-framed plate as the game's other dialogs. It was a strip across
 * the top, which the owner found cheap — it looked like a banner ad over the
 * title screen rather than the game telling you something.
 */
export function UpdateBanner() {
  const [version, setVersion] = useState<AppUpdate | null>(null);
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    // Again every ten minutes and whenever the app comes back to the front:
    // an app left open while a required update ships must not keep playing.
    // A failed check never clears a card already showing.
    // Only the latest check's answer counts (an older one landing late is
    // dropped), and a required card is never downgraded to an optional one.
    let latest = 0;
    let active = true;
    let resume: PluginListenerHandle | undefined;
    const check = () => {
      const mine = ++latest;
      void newerAppVersion().then((v) => {
        if (!active || mine !== latest || !v) return;
        setVersion((shown) => (shown?.required && !v.required ? shown : v));
      });
    };
    check();
    const t = window.setInterval(check, 10 * 60_000);
    const onVisible = () => document.visibilityState === "visible" && check();
    document.addEventListener("visibilitychange", onVisible);
    if (IN_APP) {
      void import("@capacitor/app")
        .then(({ App }) => App.addListener("appStateChange", ({ isActive }) => { if (isActive) check(); }))
        .then((handle) => { if (active) resume = handle; else void handle.remove(); })
        .catch(() => undefined);
    }
    return () => {
      active = false;
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", onVisible);
      void resume?.remove();
    };
  }, []);
  if (!version || (hidden && !version.required)) return null;
  return (
    <div
      className="fade-in"
      onClick={() => { if (!version.required) setHidden(true); }}
      style={{
        position: "absolute",
        inset: 0,
        zIndex: 90,
        background: "rgba(0,0,0,0.66)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Panel
        role="dialog"
        aria-modal="true"
        aria-labelledby="app-update-title"
        className="gold-frame"
        onClick={(e) => e.stopPropagation()}
        style={{ width: 460, maxWidth: "92%", padding: 0, overflow: "hidden" }}
      >
        <Panel header style={{ padding: "14px 0" }}>
          <div id="app-update-title" className="font-display" style={{ textAlign: "center", fontSize: "var(--text-title)", letterSpacing: 1.5 }}>
            Update available
          </div>
        </Panel>
        <div style={{ padding: "18px 22px 20px", display: "flex", flexDirection: "column", gap: 14, alignItems: "stretch" }}>
          <div style={{ textAlign: "center", fontSize: "var(--text-body)", color: "var(--bone-dim)" }}>
            {version.required ? "This version can't join matches any more." : (
              <>RatPool <b style={{ color: "var(--gold-bright)" }}>{version.version}</b> is available on Google Play.</>
            )}
          </div>
          <StoneButton
            variant="gold"
            onClick={() => {
              sfx.play("select");
              openPlayStore();
            }}
            style={{ fontSize: "var(--text-label)", padding: "12px 20px" }}
          >
            Update on Google Play
          </StoneButton>
          {!version.required && <StoneButton onClick={() => setHidden(true)} style={{ fontSize: "var(--text-caption)", padding: "8px 16px" }}>
            Later
          </StoneButton>}
        </div>
      </Panel>
    </div>
  );
}
