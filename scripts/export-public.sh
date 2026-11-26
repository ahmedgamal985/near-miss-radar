#!/usr/bin/env bash
# Publish the code to the GitHub repo WITHOUT private material.
# Never exported: devpost/ (holds the signed install link and notes), video/, PLAN.md.
# The GitHub repo gets a fresh history, so nothing private can leak through old commits.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT="${PUBLIC_DIR:-../near-miss-radar-public}"
REMOTE="${PUBLIC_REMOTE:-https://github.com/ahmedgamal985/near-miss-radar.git}"
mkdir -p "$OUT"
# Replace the working tree with the current committed files, minus the private paths.
find "$OUT" -mindepth 1 -maxdepth 1 ! -name .git -exec rm -rf {} +
git archive HEAD | tar -x -C "$OUT" --exclude=devpost --exclude=video --exclude=PLAN.md
# Belt and braces: refuse to publish anything that looks like an install link or a key.
if grep -rIl --exclude-dir=.git -E "signature=A[Y]|xi-api-k[e]y|sk-[A-Za-z0-9]{20}" "$OUT"; then
  echo "Refusing to publish: private data found above." >&2
  exit 1
fi
cd "$OUT"
[ -d .git ] || { git init -q -b main; git remote add origin "$REMOTE"; }
# Never publish a work email: commit with the GitHub noreply address of the account.
git config --local user.name "Ahmed Gamal"
git config --local user.email "$(gh api user --jq .id)+$(gh api user --jq .login)@users.noreply.github.com"
git add -A
git commit -q -m "Sync from the development repo ($(date -u +%Y-%m-%d))" || echo "Nothing new to publish."
git push -q origin main
echo "Published to $REMOTE"
