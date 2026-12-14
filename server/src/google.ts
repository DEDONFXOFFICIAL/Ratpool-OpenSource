/**
 * Proof that a wallet belongs to a player signed in with Google.
 *
 * Every RatPool player signs in with Google; the sign-in service (Privy) makes
 * their wallet. A wallet made any other way (by a script, say) has no such
 * sign-in behind it, and must not take a seat in a pool (owner, 2026-10-14:
 * "if you don't have a Google account, you are automatically a bot or script
 * writer").
 *
 * The game sends its Privy identity token with its hello. It is a JWT signed
 * by Privy (ES256) with the app's key, published at the app's JWKS address,
 * and it lists the player's linked accounts. Checked here: Privy's signature,
 * issued by privy.io for this app, not expired, a Google account among the
 * linked accounts, and this very wallet among them. Nothing secret is needed:
 * the keys are public.
 */

export type GoogleCheck = "ok" | "missing" | "invalid" | "expired" | "no google" | "other wallet" | "unchecked";

type Jwk = JsonWebKey & { kid?: string };

/**
 * Keys by id, fetched from Privy and kept. Asked again at most every five
 * minutes for an unknown id (every ten seconds while none has ever come),
 * one request at a time, given up after three seconds: a slow or silent key
 * page must never hold sign-ins in the room (review, 2026-10-14).
 */
const keys = new Map<string, CryptoKey>();
let fetchedAt = 0;
let fetching: Promise<void> | null = null;

async function fetchKeys(appId: string): Promise<void> {
  const r = await fetch(`https://auth.privy.io/api/v1/apps/${encodeURIComponent(appId)}/jwks.json`, { signal: AbortSignal.timeout(3000) });
  if (!r.ok) return;
  const text = await r.text();
  if (text.length > 64_000) return;
  const body = JSON.parse(text) as { keys?: Jwk[] };
  for (const k of body.keys ?? []) {
    if (!k.kid || k.kty !== "EC" || k.crv !== "P-256") continue;
    const imported = await crypto.subtle.importKey("jwk", { kty: k.kty, crv: k.crv, x: k.x, y: k.y }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    keys.set(k.kid, imported);
  }
}

async function keyFor(appId: string, kid: string, now: number): Promise<CryptoKey | null> {
  const known = keys.get(kid);
  if (known) return known;
  if (!fetching) {
    if (now - fetchedAt < (keys.size ? 5 * 60_000 : 10_000)) return null;
    fetchedAt = now;
    fetching = fetchKeys(appId)
      .catch(() => {})
      .finally(() => {
        fetching = null;
      });
  }
  // Waited for at most three and a half seconds, whatever the request does.
  await Promise.race([fetching, new Promise((z) => setTimeout(z, 3500))]);
  return keys.get(kid) ?? null;
}

function base64url(s: string): Uint8Array {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}

function json(part: string): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(new TextDecoder().decode(base64url(part)));
    return v && typeof v === "object" ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/**
 * Whether `token` proves `wallet` belongs to a player signed in with Google,
 * for Privy app `appId`. When it does, `out.account` is set to the account
 * it proves (the token's subject): one account may hold several wallets.
 */
export async function signedInWithGoogle(
  token: unknown,
  wallet: string,
  appId: string | undefined,
  now = Date.now(),
  out?: { account?: string },
): Promise<GoogleCheck> {
  if (!appId) return "unchecked";
  if (typeof token !== "string" || !token) return "missing";
  if (token.length > 8192) return "invalid";
  const parts = token.split(".");
  if (parts.length !== 3) return "invalid";
  const header = json(parts[0]);
  const claims = json(parts[1]);
  if (!header || !claims || header.alg !== "ES256" || typeof header.kid !== "string") return "invalid";
  const key = await keyFor(appId, header.kid, now);
  if (!key) return "invalid";
  let good = false;
  try {
    good = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, base64url(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`));
  } catch {
    good = false;
  }
  if (!good) return "invalid";
  if (claims.iss !== "privy.io" || claims.aud !== appId) return "invalid";
  // A minute's allowance for clocks that disagree.
  if (typeof claims.exp !== "number" || claims.exp * 1000 < now - 60_000) return "expired";
  let linked: unknown;
  try {
    linked = typeof claims.linked_accounts === "string" ? JSON.parse(claims.linked_accounts) : claims.linked_accounts;
  } catch {
    return "invalid";
  }
  if (!Array.isArray(linked)) return "invalid";
  const accounts = linked.filter((a): a is Record<string, unknown> => !!a && typeof a === "object");
  if (!accounts.some((a) => a.type === "google_oauth")) return "no google";
  if (!accounts.some((a) => typeof a.address === "string" && a.address === wallet)) return "other wallet";
  if (out && typeof claims.sub === "string" && claims.sub) out.account = claims.sub;
  return "ok";
}
