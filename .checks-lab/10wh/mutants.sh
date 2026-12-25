# The new test must pass on the change and be red without it, or with a part of it broken, each time for the right reason. On this throwaway checkout only.
mutants() {
  local web="$TENX_TREE/packages/web" page="$TENX_TREE/packages/web/public/trades-house-media/leaflet.html" good="$LAB/logs/good.html" bad=0
  cp "$page" "$good"
  try() { (cd "$web" && pnpm exec vitest run src/__tests__/trades-house-leaflet-pictures.test.ts --reporter=default) > "$LAB/logs/mutant-$1.log" 2>&1; local s=$?; grep -E "Tests |Test Files |FAIL|Error:" "$LAB/logs/mutant-$1.log" | sort -u | head -12; [ $s -eq 0 ] && echo "MUTANT $1: green" || echo "MUTANT $1: red"; return $s; }
  try as-it-is || bad=1
  cp "$LAB/build/old/trades-house-media/leaflet.html" "$page"; try old-page && bad=1
  sed 's|await Promise.all(|await Promise.any(|' "$good" > "$page"; cmp -s "$good" "$page" && bad=1; try drawn-too-early && bad=1
  sed "s|document.hidden .. printing ? startLater : start|start|" "$good" > "$page"; cmp -s "$good" "$page" && bad=1; try asks-while-hidden && bad=1
  sed "s|if (waited >= 3600000) return;||" "$good" > "$page"; cmp -s "$good" "$page" && bad=1; try asks-for-ever && bad=1
  sed "s|useLargePictures().catch(startLater)|useLargePictures().catch(() => undefined)|" "$good" > "$page"; cmp -s "$good" "$page" && bad=1; try never-again && bad=1
  sed "s|source.media = 'all';||" "$good" > "$page"; cmp -s "$good" "$page" && bad=1; try size-chooses-on-a-phone && bad=1
  sed 's|(max-width:500px)|(max-width:5000px)|' "$good" > "$page"; cmp -s "$good" "$page" && bad=1; try every-window-is-a-phone && bad=1
  sed "s|window.addEventListener('load', start, { once: true });|start();|" "$good" > "$page"; cmp -s "$good" "$page" && bad=1; try both-sets-at-once && bad=1
  sed '/^  } else {$/,/^  }$/s|source.remove()|undefined|' "$good" > "$page"; cmp -s "$good" "$page" && bad=1; try size-chooses-on-a-computer && bad=1
  sed 's|<source media="(max-width:500px)" srcset="assets/leaflet/wrights-96.webp">||' "$good" > "$page"; cmp -s "$good" "$page" && bad=1; try one-crest-large && bad=1
  sed 's|--dome:url(assets/leaflet/aerial-dome-1120.webp)|--dome:url(assets/aerial-dome.jpg)|' "$good" > "$page"; cmp -s "$good" "$page" && bad=1; try one-original-left && bad=1
  cp "$good" "$page"; [ $bad -eq 0 ] && echo "MUTANTS as wanted" || echo "MUTANTS NOT as wanted"; return $bad
}
