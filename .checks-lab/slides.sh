#!/usr/bin/env bash
# Runs a command with the scrolling part of the sheet given no position of its own, as it was before, then puts it back.
set -u
F=packages/web/src/components/editor/EventDetailsPanel.tsx
KEEP=$(mktemp); cp "$F" "$KEEP"
sed -i 's/position: "relative", flex: "1 1000 auto"/flex: "1 1000 auto"/' "$F"
cmp -s "$F" "$KEEP" && { echo "the fault was not planted"; exit 0; }
git diff --stat -- packages
"$@"; s=$?
cp "$KEEP" "$F"
exit $s
