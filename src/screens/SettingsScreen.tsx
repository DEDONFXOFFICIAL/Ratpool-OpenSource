import { useEffect, useRef, useState, type ReactNode } from "react";
import { useGame } from "@/state/store";
import { Backdrop } from "@/ui/Backdrop";
import { Panel, StoneButton, ScreenHeader, ScrollArea } from "@/ui/widgets";
import { useSettings, updateSettings, resetSettings } from "@/state/settings";
import { HudLayoutEditor } from "./HudLayoutEditor";
import { sfx } from "@/audio/sfx";
import { Icon } from "@/ui/icons";
import { music } from "@/audio/music";
import { useWallet } from "@solana/wallet-adapter-react";
import { PRIVY_ENABLED, PRIVY_WALLET_NAME, privyActions } from "@/wallet/privy";
import { ControllerSettings } from "@/input/ControllerSetup";
import { IN_APP } from "@/native/appShell";

/**
 * Settings as a full screen off the hub. The modal version still exists for
 * mid-match tweaks; this is where the heavier things live — notably the combat
 * HUD layout editor, which needs room to show the controls at real size.
 */
export function SettingsScreen() {
  const { go, publicKey } = useGame();
  const { wallet } = useWallet();
  const s = useSettings();
  const [editing, setEditing] = useState(false);
  const [warning, setWarning] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [privacyError, setPrivacyError] = useState<string | null>(null);

  const openAccountPage = async (section: "delete" | "data" | "privacy") => {
    const url = section === "privacy"
      ? "https://www.ratpool.example/privacy/"
      : `https://www.ratpool.example/delete-account${section === "data" ? "#request-data" : ""}`;
    setPrivacyError(null);
    try {
      if (IN_APP) {
        const { Browser } = await import("@capacitor/browser");
        await Browser.open({ url });
      } else {
        window.open(url, "_blank", "noopener,noreferrer");
      }
    } catch {
      setPrivacyError("Open www.ratpool.example/delete-account in your browser, or email support@ratpool.example.");
    }
  };

  // Only the platform wallet has a key for Privy to show.
  const canExport = PRIVY_ENABLED && wallet?.adapter.name === PRIVY_WALLET_NAME && !!publicKey;

  const exportKey = async () => {
    if (!canExport || exporting || !privyActions.exportWallet || !publicKey) return;
    setWarning(false);
    setExporting(true);
    setExportError(null);
    try {
      await privyActions.exportWallet(publicKey);
    } catch (e) {
      setExportError((e as Error).message);
    } finally {
      setExporting(false);
    }
  };

  useEffect(() => {
    setWarning(false);
    setExportError(null);
  }, [publicKey, canExport]);

  useEffect(() => {
    music.play("menu");
  }, []);

  return (
    <Backdrop dim={0.58} badge={false} className="field-surface">
      <div className="screen fade-in settings-screen">
        <ScreenHeader title="Settings" onBack={() => go("hub")} />

        <ScrollArea
          style={{ flex: 1, display: "grid", gridTemplateColumns: "repeat(2, minmax(0, 1fr))", gap: 14, alignContent: "start", minHeight: 0 }}
        >
          <Section title="Audio">
            <Toggle label="Sound effects" on={s.soundOn} onChange={(v) => updateSettings({ soundOn: v })} />
            <Slider label="Effects volume" value={s.effectsVolume} min={0} max={1} step={0.05}
              fmt={(v) => `${Math.round(v * 100)}%`} onChange={(v) => updateSettings({ effectsVolume: v })} />
            <Toggle
              label="Background music"
              on={s.musicOn}
              onChange={(v) => {
                updateSettings({ musicOn: v });
                if (v) music.play("menu");
              }}
            />
            <Slider
              label="Music volume"
              value={s.musicVolume}
              min={0}
              max={1}
              step={0.05}
              fmt={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => updateSettings({ musicVolume: v })}
            />
          </Section>

          <Section title="Controls">
            <ControllerSettings />
            <Toggle
              label="Aim before firing"
              on={s.aimBeforeFire}
              onChange={(v) => updateSettings({ aimBeforeFire: v })}
            />
            <Toggle label="Invert aim — horizontal" on={s.invertX} onChange={(v) => updateSettings({ invertX: v })} />
            <Toggle label="Invert aim — vertical" on={s.invertY} onChange={(v) => updateSettings({ invertY: v })} />
            <Slider
              label="Aim sensitivity"
              value={s.sensitivity}
              min={0.5}
              max={2}
              step={0.1}
              fmt={(v) => `${v.toFixed(1)}×`}
              onChange={(v) => updateSettings({ sensitivity: v })}
            />
          </Section>

          <Section title="View">
            <Slider
              label="Default zoom"
              value={s.defaultZoom}
              min={0.9}
              max={2.6}
              step={0.05}
              fmt={(v) => `${Math.round(v * 100)}%`}
              onChange={(v) => updateSettings({ defaultZoom: v })}
            />
          </Section>

          <Section title="Effects">
            <Toggle label="Screen shake" on={s.screenShake} onChange={(v) => updateSettings({ screenShake: v })} />
            <Toggle label="Blood & gore" on={s.blood} onChange={(v) => updateSettings({ blood: v })} />
            <Toggle
              label="High graphics"
              on={s.quality === "high"}
              onChange={(v) => updateSettings({ quality: v ? "high" : "low" })}
            />
          </Section>

          <Panel style={{ gridColumn: "1 / -1", padding: "14px 18px", display: "flex", alignItems: "center", flexWrap: "wrap", gap: 16 }}>
            <div style={{ flex: "1 1 240px", minWidth: 0 }}>
              <div className="font-display" style={{ fontSize: "var(--text-label)" }}>
                Combat HUD Layout
              </div>
            </div>
            <StoneButton
              variant="gold"
              onClick={() => {
                sfx.play("select");
                setEditing(true);
              }}
              style={{ fontSize: "var(--text-label)", padding: "12px 22px" }}
            >
              <span style={{ display: "inline-flex", alignItems: "center", gap: 9 }}>
                <Icon name="gamepad" size={19} /> Customise
              </span>
            </StoneButton>
          </Panel>

          <Panel style={{ gridColumn: "1 / -1", padding: "14px 18px" }}>
            <div className="font-display" style={{ fontSize: "var(--text-heading)", marginBottom: 8 }}>Account &amp; privacy</div>
            <p style={{ fontSize: "var(--text-caption)", color: "var(--bone-dim)", margin: "0 0 12px" }}>
              Request permanent deletion of your account and associated data, or a copy of your data. Opens the RatPool website; support verifies ownership before processing.
            </p>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
              <StoneButton onClick={() => void openAccountPage("delete")}>Delete account</StoneButton>
              <StoneButton onClick={() => void openAccountPage("data")}>Request my data</StoneButton>
              <StoneButton onClick={() => void openAccountPage("privacy")}>Privacy policy</StoneButton>
            </div>
            {privacyError ? <p role="alert" style={{ color: "var(--loss)", fontSize: "var(--text-caption)" }}>{privacyError}</p> : null}
          </Panel>

          {/* In the list, under the layout (owner, 2026-10-06): pinned below
              it, the panel took room from everything that scrolls. */}
          {canExport ? (
            <Panel className="private-key-zone" style={{ gridColumn: "1 / -1" }}>
              <div className="font-display private-key-title">Private key</div>
              <StoneButton disabled={exporting} onClick={() => setWarning(true)} style={{ fontSize: "var(--text-body)", padding: "8px 16px" }}>
                Export private key
              </StoneButton>
              {exportError ? <div role="alert" style={{ color: "var(--loss)", fontSize: "var(--text-caption)" }}>{exportError}</div> : null}
            </Panel>
          ) : null}

          {/* The weapon-audio credit (a CC-BY condition) is at the foot of the
              white paper, not here: see site/public/whitepaper/index.html. */}
        </ScrollArea>

        <div style={{ display: "flex", justifyContent: "flex-end", marginTop: 8 }}>
          <StoneButton
            onClick={() => {
              sfx.play("click");
              resetSettings();
            }}
            style={{ fontSize: "var(--text-caption)", padding: "8px 16px" }}
          >
            Reset all settings
          </StoneButton>
        </div>
      </div>

      {warning && canExport ? <PrivateKeyWarning key={publicKey} onShow={exportKey} onClose={() => setWarning(false)} /> : null}
      {editing && <HudLayoutEditor onClose={() => setEditing(false)} />}
    </Backdrop>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Panel style={{ padding: "10px 14px", minWidth: 0 }}>
      {/* A header is a red plate, here as everywhere else. Dimmed grey caps read
          as a label on a form; the mockups never label anything, they sign it.

          Cast lighter than a full plate, though. At the default --bw of 13px the
          rim alone is 26px tall and the word inside it is 13, so a one-word sign
          stood 54px high — four of those is 216px of vertical space spent on the
          words AUDIO, CONTROLS, VIEW and GAMEPLAY, which is most of why this
          screen overflowed a 720px stage in the first place. 8px keeps the same
          casting at a scale a label can carry. Same rule the header bar already
          uses on its own plates, and for the same reason. */}
      <Panel
        header
        style={{
          ["--bw" as string]: "8px",
          padding: "2px 10px 3px",
          marginBottom: 9,
          display: "inline-flex",
        }}
      >
        <span className="font-display" style={{ fontSize: "var(--text-caption)", letterSpacing: 1.5 }}>
          {title.toUpperCase()}
        </span>
      </Panel>
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>{children}</div>
    </Panel>
  );
}

function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: (v: boolean) => void }) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12, minWidth: 0 }}>
      <span style={{ fontSize: "var(--text-body)", color: "var(--bone)", minWidth: 0, overflowWrap: "anywhere", flex: "1 1 180px" }}>{label}</span>
      <button
        className="btn"
        role="switch"
        aria-checked={on}
        aria-label={label}
        onClick={() => {
          sfx.play("click");
          onChange(!on);
        }}
        style={{
          minWidth: 72,
          minHeight: "var(--control-size)",
          flex: "0 0 auto",
          ["--bw" as string]: "8px",
          padding: 0,
          fontSize: "var(--text-caption)",
          fontWeight: 700,
          color: on ? "#0c0f0a" : "var(--bone-dim)",
          // --face, not background: the shorthand would erase the cut corners.
          ...(on ? { ["--face" as string]: "linear-gradient(180deg,#7ecb83,#3f8a45)" } : null),
        }}
      >
        {on ? "ON" : "OFF"}
      </button>
    </div>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  step,
  fmt,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  fmt: (v: number) => string;
  onChange: (v: number) => void;
}) {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", alignItems: "center", justifyContent: "space-between", gap: 12, minWidth: 0 }}>
      <span style={{ fontSize: "var(--text-body)", color: "var(--bone)", minWidth: 0, overflowWrap: "anywhere", flex: "1 1 180px" }}>{label}</span>
      <div style={{ display: "flex", alignItems: "center", gap: 9, flex: "1 1 200px", minWidth: 0 }}>
        <input
          type="range"
          aria-label={label}
          aria-valuetext={fmt(value)}
          min={min}
          max={max}
          step={step}
          value={value}
          onChange={(e) => onChange(parseFloat(e.target.value))}
          style={{ width: 130, minWidth: 60, flex: "1 1 130px", accentColor: "var(--gold)", minHeight: "var(--control-size)" }}
        />
        <span className="font-display" style={{ minWidth: "4ch", flex: "0 0 auto", whiteSpace: "nowrap", textAlign: "right", color: "var(--gold-bright)", fontSize: "var(--text-body)" }}>
          {fmt(value)}
        </span>
      </div>
    </div>
  );
}

function PrivateKeyWarning({ onShow, onClose }: { onShow: () => void; onClose: () => void }) {
  // Unmount after each attempt so consent never carries over.
  const [understood, setUnderstood] = useState(false);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLInputElement>("input")?.focus();
    return () => previous?.focus();
  }, []);

  return (
    <div className="private-key-overlay fade-in" onClick={onClose}>
      <Panel
        className="private-key-warning"
        role="dialog"
        aria-modal="true"
        aria-label="Private key"
        aria-describedby="private-key-warning-copy"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => {
          if (e.key === "Escape") onClose();
          if (e.key !== "Tab") return;
          const controls = panel.current?.querySelectorAll<HTMLElement>("input, button:not(:disabled)");
          if (!controls?.length) return;
          const first = controls[0];
          const last = controls[controls.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }}
      >
        <div ref={panel}>
          <div id="private-key-warning-copy">
            <p>This is not your address. To receive USDC, share the address on your profile.</p>
            <p>Your private key gives full control of your wallet. Anyone who has it can take everything in it.</p>
            <p>Never send it to anyone. RatPool will never ask for it.</p>
          </div>
          <label className="private-key-consent">
            <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} />
            I understand
          </label>
          <div className="private-key-actions">
            <StoneButton variant="primary" disabled={!understood} onClick={() => understood && onShow()}>
              Show private key
            </StoneButton>
            <StoneButton onClick={onClose}>Cancel</StoneButton>
          </div>
        </div>
      </Panel>
    </div>
  );
}
