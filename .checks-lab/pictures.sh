#!/usr/bin/env bash
# The two picture scripts as they were and as they are, on the site's own development server.
cd packages/web || exit 2
pnpm exec vite --host 127.0.0.1 --port 5173 --strictPort > "$LAB_OUT/vite.log" 2>&1 & V=$!
for i in $(seq 1 90); do curl -sf http://127.0.0.1:5173/ > /dev/null && break; sleep 1; done
for s in visual-check run-of-show-visual-check; do
  # As it was: the outline's second number named z.
  sed -E 's/(\{ x: -?10\.5), y:/\1, z:/' "scripts/$s.mjs" > "scripts/$s.before.mjs"; echo "$s: $(diff "scripts/$s.mjs" "scripts/$s.before.mjs" | grep -c '^>') lines as before"
  for w in before now; do
    f=scripts/$s.mjs; [ $w = before ] && f=scripts/$s.before.mjs
    O="$LAB_OUT/$s-$w"; mkdir -p "$O"
    OUT_DIR="$O" BASE_URL=http://127.0.0.1:5173 PLAN_URL=http://127.0.0.1:5173/plan/46a90419-fc36-43b4-862e-8c90967e7515 VISUAL_DEVICE_SCALE_FACTOR=1 timeout 420 xvfb-run --auto-servernum node "$f" > "$O/said.txt" 2>&1
    echo "$s $w: exit $?"; tail -n 60 "$O/said.txt" | cut -c1-300
  done
done
kill $V; exit 0
