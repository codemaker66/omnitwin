#!/usr/bin/env bash
# The front door as its first screen gives way to the page, in Chrome's, Firefox's and Safari's engine: the same picture, never a frame without it, and what somebody is doing just then still counts.
source "$(dirname "$0")/../lab.sh"
export PW_TEST_SCREENSHOT_NO_FONTS_READY=1
(cd "$TENX_TREE" && timeout 500 pnpm --filter @omnitwin/web exec playwright install --with-deps chromium firefox webkit > "$LAB/logs/browsers.log" 2>&1) & c=$!
timed second_tree before before.patch || exit 1
(timed site_build after) & a=$!
TENX_TREE="$TREES/before" timed site_build before || exit 1
wait $a || exit 1; wait $c || { tail -5 "$LAB/logs/browsers.log"; exit 1; }
say "browsers are here"
n=5700
for e in chromium firefox webkit; do
  for v in before after; do node "$LAB/pub/hold.mjs" --dist="$LAB/build/$v" --public="$TENX_TREE/packages/web/public" --config="$TENX_TREE/packages/web/vercel.json" --port=$n > "$LAB/logs/hold-$n.log" 2>&1 & eval "$v=http://localhost:$n"; n=$((n + 1)); done
  sleep 1; (timed node "$LAB/pub/look.mjs" --engine=$e --before=$before --after=$after --out="$LAB/results/look" 2>&1) &
  eval "p_$e=$!"
done
wait $p_chromium $p_firefox $p_webkit
# What the block costs at every other address that is served the same document; alone, so that nothing else is on the processor.
node "$LAB/pub/cost.mjs" --before="$LAB/build/before/index.html" --after="$LAB/build/after/index.html" --goes=41
# The same places of the whole page, as it was and as it is.
node "$LAB/pub/places.mjs" --before=http://localhost:5700 --after=http://localhost:5701
node "$LAB/pub/pairs.mjs" --site=http://localhost:5701 --cuts="$LAB/pub/swap" --out="$LAB/results/pairs"
rm -rf "$LAB"/results/look/*/films
du -sh "$LAB/results"; true
