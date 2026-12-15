#!/usr/bin/env bash
# Build the Marketplace copy of Near-Miss Radar in ../near-miss-radar-marketplace.
#
# Why a copy: once a Forge app is listed on the Marketplace it can no longer be shared with an
# installation link. The Codegeist judges install the original app with such a link, so the
# Marketplace listing uses a second app (same code, its own app id) and the original stays as it is.
#
# The copy is rebuilt from the last commit every time; only its app id is kept between runs
# (in .marketplace-app-id inside the copy). Private paths are never copied.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${MARKETPLACE_DIR:-../near-miss-radar-marketplace}"
ORIG_ID="fada3ecb-b7bb-478c-b2a4-e582868ea4cb"
mkdir -p "$OUT"
NEW_ID=""
[ -f "$OUT/.marketplace-app-id" ] && NEW_ID="$(cat "$OUT/.marketplace-app-id")"

# Replace everything except the Forge link state, installed packages and the saved id.
find "$OUT" -mindepth 1 -maxdepth 1 ! -name .marketplace-app-id ! -name node_modules ! -name .forge -exec rm -rf {} +
find "$OUT/static/radar" -mindepth 1 -maxdepth 1 ! -name node_modules -exec rm -rf {} + 2>/dev/null || true
git archive HEAD | tar -x -C "$OUT" --exclude=devpost --exclude=video --exclude=PLAN.md

# Its own Rovo tag, so both apps can be installed on one site without a clash.
sed -i 's/^    tag: nmradar$/    tag: nearmissradar/' "$OUT/manifest.yml"

if [ -n "$NEW_ID" ]; then
  # Point the manifest, README and agent skill at the Marketplace app.
  grep -rlI --exclude-dir=node_modules "$ORIG_ID" "$OUT" | xargs -r sed -i "s/$ORIG_ID/$NEW_ID/g"
  echo "Marketplace copy ready in $OUT (app $NEW_ID)"
else
  echo "Marketplace copy ready in $OUT, not registered yet (run forge register there, then save the id in .marketplace-app-id)"
fi
