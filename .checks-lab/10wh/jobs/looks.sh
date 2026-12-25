#!/usr/bin/env bash
# The leaflet's looks on screens and on paper, prints taken early on a slow line, a line that drops, and the leaflet inside the site's own page.
source "$(dirname "$0")/../lab.sh"
source "$LAB/both.sh"
timed chromium_in || exit 1
command -v pdftoppm > /dev/null || sudo apt-get install -y -qq poppler-utils > "$LAB/logs/poppler.log" 2>&1
both none || exit 1
failed=0
timed node "$LAB/print.mjs" 5811 5821 proof || failed=1
for v in old new; do pdftoppm -r 300 -png "$LAB/results/proof-$v.pdf" "$LAB/results/proof-$v"; done
timed node "$LAB/print.mjs" 5811 5821 looks || failed=1
timed node "$LAB/turns.mjs" 5821 || failed=1
line 1.6 150 || exit 1
timed node "$LAB/print.mjs" 5911 5912 1500,3500,7000,all || failed=1
for f in "$LAB"/results/print-*.pdf; do pdftoppm -r 100 -png "$f" "${f%.pdf}"; done
timed node "$LAB/leaf.mjs" oldphone 2 5911 5912 --drop=silent || failed=1
timed node "$LAB/leaf.mjs" oldphone 1 5911 5912 --drop=offline || failed=1
line_down; both_down
timed site_build new || exit 1
both new || exit 1
while IFS=: read -r name mbps rtt goes; do line "$mbps" "$rtt" || exit 1; timed node "$LAB/leaf.mjs" "$name" "$goes" 5911 5912 --page=/trades-house/leaflet --label=page --shot="page-$name" || failed=1; line_down; done <<< $'phone:9:60:3\noffice:50:20:3\noldphone:1.6:150:1'
exit $failed
