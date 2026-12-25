#!/usr/bin/env bash
# The printable leaflet, the old page and the new one in turns, five goes each: how long until its pictures are there, on three devices, first visit and again.
source "$(dirname "$0")/../lab.sh"
source "$LAB/both.sh"; source "$LAB/mutants.sh"
timed chromium_in || exit 1
both none || exit 1
failed=0
while IFS=: read -r name mbps rtt goes; do line "$mbps" "$rtt" || exit 1; timed node "$LAB/leaf.mjs" "$name" "$goes" 5911 5912 || failed=1; line_down; done <<< $'oldphone:1.6:150:5\nphone:9:60:5\noffice:50:20:5\noldphone-lying:1.6:150:3\nphone-lying:9:60:3'
timed mutants || failed=1
exit $failed
