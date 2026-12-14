import type { CapacitorConfig } from "@capacitor/cli";

/**
 * The Android app: a native app with the game bundled inside it.
 *
 * The web build in `dist-app/` (scripts/build-android.sh builds it with the app
 * settings) is copied into the APK and served from https://app.ratpool.example inside the
 * app's own web view, so nothing is downloaded at launch and no browser app is
 * involved. Same package id and signing key as before, so it installs as the
 * same RatPool app.
 */
const config: CapacitorConfig = {
  appId: "xyz.ratpool.app",
  appName: "RatPool",
  webDir: "dist-app",
  // The origin the bundled game runs at inside the app. Not the default
  // https://localhost: the public Solana RPC refuses cross-origin calls from
  // any localhost origin (403 on the preflight), so balances and the faucet
  // failed in the app. A real name under our domain is accepted everywhere.
  // Served from the APK itself; nothing is fetched from this address. Must be
  // in Privy's allowed origins and in APP_ORIGINS (api/_lib.ts).
  server: { hostname: "app.ratpool.example", androidScheme: "https" },
  android: {
    // The game draws its own backgrounds; black behind them, never white.
    backgroundColor: "#0d0b0a",
    // Chrome DevTools can attach to the game over USB only on a test build
    // (RATPOOL_DEBUG=1 at `cap sync`), for measuring it on a real phone. A
    // build for players never sets it.
    webContentsDebuggingEnabled: process.env.RATPOOL_DEBUG === "1",
  },
};

export default config;
