import React from "react";
import { assetUrl } from "@/assetUrl";
import { RatPortrait } from "./RatPortrait";
import { defaultTraits } from "@/state/traits";

type DivProps = React.HTMLAttributes<HTMLDivElement>;

/**
 * A list that scrolls, and says so.
 *
 * Every scrolling panel in the game used to end with a row sliced through
 * the middle, flush against whatever sat above or below it. On the settings
 * screen that cut landed directly under the header bar, which reads exactly
 * as the owner described it: a bar covering the settings at the top. It was
 * never covering anything. The list had more in it and nothing said so.
 *
 * The fade is drawn only on an edge that actually has content past it, so a
 * list that fits is untouched and a list that does not is unmistakable. That
 * is why this is a component and not three lines of CSS: the condition needs
 * measuring, and it has to be re-measured when the content changes, not only
 * when someone scrolls. The ResizeObserver watches the children too — a
 * store category swapping from two rows to six changes the answer without a
 * scroll event ever firing.
 */
/** The deepest edge fade on a scrolling list, in px (index.css .scroll-y). */
const FADE = 26;

export function ScrollArea({ className = "", children, ...rest }: DivProps) {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let top = -1;
    let bot = -1;
    const sync = () => {
      const slack = el.scrollHeight - el.clientHeight;
      // As deep as what is left past each edge, up to FADE: the fade thins
      // as the end comes, so the last row is never snapped into view when
      // the list stops. Under 4px counts as nothing: sub-pixel layout leaves
      // a pixel of slack on lists that fit exactly, and a fade on a list with
      // nothing past it is a lie in the other direction.
      const past = (px: number) => (px > 4 ? Math.round(Math.min(FADE, px)) : 0);
      const t = past(el.scrollTop);
      const b = slack > 4 ? past(slack - el.scrollTop) : 0;
      // Written only when it changes: mid-list both stay at FADE and a scroll costs nothing.
      if (t !== top) el.style.setProperty("--fade-top", `${(top = t)}px`);
      if (b !== bot) el.style.setProperty("--fade-bot", `${(bot = b)}px`);
    };
    sync();
    el.addEventListener("scroll", sync, { passive: true });

    // Three things can change the answer, and only one of them is scrolling.
    // The box can be resized (a rotated phone), a child can grow or shrink
    // (a slider caption wrapping to two lines), or the children can be
    // replaced outright (a store category swapping from two rows to six).
    // The last of those fires neither a scroll nor a resize, which is why the
    // mutation observer re-subscribes the row watchers rather than the effect
    // simply re-running on every render.
    const ro = new ResizeObserver(sync);
    ro.observe(el);
    const watchRows = () => {
      for (const c of Array.from(el.children)) ro.observe(c);
    };
    watchRows();
    const mo = new MutationObserver(() => {
      watchRows();
      sync();
    });
    mo.observe(el, { childList: true });

    return () => {
      el.removeEventListener("scroll", sync);
      ro.disconnect();
      mo.disconnect();
    };
  }, []);
  return (
    <div ref={ref} className={`scroll-y ${className}`} {...rest}>
      {children}
    </div>
  );
}

export function Panel({
  className = "",
  header = false,
  children,
  ...rest
}: DivProps & { header?: boolean }) {
  return (
    <div className={`panel ${header ? "panel--header" : ""} ${className}`} {...rest}>
      {children}
    </div>
  );
}

type ButtonProps = React.ButtonHTMLAttributes<HTMLButtonElement>;

export function StoneButton({
  className = "",
  variant = "stone",
  splat = false,
  children,
  ...rest
}: ButtonProps & { variant?: "stone" | "primary" | "gold"; splat?: boolean }) {
  const v = variant === "primary" ? "btn--primary" : variant === "gold" ? "btn--gold" : "";
  return (
    <button className={`btn ${v} ${splat ? "blood-splat" : ""} ${className}`} {...rest}>
      {children}
    </button>
  );
}

/**
 * The header every screen wears.
 *
 * The owner's note was that the screens "are just same generic" — that the hub,
 * profile, store and settings read as one screen with different text in it.
 * They did: each opened with a back button, a small crest and a bare display
 * word, so nothing said which room you were standing in or that these rooms
 * belonged to the same building.
 *
 * The mockups answer both at once. A title is not text, it is a blood-red
 * header plate with the title cut into it; the crest is not inline furniture,
 * it is pinned top-right on every screen. Putting that here rather than in each
 * screen is the point — the synchronisation the owner asked for is a thing you
 * get from sharing the primitive, not from four screens that currently happen
 * to agree.
 *
 * The bar itself is `.bar`, which stretches its children instead of centring
 * them: the back button, the plate, whatever `right` carries and the crest are
 * all exactly one bar tall and land on the same two edges. That is why the hub
 * uses this too — its wordmark was a hand-placed plate in an absolute corner
 * two pixels off the corner opposite it, which is the sort of thing nobody can
 * name and everybody can see.
 */
export function ScreenHeader({
  title,
  sub,
  onBack,
  backLabel = "‹ Hub",
  right,
  crest = true,
}: {
  title: string;
  /** Second line inside the plate — the hub's tagline, and nothing else so far. */
  sub?: string;
  onBack?: () => void;
  backLabel?: string;
  /** Anything that belongs beside the crest — a balance chip, a wallet control.
   *  Pass bar-height items as a fragment; they are laid out by `.bar` itself. */
  right?: React.ReactNode;
  crest?: boolean;
}) {
  return (
    <div className="bar">
      {onBack ? (
        <StoneButton onClick={onBack} className="bar__back">
          {backLabel}
        </StoneButton>
      ) : null}

      <Panel header className="blood-splat">
        <div>
          <div
            className={`font-display title-distressed screen-title${sub ? " screen-title--sub" : ""}`}
          >
            {title.toUpperCase()}
          </div>
          {sub ? (
            <div className="screen-subtitle">
              {sub}
            </div>
          ) : null}
        </div>
      </Panel>

      {/* Pushes the crest to the far right on every screen, so it lands in the
          same place whatever else the header is carrying. */}
      <div className="bar__spacer" />
      {right}
      {crest ? <Badge /> : null}
    </div>
  );
}

/**
 * A wallet balance, on a plate.
 *
 * The hub drew this as a stone chip and the store, profile and lobby drew it as
 * loose text beside the crest — the same number, in the same corner, in two
 * different treatments depending on which screen you had walked into.
 */
/** `null` until the real balance has been read: a dash, never a made-up 0.00. */
export function Balance({ amount }: { amount: number | null }) {
  return (
    <Panel className="chip">
      <Coin size={18} />
      <span className="balance__amount">{amount === null ? "–" : amount.toFixed(2)}</span>
      <span className="balance__unit">USDC</span>
    </Panel>
  );
}

/** Stable message geometry keeps async screens from jumping between states. */
export function UIState({ children, kind = "empty" }: {
  children: React.ReactNode;
  kind?: "loading" | "empty" | "error";
}) {
  return (
    <div className={`ui-state ui-state--${kind}`} role={kind === "error" ? "alert" : "status"}>
      {kind === "loading" && <span className="ui-state__indicator" aria-hidden="true" />}
      <span>{children}</span>
    </div>
  );
}

/** Corner shield-badge logo. */
export function Badge({
  size = 84,
  style,
  className = "",
}: {
  size?: number;
  style?: React.CSSProperties;
  className?: string;
}) {
  return (
    <img
      src={assetUrl("assets/badge.png")}
      alt="RatPool"
      width={size}
      height={size}
      className={className}
      style={{
        objectFit: "contain",
        filter: "drop-shadow(0 4px 8px rgba(0,0,0,0.6))",
        ...style,
      }}
      draggable={false}
    />
  );
}

/**
 * A rat's head, straddling the top edge of a dialog.
 *
 * The mockup's lobby modal has one centred on its top border, half above the
 * plate and half on it, which is what stops the dialog reading as a plain box.
 * Uses the rendered rat cropped to its head and shoulders.
 *
 * `pointer-events: none` because it overhangs whatever sits above the dialog
 * and must never eat a tap meant for it.
 */
export function RatHead({ size = 96, style }: { size?: number; style?: React.CSSProperties }) {
  return (
    <div
      style={{
        width: size,
        height: size,
        overflow: "hidden",
        pointerEvents: "none",
        filter: "drop-shadow(0 3px 6px rgba(0,0,0,0.7))",
        ...style,
      }}
    >
      <RatPortrait traits={defaultTraits()} width={size} animated={false} crop="bust" />
    </div>
  );
}

/**
 * The USDC mark.
 *
 * This was a gold disc with a dollar sign stamped on it, and the owner is right
 * that it should not be: the game does not hold dollars, it holds USDC, and a
 * generic `$` in front of every number invites the reading that these are
 * dollars in an account somewhere. Circle's mark — the blue disc, the broken
 * ring, the stroke through it — says which token the pool is denominated in
 * without a word of explanation, which is the whole job of a currency glyph.
 *
 * Drawn rather than fetched. An <img> for something that appears in a dozen
 * places at eight different sizes is a dozen network requests and a flash of
 * nothing on a cold load, and this has to be crisp at 13px on a phone.
 */
export function UsdcMark({ size = 22, style }: { size?: number; style?: React.CSSProperties }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 32 32"
      aria-label="USDC"
      role="img"
      style={{ flex: "none", display: "block", ...style }}
    >
      <circle cx="16" cy="16" r="16" fill="#2775ca" />
      {/* The broken ring: two arcs, open at the top and bottom where the stroke
          of the glyph passes through them. */}
      <g fill="none" stroke="#fff" strokeWidth="1.7" strokeLinecap="round">
        <path d="M10 7.4 A 10.5 10.5 0 0 0 10 24.6" />
        <path d="M22 7.4 A 10.5 10.5 0 0 1 22 24.6" />
      </g>
      {/* The glyph itself: the S, then the stroke through it. */}
      <g fill="none" stroke="#fff" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round">
        <path d="M20 12.1c0-1.9-1.8-2.9-4-2.9s-4 0.9-4 2.7c0 1.8 1.6 2.4 4 2.9c2.6 0.6 4.4 1.4 4.4 3.4c0 2-1.8 3.1-4.4 3.1s-4.3-1-4.3-3" />
        <path d="M16 7v18" />
      </g>
    </svg>
  );
}

/**
 * A USDC glyph sized like a coin, kept under its old name because a dozen
 * screens lay one out beside a number and none of them care what is on it.
 */
export function Coin({ size = 22, style }: { size?: number; style?: React.CSSProperties }) {
  return <UsdcMark size={size} style={style} />;
}
