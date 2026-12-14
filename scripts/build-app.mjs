// Builds the Android app's web half and copies it into the native project.
//
//   node scripts/build-app.mjs
//
// Then build the APK in WSL:  bash scripts/build-android.sh
//
// The game is built with `--mode app` (.env.app: the full server address plus
// the same public devnet settings /play ships) at base "/", into dist-app/,
// which Capacitor copies into android/app/src/main/assets/public.
import { execSync } from "node:child_process";
import { existsSync, rmSync } from "node:fs";

const run = (cmd, env) => execSync(cmd, { stdio: "inherit", env: { ...process.env, ...env } });

rmSync("dist-app", { recursive: true, force: true });
run("pnpm exec tsc -b");
// The game's build needs more than Node's default 2 GB heap on an 8 GB laptop.
run("pnpm exec vite build --mode app", { VITE_BASE: "/", VITE_OUTDIR: "dist-app", NODE_OPTIONS: "--max-old-space-size=4096" });
if (!existsSync("android")) run("pnpm exec cap add android");
run("pnpm exec cap sync android");
console.log("build-app: dist-app/ built and synced into android/");
