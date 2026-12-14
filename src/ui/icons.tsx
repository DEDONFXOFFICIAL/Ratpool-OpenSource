import type { CSSProperties } from "react";

/**
 * The game's icon set, drawn as SVG.
 *
 * Emoji were standing in for these. They had to go: emoji are rendered by the
 * operating system, so the same "gun" is a flat glyph on Windows, a cartoon on
 * Android and something else again on iOS — the one thing in the interface that
 * refuses to look like the rest of the game. These are drawn in the same
 * language as the rest of RatPool: heavy silhouettes, a single accent, no
 * gradients, legible at 14px on a phone.
 *
 * `currentColor` drives the body of every icon, so an icon inherits the colour
 * of the text it sits beside; `accent` picks out the one detail that should
 * catch the eye (a muzzle flash, a lens, a coin).
 */

import type { IconName } from "@/state/iconNames";
export type { IconName };

const ACCENT = "#f0cd6e";
const DANGER = "#e5484d";

/** Every path is authored in a 24x24 box. */
const PATHS: Record<IconName, (a: string) => React.ReactNode> = {
  bank: (a) => (
    <>
      <path d="M2 8 12 2l10 6v2H2zM3 19h18v3H3zM5 11h3v7H5zM10.5 11h3v7h-3zM16 11h3v7h-3z" />
      <circle cx="12" cy="6.6" r="1.4" fill={a} />
    </>
  ),
  health: () => (
    <path d="M12 21S3.5 15.4 3.5 9.6A4.6 4.6 0 0 1 12 7a4.6 4.6 0 0 1 8.5 2.6C20.5 15.4 12 21 12 21z" />
  ),
  fuel: (a) => (
    <>
      <path d="M6 3h5v2h4.5L20 9.5V20a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a3 3 0 0 1 2-2.83V3Z" />
      <path d="M12 7h2.7l2.6 2.6H12zM8.1 11.5l3.9 3.1 3.9-3.1 1.2 1.5-3.6 2.8 3.6 2.8-1.2 1.5-3.9-3.1-3.9 3.1-1.2-1.5 3.6-2.8L6.9 13z" fill={a} />
    </>
  ),
  score: () => <path d="m12 2 2.9 6.3 6.9.8-5.1 4.7 1.4 6.8L12 17.2 5.9 20.6l1.4-6.8L2.2 9.1l6.9-.8z" />,
  kills: (a) => (
    <>
      <path d="M12 2c4.7 0 8 3.2 8 7.6 0 2.7-1.2 4.6-3 5.8v2.3c0 .9-.7 1.6-1.6 1.6H8.6c-.9 0-1.6-.7-1.6-1.6v-2.3c-1.8-1.2-3-3.1-3-5.8C4 5.2 7.3 2 12 2z" />
      <circle cx="9" cy="10" r="1.9" fill={a} />
      <circle cx="15" cy="10" r="1.9" fill={a} />
      <path d="M11 13.6h2l-.6 2h-.8z" fill={a} />
    </>
  ),
  "sound-on": (a) => (
    <>
      <path d="M4 9.5h3.2L12 5.2v13.6L7.2 14.5H4z" />
      <path d="M15.4 8.6a5 5 0 0 1 0 6.8M17.9 6a8.4 8.4 0 0 1 0 12" stroke={a} strokeWidth="1.8" fill="none" strokeLinecap="round" />
    </>
  ),
  "sound-off": () => (
    <>
      <path d="M4 9.5h3.2L12 5.2v13.6L7.2 14.5H4z" />
      <path d="m15.4 9.4 5.2 5.2M20.6 9.4l-5.2 5.2" stroke={DANGER} strokeWidth="1.9" fill="none" strokeLinecap="round" />
    </>
  ),
  // The skull is the currency the ladder is counted in, so it gets its own mark
  // rather than borrowing the HUD's kill counter — the two mean different things
  // and a player should not have to work out which one they are looking at.
  skull: (a) => (
    <>
      <path d="M12 2.4c4.5 0 7.7 3.1 7.7 7.3 0 2.6-1.2 4.5-2.9 5.6v2.2c0 .9-.7 1.6-1.6 1.6h-1v2.5h-1.6v-2.5h-1.2v2.5H9.8v-2.5h-1c-.9 0-1.6-.7-1.6-1.6v-2.2c-1.7-1.1-2.9-3-2.9-5.6 0-4.2 3.2-7.3 7.7-7.3z" />
      <circle cx="9.1" cy="10.1" r="1.9" fill={a} />
      <circle cx="14.9" cy="10.1" r="1.9" fill={a} />
      <path d="M11.1 13.5h1.8l-.5 1.9h-.8z" fill={a} />
    </>
  ),
  leaderboard: (a) => (
    <>
      <path d="M4 13h4.2v8H4zM9.9 7.5h4.2V21H9.9zM15.8 10.4H20V21h-4.2z" />
      <path d="m12 2 1.2 2.5 2.8.4-2 2 .5 2.7L12 8.3 9.5 9.6l.5-2.7-2-2 2.8-.4z" fill={a} />
    </>
  ),
  swap: (a) => (
    <path
      d="M4 8.6h12.2l-2.6-2.6 1.4-1.4L20 9.6l-5 5-1.4-1.4 2.6-2.6H4zM20 15.4H7.8l2.6 2.6L9 19.4 4 14.4l5-5 1.4 1.4-2.6 2.6H20z"
      fill={a}
    />
  ),
  grenade: (a) => (
    <>
      <circle cx="12" cy="14.4" r="6.4" />
      <path d="M10.2 4.6h3.6v3.2h-3.6z" />
      <path d="M14 5.2c2.2-.8 4 .2 4.4 2.2l-1.8.4c-.2-1-1-1.4-2.2-1z" fill={a} />
      <circle cx="10" cy="12.6" r="1.5" fill={a} opacity=".55" />
    </>
  ),
  melee: (a) => (
    <>
      <path d="M13.6 2.6 20 9l-8.6 8.6-2.4-2.4z" />
      <path d="m8.2 14.4 2.4 2.4-2.6 2.6-3.6 1.2 1.2-3.6z" fill={a} />
    </>
  ),
  reload: (a) => (
    <>
      <path
        d="M12 4.4a7.6 7.6 0 1 1-7.3 9.8l2.2-.7A5.3 5.3 0 1 0 12 6.7v2.6L7.2 5.9 12 2.4z"
        fill={a}
      />
    </>
  ),
  map: (a) => (
    <>
      <path d="M2.8 5.6 9 3.4v15L2.8 20.6zM9 3.4l6 2.2v15L9 18.4zM15 5.6l6.2-2.2v15L15 20.6z" />
      <circle cx="12" cy="11.4" r="2" fill={a} />
    </>
  ),
  "zoom-in": (a) => (
    <>
      <circle cx="10.6" cy="10.6" r="6.4" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="m15.4 15.4 5 5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M10.6 7.4v6.4M7.4 10.6h6.4" stroke={a} strokeWidth="2" strokeLinecap="round" />
    </>
  ),
  "zoom-out": (a) => (
    <>
      <circle cx="10.6" cy="10.6" r="6.4" fill="none" stroke="currentColor" strokeWidth="2" />
      <path d="m15.4 15.4 5 5" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M7.4 10.6h6.4" stroke={a} strokeWidth="2" strokeLinecap="round" />
    </>
  ),
  play: () => <path d="M6.4 3.6 20 12 6.4 20.4z" />,
  profile: () => (
    <>
      <circle cx="12" cy="8" r="4.2" />
      <path d="M3.8 21c.5-4.5 4-7.2 8.2-7.2s7.7 2.7 8.2 7.2z" />
    </>
  ),
  store: (a) => (
    <>
      <path d="M3 4.2h3.2l2.4 10.6h9.1l1.9-7.4H8.1" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" />
      <circle cx="10" cy="19.2" r="1.9" fill={a} />
      <circle cx="17" cy="19.2" r="1.9" fill={a} />
    </>
  ),
  settings: (a) => (
    <>
      <path d="M12 2.4 14 5l3.3-.6 1 3.2 2.9 1.6-1 3.2 2 2.6-2.6 2.1.2 3.4-3.4.3-1.8 2.9-3-1.6-3 1.6-1.8-2.9-3.4-.3.2-3.4L1 14.6l2-2.6-1-3.2 2.9-1.6 1-3.2L9.2 5z" />
      <circle cx="12" cy="12" r="3.4" fill={a} />
    </>
  ),
  power: () => (
    <>
      <path d="M12 2.6v8.8" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <path d="M6.8 6a7.6 7.6 0 1 0 10.4 0" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" />
    </>
  ),
  lock: (a) => (
    <>
      <path d="M6.4 10.4h11.2V21H6.4z" />
      <path d="M8.6 10.4V7.8a3.4 3.4 0 0 1 6.8 0v2.6" fill="none" stroke="currentColor" strokeWidth="2.1" />
      <circle cx="12" cy="15.4" r="1.7" fill={a} />
    </>
  ),
  check: (a) => <path d="m4.4 12.6 5 5L20 6.6l-2.1-2-8.5 8.8-3-3z" fill={a} />,
  warning: (a) => (
    <>
      <path d="M12 2.6 22.4 21H1.6z" />
      <path d="M11 9h2v6h-2zM11 16.4h2v2.2h-2z" fill={a} />
    </>
  ),
  dice: (a) => (
    <>
      <rect x="3.4" y="3.4" width="17.2" height="17.2" rx="3.4" />
      <circle cx="8.4" cy="8.4" r="1.7" fill={a} />
      <circle cx="15.6" cy="15.6" r="1.7" fill={a} />
      <circle cx="12" cy="12" r="1.7" fill={a} />
    </>
  ),
  players: () => (
    <>
      <circle cx="9" cy="8.2" r="3.6" />
      <path d="M2.4 20.4c.4-3.7 3.2-6 6.6-6s6.2 2.3 6.6 6z" />
      <circle cx="17.4" cy="9.4" r="2.8" opacity=".75" />
      <path d="M15 14.9c.8-.3 1.6-.5 2.4-.5 2.6 0 4.4 1.7 4.7 4.4h-4.4c-.2-1.6-1.1-3-2.7-3.9z" opacity=".75" />
    </>
  ),
  live: () => (
    <>
      <circle cx="12" cy="12" r="5" fill={DANGER} />
      <circle cx="12" cy="12" r="9" fill="none" stroke={DANGER} strokeWidth="1.6" opacity=".45" />
    </>
  ),
  finished: (a) => (
    <>
      <path d="M5 2.6h1.9V21H5z" />
      <path d="M7.4 3.6h12l-2.6 4 2.6 4h-12z" fill={a} />
    </>
  ),
  gamepad: (a) => (
    <>
      <path d="M7.6 6.6h8.8a5.6 5.6 0 0 1 5.4 7l-.9 3.4a2.7 2.7 0 0 1-4.8.9l-1.7-2.3H9.6l-1.7 2.3a2.7 2.7 0 0 1-4.8-.9l-.9-3.4a5.6 5.6 0 0 1 5.4-7z" />
      <path d="M6.6 10.6h2v1.8h1.8v2H8.6v1.8h-2v-1.8H4.8v-2h1.8z" fill={a} />
      <circle cx="16.4" cy="11.6" r="1.3" fill={a} />
      <circle cx="18.6" cy="14.4" r="1.3" fill={a} />
    </>
  ),
  rat: (a) => (
    <>
      <circle cx="7.6" cy="7.4" r="3.2" />
      <path d="M9 10.6c3.4-.4 6.6 1.2 8.4 3.6l4.2 1.4-4 1.2c-1.6 2.2-4.4 3.4-7.6 3.4-3.8 0-6.6-2-6.6-4.8 0-2.2 2-4.2 5.6-4.8z" />
      <circle cx="7.6" cy="7.4" r="1.4" fill={a} />
      <circle cx="13" cy="14.4" r="1.1" fill={a} />
    </>
  ),

  // --- weapons: side profiles, matching the in-game gun art -----------------
  pistol: (a) => (
    <>
      <path d="M3.4 8.6h13.2v3.4h-2.2l-.8 1.8H8.8l-1.4 6.2H4.6l1.4-6.2H3.4z" />
      <path d="M16.6 9.4h4.2v1.8h-4.2z" fill={a} />
    </>
  ),
  smg: (a) => (
    <>
      <path d="M2.4 8h13.2v3.2h-1.4l-.6 1.6h-2.4l-.5 5.4H8.2l.5-5.4H5.4L4 18.2H1.6L3 12.8H2.4z" />
      <path d="M15.6 9h6v1.6h-6z" fill={a} />
      <path d="M9.4 12.8h2.2v5.4H9.4z" opacity=".8" />
    </>
  ),
  rifle: (a) => (
    <>
      <path d="M1.6 8.4h15.2v3h-1.4l-.6 1.6h-2.2l-.6 5.6H9.2l.6-5.6H6l-1.2 5H2.4l1.2-5H1.6z" />
      <path d="M16.8 9.2h5.6v1.6h-5.6zM13.4 6.4h1.4v2h-1.4z" fill={a} />
    </>
  ),
  shotgun: (a) => (
    <>
      <path d="M1.6 9h14.6v2.8H1.6z" />
      <path d="M16.2 9.4h6.2v2h-6.2z" fill={a} />
      <path d="M6.4 11.8h5.4v1.8H6.4zM3 11.8h2.2l-1.4 6H1.6z" />
    </>
  ),
  rocket: (a) => (
    <>
      <path d="M2.4 9.2h14.2v5.4H2.4z" />
      <path d="M16.6 9.6l5.4 2.3-5.4 2.3z" fill={a} />
      <path d="M0.6 7.4h2.2v9h-2.2z" />
      <path d="M5 10.4h9v1.2H5z" fill={a} />
      <path d="M7.2 5.2h5.2v2.2H7.2z" />
      <path d="M6.4 14.6h2.4v3.4H6.4z" />
    </>
  ),
  sniper: (a) => (
    <>
      <path d="M1.6 9.6h13v2.6h-13z" />
      <path d="M14.6 10h7.8v1.8h-7.8z" fill={a} />
      <path d="M6.2 5.6h6.4v2.4H6.2z" />
      <path d="M6.8 6.2h1.8v1.2H6.8z" fill="#4fb6d6" />
      <path d="M3 12.2h2.2l-1.2 5.6H1.6z" />
    </>
  ),

  // --- gear -----------------------------------------------------------------
  vest: (a) => (
    <>
      <path d="M8 2.6 12 6l4-3.4 4.2 2.4-1.6 4.2V21H5.4V9.2L3.8 5z" />
      <path d="M11.4 6.8h1.2V21h-1.2z" fill={a} />
    </>
  ),
  plate: (a) => (
    <>
      <path d="M6 3.6h12v11.2c0 3.4-2.6 5.6-6 6.6-3.4-1-6-3.2-6-6.6z" />
      <path d="M7.6 7.4h8.8v1.6H7.6zM7.6 11h8.8v1.6H7.6z" fill={a} />
    </>
  ),
  helmet: (a) => (
    <>
      <path d="M12 3c4.8 0 8.4 3.4 8.4 8v3.4H3.6V11c0-4.6 3.6-8 8.4-8z" />
      <path d="M2.6 14.4h18.8v2.4H2.6z" fill={a} />
      <path d="M6.4 16.8h1.8l1.4 4.2H7.6z" opacity=".8" />
    </>
  ),
  jetpack: (a) => (
    <>
      <rect x="4.2" y="3.4" width="6" height="12" rx="3" />
      <rect x="13.8" y="3.4" width="6" height="12" rx="3" />
      <path d="M5.4 16h3.6l-1.8 5zM15 16h3.6l-1.8 5z" fill={a} />
    </>
  ),

  // --- boots ----------------------------------------------------------------
  paw: (a) => (
    <>
      <ellipse cx="12" cy="15.4" rx="5.4" ry="4.4" />
      <ellipse cx="6.6" cy="9.6" rx="2.2" ry="2.8" fill={a} />
      <ellipse cx="10.4" cy="6.8" rx="2.2" ry="2.9" fill={a} />
      <ellipse cx="14.8" cy="6.9" rx="2.2" ry="2.9" fill={a} />
      <ellipse cx="18" cy="10" rx="2.1" ry="2.7" fill={a} />
    </>
  ),
  boot: (a) => (
    <>
      <path d="M6.6 2.6h5.2v9.2c0 2.4 1.6 3.4 4 4.2l3.6 1.2v3.4H6.6z" />
      <path d="M6.6 18.4h12.8V21H6.6z" fill={a} />
      <path d="M7.6 5h3.2v1.4H7.6zM7.6 8h3.2v1.4H7.6z" fill={a} opacity=".8" />
    </>
  ),
  runner: (a) => (
    <>
      <path d="M3 9.4h5.4l2.6 2.6 5.4 1.6c2.6.8 4 2 4.2 4.2H3z" />
      <path d="M3 17.8h17.6V21H3z" fill={a} />
      <path d="M8.6 10.6 12 14" stroke={a} strokeWidth="1.6" fill="none" strokeLinecap="round" />
    </>
  ),

  // --- throwables -----------------------------------------------------------
  frag: (a) => (
    <>
      <rect x="6.4" y="6" width="11.2" height="15" rx="2.2" />
      <path d="M6.4 9.4h11.2v1.6H6.4zM6.4 15.4h11.2V17H6.4z" fill={a} />
      <path d="M9.6 2.8h4.8v3.2H9.6z" />
    </>
  ),
  sticky: (a) => (
    <>
      <path d="M5.4 3.4h4.4v8.2a2.2 2.2 0 0 0 4.4 0V3.4h4.4v8.2a6.6 6.6 0 0 1-13.2 0z" />
      <path d="M5.4 3.4h4.4v3.4H5.4zM14.2 3.4h4.4v3.4h-4.4z" fill={a} />
    </>
  ),
  smoke: () => (
    <>
      <ellipse cx="8.6" cy="14.4" rx="5" ry="4.2" opacity=".55" />
      <ellipse cx="15.4" cy="11.6" rx="5.6" ry="4.6" opacity=".8" />
      <ellipse cx="12.4" cy="17.6" rx="6.6" ry="3.4" opacity=".4" />
    </>
  ),
};

export function Icon({
  name,
  size = 16,
  accent = ACCENT,
  color,
  style,
  className,
  title,
}: {
  name: IconName;
  size?: number;
  accent?: string;
  color?: string;
  style?: CSSProperties;
  className?: string;
  title?: string;
}) {
  const body = PATHS[name];
  if (!body) return null;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      className={className}
      aria-hidden={title ? undefined : true}
      role={title ? "img" : undefined}
      style={{ display: "block", flex: "none", color, fill: "currentColor", ...style }}
    >
      {title && <title>{title}</title>}
      {body(accent)}
    </svg>
  );
}

/** Inline variant for use mid-sentence, where a block element would break flow. */
export function InlineIcon(props: Parameters<typeof Icon>[0]) {
  return (
    <span style={{ display: "inline-flex", verticalAlign: "-0.15em", marginRight: 4 }}>
      <Icon {...props} />
    </span>
  );
}
