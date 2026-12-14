import { IN_APP } from "./appShell";

/**
 * Is there a newer app than the one installed?
 *
 * Only a release confirmed available on Google Play is advertised. Building
 * an APK or publishing a website download must not announce an unavailable
 * store update. activate-play-release.mjs prepares that metadata separately.
 */
export const PLAY_STORE_URL = "https://play.google.com/store/apps/details?id=xyz.ratpool.app";
const VERSION_URL = "https://www.ratpool.example/download/version.json";

export interface AppUpdate { version: string; code: number; required: boolean }

/** Pure version decision, shared by the check and release regression tests. */
export function availablePlayUpdate(installed: unknown, latest: unknown): AppUpdate | null {
  if (!latest || typeof latest !== "object") return null;
  const release = latest as { versionCode?: unknown; versionName?: unknown; minVersionCode?: unknown; channel?: unknown };
  const mine = Number(installed);
  if (release.channel !== "play" || !Number.isSafeInteger(mine) || mine < 1 ||
      typeof release.versionCode !== "number" || !Number.isSafeInteger(release.versionCode) || release.versionCode <= mine) return null;
  if (release.minVersionCode !== undefined && (typeof release.minVersionCode !== "number" ||
      !Number.isSafeInteger(release.minVersionCode) || release.minVersionCode < 0 || release.minVersionCode > release.versionCode)) return null;
  return {
    version: typeof release.versionName === "string" ? release.versionName : String(release.versionCode),
    code: release.versionCode,
    required: typeof release.minVersionCode === "number" && mine < release.minVersionCode,
  };
}

export function openPlayStore(): void {
  // MainActivity routes this exact listing into the Play Store app, with a
  // browser listing fallback on Android devices without Google Play.
  window.location.assign(PLAY_STORE_URL);
}

export async function newerAppVersion(): Promise<AppUpdate | null> {
  if (!IN_APP) return null;
  try {
    const { App } = await import("@capacitor/app");
    const [info, res] = await Promise.all([App.getInfo(), fetch(VERSION_URL, { cache: "no-store", signal: AbortSignal.timeout(8000) })]);
    if (!res.ok) return null;
    return availablePlayUpdate(info.build, await res.json());
  } catch {
    return null;
  }
}
