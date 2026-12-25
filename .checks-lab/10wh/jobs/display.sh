#!/usr/bin/env bash
# As CI plays it: under xvfb-run, with CI set.
source "$(dirname "$0")/../lab.sh"; source "$LAB/common.sh"
timed chromium_in || exit 1
export CI=true; BEFORE="xvfb-run --auto-servernum"
export E2E_PORT=5199
(cd "$WEB" && $BEFORE node "$LAB/draws.mjs")
for go in 1 2 3; do for v in before after; do web_of "$([ $v = before ] && echo "$BASE_COMMIT" || echo HEAD)"; echo "=== $v, go $go"; timed play "display-$v-$go" $BEFORE; done; done
web_of HEAD; exit 0
