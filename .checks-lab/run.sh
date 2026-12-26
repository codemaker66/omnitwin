#!/usr/bin/env bash
# The live sign-in page, read only: how long somebody who has never been here waits for its form, and what is unanswered when it is long.
set -uo pipefail
PART=$1; OUT=$PWD/lab-out; LAB=$PWD/.checks-lab; mkdir -p "$OUT"; cd packages/web
pnpm exec playwright install --with-deps chromium firefox webkit > "$OUT/install.log" 2>&1 || tail -5 "$OUT/install.log" | sed 's/^/LAB /'
visits() { timeout 900 node "$LAB/signin.mjs" "$OUT/$1" "$2" "$1" > "$OUT/$1.log" 2>&1; echo "$1 ended with $?" >> "$OUT/$1.log"; }
visits chromium 40 & visits firefox 15 & visits webkit 15 & wait
for engine in chromium firefox webkit; do sed "s/^/LAB $engine | /" "$OUT/$engine.log" | tail -60; done
grep -q "ended with 0" "$OUT/chromium.log"; code=$?
echo "LAB $PART ended with $code"; exit $code
