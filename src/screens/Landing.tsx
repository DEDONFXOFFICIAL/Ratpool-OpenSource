import { useCallback, useEffect, useRef, useState } from "react";
import { useGame } from "@/state/store";
import { sfx } from "@/audio/sfx";
import { music } from "@/audio/music";
import { returningFromSignIn } from "@/wallet/catalog";
import { graphicsReloadPending } from "@/arena/graphicsLoss";
import { assetUrl } from "@/assetUrl";

/**
 * Landing screen — the RatPool key art, with a loading line that a rat runs
 * ahead of: the rat leads, the line fills in behind it. Progress is real
 * (it tracks the artwork actually decoding), floored to a minimum duration so
 * the run reads as a run instead of a flicker.
 */

const IMAGES = [
  assetUrl("assets/landing.jpg"),
  assetUrl("assets/sewer-bg.jpg"),
  assetUrl("assets/badge.png"),
  assetUrl("assets/rat-hero.png"),
];
// +1 unit: the arena engine chunk, warmed here so pressing Start Game is instant.
const TASKS = IMAGES.length + 1;
const MIN_MS = 2400;
// On the way back from Google the bar is a formality: the
// art is cached and the player is mid-sign-in. Long enough not to flash.
const RETURN_MIN_MS = 500;

/** Side-view rat mid-stride, drawn so it stays crisp at any stage scale. */
function RunningRat({ size = 46 }: { size?: number }) {
  const fur = "#b8ab97";
  const furDark = "#6d6354";
  const skin = "#d79a91";
  return (
    <svg width={size} height={size * 0.66} viewBox="0 0 64 42" aria-hidden>
      <g className="rr-body">
        {/* tail */}
        <g className="rr-tail">
          <path
            d="M8 24 C0 22 2 13 9 12"
            fill="none"
            stroke={skin}
            strokeWidth="2.6"
            strokeLinecap="round"
          />
        </g>
        {/* back legs */}
        <g stroke={furDark} strokeWidth="3.4" strokeLinecap="round">
          <g className="rr-legA" transform="translate(20 28)">
            <line x1="0" y1="0" x2="0" y2="10" />
          </g>
          <g className="rr-legB" transform="translate(26 28)">
            <line x1="0" y1="0" x2="0" y2="10" />
          </g>
        </g>
        {/* body */}
        <ellipse cx="28" cy="23" rx="17" ry="10" fill={fur} stroke={furDark} strokeWidth="2" />
        {/* front legs */}
        <g stroke={furDark} strokeWidth="3.4" strokeLinecap="round">
          <g className="rr-legB" transform="translate(38 28)">
            <line x1="0" y1="0" x2="0" y2="10" />
          </g>
          <g className="rr-legA" transform="translate(44 28)">
            <line x1="0" y1="0" x2="0" y2="10" />
          </g>
        </g>
        {/* head */}
        <circle cx="48" cy="18" r="8.5" fill={fur} stroke={furDark} strokeWidth="2" />
        <ellipse cx="57" cy="20" rx="5" ry="3.6" fill={fur} stroke={furDark} strokeWidth="2" />
        <circle cx="61" cy="20" r="1.5" fill={skin} />
        <circle cx="45" cy="12" r="4.2" fill={fur} stroke={furDark} strokeWidth="2" />
        <circle cx="45" cy="12" r="2" fill={skin} />
        <circle cx="52" cy="17" r="1.6" fill="#141110" />
      </g>
    </svg>
  );
}

export function Landing() {
  const { go, walletConnected, termsAccepted } = useGame();
  const [loaded, setLoaded] = useState(0);
  const [timeP, setTimeP] = useState(0);
  const went = useRef(false);
  // Read once, before Privy consumes the OAuth parameters in the address bar.
  // Back from a reload that recovered the arena's graphics mid-pool goes
  // straight on too, to the Rejoin that picks the match up (graphicsLoss.ts).
  const [returning] = useState(() => returningFromSignIn() || graphicsReloadPending());

  // The track opens here and carries every menu behind it — nothing downstream
  // restarts it, so it plays through the whole front end unbroken. A browser
  // will not let a page sound before it has been touched; music.play() knows
  // that and waits for the tap that opens the door rather than giving up.
  useEffect(() => {
    music.play("menu");
  }, []);

  useEffect(() => {
    let alive = true;
    const started = performance.now();
    const bump = () => {
      if (alive) setLoaded((n) => n + 1);
    };
    IMAGES.forEach((src) => {
      const img = new Image();
      img.onload = bump;
      img.onerror = bump; // a missing file must never wedge the door shut
      img.src = src;
    });
    void import("@/screens/Arena").then(bump, bump);
    // An interval, not rAF: rAF stops entirely in a backgrounded or
    // non-composited tab, which would freeze the bar short of the door.
    const iv = window.setInterval(() => {
      if (!alive) return;
      const p = Math.min(1, (performance.now() - started) / (returning ? RETURN_MIN_MS : MIN_MS));
      setTimeP(p);
      if (p >= 1) window.clearInterval(iv);
    }, 50);
    return () => {
      alive = false;
      window.clearInterval(iv);
    };
  }, [returning]);

  // Asset completion drives the bar; the minimum duration only gates entry.
  const assetP = loaded / TASKS;
  const ready = assetP >= 1 && timeP >= 1;
  const pct = Math.round(Math.min(1, assetP) * 100);

  const enter = useCallback(() => {
    if (!ready || went.current) return;
    went.current = true;
    // Navigate first, then make noise. The guard above fires once, so anything
    // that throws between it and go() strands the player on the landing screen
    // with no way to retry — and audio, which depends on the device and the
    // browser's gesture rules, is exactly the kind of thing that throws.
    // An existing session means there is nothing to connect — go straight in,
    // unless the age and responsibility gate has never been answered on this
    // install: a saved session must not be a way around it.
    go(walletConnected ? (termsAccepted ? "modeselect" : "terms") : "wallet");
    try {
      sfx.unlock();
      sfx.play("select");
    } catch {
      /* silence is survivable; a dead entry screen is not */
    }
  }, [ready, go, walletConnected, termsAccepted]);

  useEffect(() => {
    if (!ready) return;
    const key = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.repeat || event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return;
      // Keep focus navigation, modifier keys and browser shortcuts available.
      if (["Tab", "Shift", "Control", "Alt", "Meta", "CapsLock", "NumLock", "ScrollLock", "Fn", "Dead", "Unidentified"].includes(event.key) || /^F\d{1,2}$/.test(event.key)) return;
      if (document.querySelector("dialog[open]")) return;
      const target = event.target;
      if (target instanceof Element && target !== document.body && target !== document.documentElement && !target.closest(".landing")) return;
      event.preventDefault();
      enter();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [ready, enter]);

  // The return leg of a sign-in goes through on its own: the tap that
  // unlocks audio was made before the player left, and the door is waiting
  // to finish what they started. Audio waits for their next touch instead.
  useEffect(() => {
    if (ready && returning) enter();
  }, [ready, returning, enter]);

  return (
    <div className="landing" onPointerDown={enter} style={{ cursor: ready ? "pointer" : "default" }}>
      {/* The bar is a progress report, and at 100% there is no progress left to
          report — it stayed on screen reading "100%" beside the thing you were
          actually supposed to do. So the whole apparatus leaves and the door
          takes its place: one line, twice the size, lit and breathing. */}
      <div className="load-wrap">
        {ready ? (
          <button type="button" className="enter-cue landing-enter" onClick={enter}>
            <span className="tap-prompt font-display">TAP TO ENTER THE SEWER</span>
          </button>
        ) : (
          <>
            <div className="load-track" role="progressbar" aria-label="Loading RatPool" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
              <div className="load-fill" style={{ width: `${pct}%` }} />
              <div className="load-runner" style={{ left: `${pct}%` }}>
                <RunningRat />
              </div>
            </div>
            <div className="load-meta">
              <span className="font-display">ENTERING THE SEWER</span>
              <span className="load-pct font-display">{pct}%</span>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
