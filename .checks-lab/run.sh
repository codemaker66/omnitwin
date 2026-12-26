#!/usr/bin/env bash
# From a press to the next page, on the real site, with the project's own measuring tool. Read only: under --live no host but the site
# and its sign-in service can be reached, the API included, so nothing can be written; nothing is typed and nobody signs in.
set -uo pipefail
PART=$1; OUT=$PWD/lab-out; mkdir -p "$OUT"; cd packages/web
pnpm exec playwright install --with-deps chromium > "$OUT/install.log" 2>&1 || tail -5 "$OUT/install.log" | sed 's/^/LAB /'
echo "LAB the live site: $(curl -s https://venviewer.com/ | grep -oE 'assets/index-[A-Za-z0-9_-]+\.js' | head -1), $(date -u +%H:%M:%SZ)"
S=$SECONDS
timeout 1080 node scripts/page-moves/measure.mjs --live https://venviewer.com --profile "${PART#press-}" --moves home\>login,home\>signinform,home\>about,home\>enquire,home\>privacy,about\>rooms,about\>login --runs 9 --settle 1500 --out "$OUT/$PART" > "$OUT/$PART.log" 2>&1
code=$?; sed 's/^/LAB /' "$OUT/$PART.log" | tail -60 | cut -c1-300; echo "LAB $PART ended with $code after $((SECONDS - S)) s"; exit $code
