#!/usr/bin/env bash
# Two people in one layout, with the moves of the later orders added: the change's live client beside the one before it.
# On the sessions' own link, where a read already asked is answered after the link has dropped.
set -u
. .audit-lab/lib.sh
BEFORE=3e025e667043a98a11f4c397ed3465420b0a3016
CLIENT=packages/web/src/lib/layout-live/live-client.ts
HERE=packages/web/src/lib/layout-live/__tests__
mkdir -p "$LAB_OUT/notes"
probes() {
  lab_probe wide-gaps.test.ts "$HERE/zz-wide-gaps.test.ts"
}
play() {
  lab_step "$1" - packages/web env LAB_VARIANT="$1" LAB_SESSIONS=0 LAB_OUTSIDE_SESSIONS=0 LAB_WIDE_SESSIONS=5000 LAB_STORIES=5000 timeout 1200 npx vitest run --reporter=verbose src/lib/layout-live/__tests__/zz-wide-gaps.test.ts -t "the moves of the later orders"
}
probes
play gaps-the-change
probes
lab_old "$BEFORE" "$CLIENT"
play gaps-before-the-change
