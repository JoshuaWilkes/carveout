#!/usr/bin/env bash
# Downloads the bundled lettering styles into public/fonts as static TrueType files.
#
# All families are open source — SIL OFL 1.1, except Roboto Slab which is
# Apache-2.0. Attribution and licence text live in public/fonts/LICENCES.txt.
# Google Fonts serves a static TTF instance of each (variable) family when the
# request advertises a legacy user agent, which is what opentype.js needs — it
# reads `glyf` outlines and does not apply variable-font deltas.
#
# Re-run from the repo root:  ./scripts/fetch-fonts.sh
set -euo pipefail

cd "$(dirname "$0")/.."
mkdir -p public/fonts
cd public/fonts

# id|Family Name|weight
FONTS=(
  "cinzel|Cinzel|700"
  "ebgaramond|EB Garamond|600"
  "cormorant|Cormorant Garamond|600"
  "playfair|Playfair Display|700"
  "merriweather|Merriweather|700"
  "robotoslab|Roboto Slab|700"
  "montserrat|Montserrat|700"
  "oswald|Oswald|500"
  "bebasneue|Bebas Neue|400"
  "stardos|Stardos Stencil|700"
  "dancingscript|Dancing Script|700"
  "greatvibes|Great Vibes|400"
  "unifraktur|UnifrakturMaguntia|400"
)

for entry in "${FONTS[@]}"; do
  IFS='|' read -r id family weight <<< "$entry"
  out="$id.ttf"
  query=$(printf '%s' "$family" | sed 's/ /+/g')
  css=$(curl -sfL --max-time 40 -A "Mozilla/4.0" \
        "https://fonts.googleapis.com/css2?family=${query}:wght@${weight}") || {
    echo "  !! css lookup failed: $family"; continue; }
  url=$(printf '%s' "$css" | grep -o 'https://[^)]*\.ttf' | head -1)
  if [ -z "$url" ]; then echo "  !! no ttf url: $family"; continue; fi
  curl -sfL --max-time 60 -o "$out" "$url"
  printf '  %-18s %8s bytes  (%s %s)\n' "$out" "$(stat -f%z "$out" 2>/dev/null || stat -c%s "$out")" "$family" "$weight"
done

echo "done."
