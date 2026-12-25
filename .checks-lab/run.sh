#!/usr/bin/env bash
# The live site, read only.
set -uo pipefail
PART=$1; OUT=$PWD/lab-out; LAB=$PWD/.checks-lab; mkdir -p "$OUT"; cd packages/web
pnpm exec playwright install --with-deps chromium firefox webkit > "$OUT/install.log" 2>&1 || tail -5 "$OUT/install.log" | sed 's/^/LAB /'
timeout 1200 node "$LAB/live.mjs" "$PART" "$OUT/$PART" > "$OUT/$PART.log" 2>&1; code=$?
sed 's/^/LAB /' "$OUT/$PART.log" | tail -120; echo "LAB $PART ended with $code"; exit $code
