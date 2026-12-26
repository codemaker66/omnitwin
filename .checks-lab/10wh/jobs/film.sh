#!/usr/bin/env bash
# What a visitor sees while the front page comes: filmed as it was and with the change, in Safari's engine, on an old phone's line and a phone's; pictures at fixed moments after the visit began.
source "$(dirname "$0")/../lab.sh"; source "$LAB/pub/wire.sh"; source "$LAB/pub/common.sh"
(cd "$TENX_TREE" && timeout 400 pnpm --filter @omnitwin/web exec playwright install --with-deps webkit > "$LAB/logs/webkit.log" 2>&1) || { tail -5 "$LAB/logs/webkit.log"; exit 1; }
film() { within lab node "$LAB/pub/strip.mjs" --line=$1 --goes=$2 --at=$3 "before=https://site.localhost:${AT[before]}" "after=https://site.localhost:${AT[after]}"; }
wire lab $(line_for oldphone); film oldphone 2 300,500,1000,1500,2000,2500,3000,3500,4000,4300,4600,5000,6000 || exit 1; say "old phone filmed"
wire lab $(line_for phone); film phone 2 200,300,500,700,900,1100,1300,1600,2000,2500 || exit 1; say "phone filmed"
du -sh "$LAB/results"; true
