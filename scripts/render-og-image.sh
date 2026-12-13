#!/usr/bin/env bash
# Renders scripts/og-image.html to public/og-image.png with headless Chrome.
set -euo pipefail
cd "$(dirname "$0")/.."
CHROME="${CHROME:-/Applications/Google Chrome.app/Contents/MacOS/Google Chrome}"
"$CHROME" --headless=new --disable-gpu --hide-scrollbars --force-device-scale-factor=1 \
  --window-size=1200,630 --virtual-time-budget=2000 \
  --screenshot="$PWD/public/og-image.png" "file://$PWD/scripts/og-image.html" >/dev/null 2>&1
echo "wrote public/og-image.png"
