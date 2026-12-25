# The steps both jobs share for the new planner: a browser, the server with stand-in pictures, and one short try that decides how the page is told to draw.
S="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
serve() {
  # 5700 = as it stands; 5702 = the same folder, sent with the candidate mend.
  node "$S/serve.mjs" --studio="$TENX_TREE/packages/studio" --port=5700 > "$LAB/logs/studio.log" 2>&1 &
  node "$S/serve.mjs" --studio="$TENX_TREE/packages/studio" --port=5702 --mend=yes > "$LAB/logs/studio-mend.log" 2>&1 &
  for _ in $(seq 1 60); do grep -q '"ready":true' "$LAB/logs/studio.log" && grep -q '"ready":true' "$LAB/logs/studio-mend.log" && return 0; sleep 0.25; done; tail -20 "$LAB/logs/studio.log" "$LAB/logs/studio-mend.log"; return 1
}
# try_one: the small plan only. If it does not open as on a graphics card, the rest is measured as the planner behaves when the browser draws in software.
try_one() {
  if ! opens hardware; then export STUDIO_SOFT=1; say "as on a graphics card it did not open: trying as in software"; opens software || return 1; fi
}
opens() { timed timeout 330 node "$S/keep.mjs" --label="try-$1" --plan=dinner:22 --parts=page --rounds=0; [ -s "$LAB/results/try-$1.json" ] && ! grep -q "\"failed\"" "$LAB/results/try-$1.json"; }
LEFT() { echo $(( ${UNTIL:-1200} - SECONDS )); }
