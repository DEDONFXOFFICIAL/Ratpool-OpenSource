#!/usr/bin/env bash
# Imports the approved art from art-drop/high-quality into the game and the
# website, sized for real use. Runs in WSL (ImageMagick 7):
#
#   bash scripts/import-art.sh
#
# Weapons: trimmed to their visible pixels (alpha > 8%), scaled to a width
# that stays crisp in the arena and the store, written to
# public/assets/items/v2/. Prints each trim box so the grip and barrel anchors
# (art-drop/high-quality/anchors.json, in original-canvas pixels) can be turned
# into fractions of the trimmed art.
#
# Lobbies: the 3840px key art as WebP for the game (1920 wide) and the website
# pool cards (960 wide).
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SRC="$ROOT/art-drop/high-quality"
ITEMS="$ROOT/public/assets/items/v2"
LOBBY_GAME="$ROOT/public/assets/lobbies"
LOBBY_SITE="$ROOT/site/public/assets/pools"
mkdir -p "$ITEMS" "$LOBBY_GAME" "$LOBBY_SITE"

# name-in-art-drop  output-name  output-width
while read -r src out width; do
  in="$SRC/weapons/$src.png"
  box=$(magick "$in" -alpha extract -threshold 8% -format "%@" info:)
  magick "$in" -crop "$box" +repage -resize "${width}x" -strip "$ITEMS/$out.png"
  echo "$out $box $(magick identify -format '%wx%h' "$ITEMS/$out.png")"
done <<'EOF'
weapon-pistol pistol 320
weapon-smg smg 440
weapon-shotgun shotgun 540
weapon-assault-rifle rifle 560
weapon-sniper sniper 660
weapon-bazooka bazooka 700
weapon-cutlass cutlass 470
projectile-rocket missile 96
grenade grenade 160
jetpack jetpack 220
EOF

for l in drain sewer-works furnace vault; do
  magick "$SRC/lobbies/lobby-$l.png" -resize 1920x -quality 82 "$LOBBY_GAME/$l.webp"
  magick "$SRC/lobbies/lobby-$l.png" -resize 960x -quality 80 "$LOBBY_SITE/$l.webp"
done
ls -la "$ITEMS" "$LOBBY_GAME" "$LOBBY_SITE" | awk '{print $5, $9}'
