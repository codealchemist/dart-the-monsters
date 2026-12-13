#!/usr/bin/env bash
# Renders scripts/icon.html to the PNG icons in public/icons with headless Chrome + ImageMagick.
set -euo pipefail
cd "$(dirname "$0")/.."
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
TMP="$(mktemp -d)"
shot() {
  "$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
    --default-background-color=00000000 --window-size=512,512 --virtual-time-budget=1000 \
    --screenshot="$TMP/$1.png" "file://$PWD/scripts/icon.html?variant=$1" >/dev/null 2>&1
}
shot any
shot maskable
mkdir -p public/icons
# -strip and maximum compression: lossless, about 13% smaller than Chrome's PNGs
png() { magick "${@:1:$#-1}" -strip -define png:compression-level=9 "${@: -1}"; }
png "$TMP/any.png" public/icons/icon-512.png
png "$TMP/any.png" -resize 192x192 public/icons/icon-192.png
png "$TMP/maskable.png" public/icons/maskable-512.png
png "$TMP/maskable.png" -resize 192x192 public/icons/maskable-192.png
png "$TMP/maskable.png" -resize 180x180 -background '#1b1033' -alpha remove public/icons/apple-touch-icon.png
png "$TMP/any.png" -resize 32x32 public/icons/favicon-32.png
rm -rf "$TMP"
echo "wrote public/icons"
