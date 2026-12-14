#!/usr/bin/env bash
# Builds the signed RatPool Android app (native Capacitor shell with the game
# bundled inside). Run `node scripts/build-app.mjs` on Windows first, then:
#
#   bash scripts/build-android.sh
#
# Makes the launcher icons and splash from the crest, then builds with the
# release key kept outside the repo (~/ratpool-public-keys, see README.md).
# Prints only the key's public SHA-256, which must match
# site/public/.well-known/assetlinks.json for the sign-in link to reach the app.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RES="$ROOT/android/app/src/main/res"
BADGE="$ROOT/public/assets/badge.png"
export ANDROID_HOME="$HOME/android-sdk"
export JAVA_HOME=/usr/lib/jvm/java-21-openjdk-amd64
KEYS="$HOME/ratpool-public-keys"
GROUND="#0D0B0A"

# Icons and splash are made from the crest, and only when the crest has
# changed: remaking them every build rewrote 27 PNGs on the Windows drive (and
# left them all showing as modified in git) for nothing.
STAMP="$RES/.crest.sha"
CREST_SHA="$(sha256sum "$BADGE" | cut -d' ' -f1)"
if [ "$(cat "$STAMP" 2>/dev/null)" != "$CREST_SHA" ]; then

# Launcher icons: the crest on the game's ground colour. Legacy square/round
# icons, plus the adaptive foreground (108dp canvas, art inside the 66dp safe zone).
for spec in mdpi:48:108 hdpi:72:162 xhdpi:96:216 xxhdpi:144:324 xxxhdpi:192:432; do
  IFS=: read -r d n f <<< "$spec"
  mkdir -p "$RES/mipmap-$d"
  magick "$BADGE" -resize "$((n * 84 / 100))x$((n * 84 / 100))" -background "$GROUND" \
    -gravity center -extent "${n}x${n}" "$RES/mipmap-$d/ic_launcher.png"
  cp "$RES/mipmap-$d/ic_launcher.png" "$RES/mipmap-$d/ic_launcher_round.png"
  magick "$BADGE" -resize "$((f * 52 / 100))x$((f * 52 / 100))" -background none \
    -gravity center -extent "${f}x${f}" "$RES/mipmap-$d/ic_launcher_foreground.png"
done
cat > "$RES/values/ic_launcher_background.xml" <<EOF
<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">$GROUND</color>
</resources>
EOF

# Splash: the crest centred on the ground colour, at every size Capacitor ships.
find "$RES" -name splash.png | while read -r s; do
  size=$(magick identify -format '%wx%h' "$s")
  w=${size%x*}
  h=${size#*x}
  m=$(( (w < h ? w : h) * 30 / 100 ))
  magick -size "${w}x${h}" "xc:$GROUND" \( "$BADGE" -resize "${m}x${m}" \) -gravity center -composite "$s"
done
echo "$CREST_SHA" > "$STAMP"
fi

# Build.
PASS="$(grep '^storePassword=' "$KEYS/signing.properties" | cut -d= -f2-)"
echo -n "release key SHA-256: "
RATPOOL_KEY_PASS="$PASS" keytool -list -v -keystore "$KEYS/ratpool-release.jks" -alias ratpool -storepass:env RATPOOL_KEY_PASS 2>/dev/null \
  | grep 'SHA256:' | sed 's/.*SHA256: //'
# Built on the Linux disk, not the Windows one: Gradle reading and writing
# tens of thousands of small files through /mnt/c took 30-40 minutes a build.
# The project, and the Capacitor modules it points into (../node_modules/.pnpm,
# see android/capacitor.settings.gradle), are mirrored to ~/ratpool-public-build with
# the same layout; Gradle's caches stay there between builds; only the
# finished APK and Play-upload AAB are copied back.
WORK="$HOME/ratpool-public-build"
mkdir -p "$WORK/node_modules/.pnpm"
rsync -a --delete --exclude .gradle --exclude /build --exclude /app/build "$ROOT/android/" "$WORK/android/"
for mod in $(grep -o "node_modules/.pnpm/[^/]*" "$ROOT/android/capacitor.settings.gradle" | sort -u); do
  rsync -aL --delete "$ROOT/$mod/" "$WORK/$mod/"
done
cd "$WORK/android"
chmod +x gradlew
RATPOOL_SIGNING="$KEYS/signing.properties" ./gradlew assembleRelease bundleRelease -q
VERSION_NAME="$(sed -n 's/.*versionName "\([^"]*\)".*/\1/p' "$ROOT/android/app/build.gradle" | head -1)"
test -n "$VERSION_NAME"
OUT="$ROOT/android/app/build/outputs/apk/release"
mkdir -p "$OUT"
cp app/build/outputs/apk/release/app-release.apk "$OUT/app-release.apk"
cp app/build/outputs/apk/release/app-release.apk "$OUT/RatPool-$VERSION_NAME.apk"
BUNDLE_OUT="$ROOT/android/app/build/outputs/bundle/release"
mkdir -p "$BUNDLE_OUT"
cp app/build/outputs/bundle/release/app-release.aab "$BUNDLE_OUT/app-release.aab"
cp app/build/outputs/bundle/release/app-release.aab "$BUNDLE_OUT/RatPool-$VERSION_NAME.aab"
ls -la "$OUT/RatPool-$VERSION_NAME.apk" "$BUNDLE_OUT/RatPool-$VERSION_NAME.aab"
