# The old leaflet on 5811 and the new one on 5821, over 5911 and 5912 (each site takes three ports in a row) when the narrow line is there. The rest of the site is the same.
sed -i 's|".png": "image/png"|".png": "image/png", ".jpeg": "image/jpeg"|' "$LAB/bench/site.mjs"
both() {
  local base; base=$(cat "$LAB/base.txt"); mkdir -p "$LAB/build/none" "$LAB/build/old"
  git -C "$TENX_TREE" cat-file -e "$base" 2> /dev/null || git -C "$TENX_TREE" fetch -q --depth=1 origin "$base" || return 1
  if [ "$1" != none ]; then rm -rf "$LAB/build/old"; cp -r "$LAB/build/$1" "$LAB/build/old"; fi
  mkdir -p "$LAB/build/old/trades-house-media" && git -C "$TENX_TREE" show "$base:packages/web/public/trades-house-media/leaflet.html" > "$LAB/build/old/trades-house-media/leaflet.html" || return 1
  grep -c 'assets/crests/' "$LAB/build/old/trades-house-media/leaflet.html"; grep -c 'assets/leaflet/' "$TENX_TREE/packages/web/public/trades-house-media/leaflet.html"
  site old 5811 1 0 && site "$1" 5821 1 0
}
both_down() { site_down 5811; site_down 5821; sleep 1; }
line() { node "$LAB/line.mjs" "$1" "$2" 5911=127.0.0.1:5811 5912=127.0.0.1:5821 > "$LAB/logs/line.log" 2>&1 & LINE=$!; for _ in $(seq 1 40); do grep -q ready "$LAB/logs/line.log" && return 0; sleep 0.25; done; cat "$LAB/logs/line.log"; return 1; }
line_down() { kill -TERM "$LINE" 2> /dev/null; wait "$LINE" 2> /dev/null; sleep 1; }
