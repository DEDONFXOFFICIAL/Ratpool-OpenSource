import { CHAIN_ENABLED } from "@/chain/config";

/**
 * The Google door, in outline — and, since 2026-09-16, the wallet door too.
 *
 * Privy (the owner's choice: "non-custodial is my top priority") signs a
 * player in and gives them an embedded Solana wallet whose key is split so
 * that neither Privy nor RatPool ever holds all of it. That wallet announces
 * itself through the Wallet Standard like any other, so once it is
 * registered on the window (PrivyShell.tsx) the wallet adapter — and
 * everything behind it: the sponsored join, the signed profile — treats it
 * exactly as it would treat Phantom. Nothing in the game knows which door a
 * player came through.
 *
 * Two doors, one account. Google signs in with Google. A wallet signs in by
 * signing one message with it (Sign-In With Solana), and that is all the
 * wallet is ever asked for: the owner's model is that Phantom is how you
 * prove who you are, and the platform then gives you a wallet of its own
 * — the same embedded wallet a Google player gets — that joins and leaves
 * pools without a prompt each time. Connect the same wallet again later and
 * it is the same account, the same rat, the same wallet.
 *
 * Only on the chain build, and only with an app id. Without one the
 * external wallet is the wallet, as it was before there were doors.
 */

const env = import.meta.env as unknown as Record<string, string | undefined>;

export const PRIVY_APP_ID: string | null = env.VITE_PRIVY_APP_ID || null;
export const PRIVY_ENABLED = CHAIN_ENABLED && PRIVY_APP_ID !== null;

/** The name the embedded wallet registers under; the door hides it from the list. */
export const PRIVY_WALLET_NAME = "Privy";

/** Fired on window once `privyActions` are set; the door listens for it. */
export const PRIVY_READY_EVENT = "ratpool:privy-ready";

/** Fired on window whenever `privyStatus` changes; the door shows it. */
export const PRIVY_STATUS_EVENT = "ratpool:privy-status";

/**
 * Where the sign-in is, for the door to show — one title and one line.
 *
 *   idle   nothing is happening; the door offers its options
 *   busy   a sign-in is under way; the door shows the title and line and
 *          nothing else, because a player who sees the options again signs
 *          in again, and again (the loop the owner hit twice)
 *   error  the last attempt failed; the door offers its options with the
 *          line under them, so the failure is at least legible
 */
export type PrivyStage = "idle" | "busy" | "error";

export const privyStatus: { stage: PrivyStage; title: string; text: string } = {
  stage: "idle",
  title: "",
  text: "",
};

export function setPrivyStatus(stage: PrivyStage, title = "", text = ""): void {
  if (privyStatus.stage === stage && privyStatus.title === title && privyStatus.text === text) return;
  privyStatus.stage = stage;
  privyStatus.title = title;
  privyStatus.text = text;
  window.dispatchEvent(new Event(PRIVY_STATUS_EVENT));
}

/**
 * What the shell exposes to the rest of the app without a React context:
 * the store needs `logout` from inside a callback made once, and a hook
 * cannot be called conditionally on whether the shell exists.
 */
export const privyActions: {
  /** Start the Google flow. Null until the shell has mounted. */
  signInWithGoogle: (() => Promise<void>) | null;
  /** End the Privy session. Null until the shell has mounted. */
  logout: (() => Promise<void>) | null;
  /** Abandon a sign-in in progress and put the door back. Null until mounted. */
  startOver: (() => Promise<void>) | null;
  /**
   * Show the player their embedded wallet's private key, in Privy's own
   * window — on a frame from another domain, which is the point: the app
   * never sees it either. Null until mounted; rejects for a wallet that is
   * not Privy's (a Phantom player's key is already theirs).
   */
  exportWallet: ((address: string) => Promise<void>) | null;
  /** The identity token proving the Google sign-in, fresh (pool rooms check it). */
  identityToken: (() => Promise<string | null>) | null;
} = { signInWithGoogle: null, logout: null, startOver: null, exportWallet: null, identityToken: null };
