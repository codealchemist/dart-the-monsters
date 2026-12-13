#!/usr/bin/env bash
# Renders scripts/og-image.html to public/og-image.jpg with headless Chrome.
# JPEG at quality 88 with full colour detail (4:4:4): about 3x smaller than
# PNG and looks the same in link previews.
set -euo pipefail
cd "$(dirname "$0")/.."
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
TMP="$(mktemp -d)"
"$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
  --window-size=1200,630 --virtual-time-budget=2000 \
  --screenshot="$TMP/og.png" "file://$PWD/scripts/og-image.html" >/dev/null 2>&1
magick "$TMP/og.png" -strip -sampling-factor 4:4:4 -quality 88 public/og-image.jpg
rm -rf "$TMP"
echo "wrote public/og-image.jpg"
