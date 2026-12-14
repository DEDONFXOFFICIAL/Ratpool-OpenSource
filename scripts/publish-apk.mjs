// Puts the built APK on the website for testers. This does NOT advertise an
// in-app update; activate-play-release.mjs does that after Google Play is live.
//
//   node scripts/build-app.mjs            (no RATPOOL_DEBUG: a build for players)
//   wsl ... scripts/build-android.sh
//   node scripts/publish-apk.mjs          then commit and push site/public/download
//
// Bump versionCode in android/app/build.gradle for every published build, or
// phones will not offer it as an update.
// Optional minimum: RATPOOL_MIN_VERSION_CODE overrides site/public/download/min-version.txt.
// Supply a single integer to require older builds to update.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";

const cfg = JSON.parse(readFileSync("android/app/src/main/assets/capacitor.config.json", "utf8"));
if (cfg.android?.webContentsDebuggingEnabled) {
  throw new Error("This APK was built with RATPOOL_DEBUG=1; rebuild without it before publishing.");
}
const gradle = readFileSync("android/app/build.gradle", "utf8");
const versionCode = Number(gradle.match(/versionCode (\d+)/)?.[1]);
const versionName = gradle.match(/versionName "([^"]+)"/)?.[1];
if (!versionCode || !versionName) throw new Error("versionCode/versionName not found in build.gradle");

const minimumFile = "site/public/download/min-version.txt";
const minimum = process.env.RATPOOL_MIN_VERSION_CODE ??
  (existsSync(minimumFile) ? readFileSync(minimumFile, "utf8") : undefined);
const minVersionCode = minimum === undefined ? undefined : Number(minimum.trim());
if (minimum !== undefined && (!/^\d+$/.test(minimum.trim()) || !Number.isSafeInteger(minVersionCode))) {
  throw new Error("Minimum version code must be a single non-negative integer.");
}

mkdirSync("site/public/download", { recursive: true });
copyFileSync("android/app/build/outputs/apk/release/app-release.apk", "site/public/download/RatPool.apk");
writeFileSync("site/public/download/website-version.json", JSON.stringify({ versionCode, versionName, minVersionCode }) + "\n");
// The site's download link names the build, so no cache between a phone and
// the site (Cloudflare's, the browser's) can hand back the one before it:
// told to update, a player was given the old APK again for hours after each
// release (owner, 2026-10-20).
const page = "site/index.html";
const linked = readFileSync(page, 'utf8').replace('id="dl-apk" hidden', 'id="dl-apk"').replace('class="dl-help" hidden', 'class="dl-help"').replace(/\/download\/RatPool\.apk(?:\?v=\d+(?:&(?:amp;)?source=website)?)?"/g, `/download/RatPool.apk?v=${versionCode}&amp;source=website"`);
if (!linked.includes(`/download/RatPool.apk?v=${versionCode}&amp;source=website"`)) throw new Error("The download link in site/index.html was not found.");
writeFileSync(page, linked);
console.log(`publish-apk: RatPool.apk ${versionName} (${versionCode}) in site/public/download`);
