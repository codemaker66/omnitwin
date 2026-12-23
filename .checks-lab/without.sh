#!/usr/bin/env bash
# Runs a command with one rule of the sheet taken out by name, then puts the file back.
set -u
F=packages/web/src/components/editor/EventDetailsPanel.tsx
KEEP=$(mktemp); cp "$F" "$KEEP"
case $1 in
  place) sed -i 's/position: "relative", flex: "1 1000 auto"/flex: "1 1000 auto"/' "$F" ;;
  double-press) sed -i 's/state === null || isASecondPress ? null : removal/state === null ? null : removal/' "$F" ;;
  second-tap) sed -i 's/ onClickCapture={holdTheSecondPress}//' "$F" ;;
esac
shift
cmp -s "$F" "$KEEP" && { echo "the fault was not planted"; exit 0; }
git diff --stat -- packages
"$@"; s=$?
cp "$KEEP" "$F"
exit $s
