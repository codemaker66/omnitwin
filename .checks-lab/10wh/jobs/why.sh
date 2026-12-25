#!/usr/bin/env bash
# Why did the browser case find another screen? The same comparison on the built site and on the development server, element by element and frame by frame.
source "$(dirname "$0")/../lab.sh"
export CI=true PICTURES="$LAB/results/pictures"
(timed chromium_in) & c=$!
timed site_build built || exit 1; wait $c || exit 1
node "$LAB/pub/hold.mjs" --dist="$LAB/build/built" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port=5700 > "$LAB/logs/hold.log" 2>&1 & h=$!
sleep 1; timed timeout 240 node "$LAB/pub/same.mjs" --site=http://localhost:5700; kill $h
(cd "$TENX_TREE/packages/web" && exec pnpm exec vite --host 127.0.0.1 --port 5173 --strictPort > "$LAB/logs/dev.log" 2>&1) & 
for _ in $(seq 1 60); do curl -sf http://127.0.0.1:5173/ > /dev/null && break; sleep 1; done
timed timeout 60 node "$LAB/pub/same.mjs" --dev=http://127.0.0.1:5173 > /dev/null 2>&1   # once to warm it
timed timeout 300 node "$LAB/pub/same.mjs" --dev=http://127.0.0.1:5173
true
