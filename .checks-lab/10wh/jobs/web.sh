#!/usr/bin/env bash
# The web's own tests, all of them, in two halves one after the other: this change touches two words that many screens read.
source "$(dirname "$0")/../lab.sh"
cd "$GITHUB_WORKSPACE/packages/web" || exit 1
failed=0
for half in 1/2 2/2; do
  timed pnpm exec vitest run --reporter=dot --shard="$half" > "$LAB/logs/web-${half%/*}.log" 2>&1 || failed=1
  grep -aE "Test Files|  Tests |FAIL|ms, status" "$LAB/logs/web-${half%/*}.log"
done
exit $failed
