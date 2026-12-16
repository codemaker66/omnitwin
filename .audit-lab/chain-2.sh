#!/usr/bin/env bash
# The held-table sessions as the family first ran them, on the pushed head's planner: the twenty sessions whose table ended nowhere, each
# told request by request (who saved, against which revision, what each page held, what each was told, and every stored
# revision), then two thousand sessions untold, listing those whose table ends nowhere or twice. Both steps exit 0.
set -u
. .audit-lab/lib.sh
PUSHED=7e059547e6108d14f2bf7518018982d786ae2ca8
MASTER=e2ff4b4a68cc3e7fe152ffec45f3ed8a40b5d942
WEB=packages/web/src
PLANNER_ON_MASTER="$WEB/stores/editor-store.ts $WEB/lib/saved-layout-content.ts $WEB/lib/anonymous-planner-draft.ts $WEB/api/configurations.ts $WEB/lib/layout-live/live-document.ts $WEB/lib/layout-live/live-client.ts"
PROBE=src/lib/layout-live/__tests__/zz-lab-held-trace.test.ts
lab_old "$PUSHED" "$WEB/stores/editor-store.ts" "$WEB/lib/unheard-save.ts"
lab_probe zz-lab-held-trace.test.ts packages/web/$PROBE
lab_step twenty-told - packages/web env LAB_VARIANT=pushed-head-twenty LAB_HELD_TRACE_SEEDS=53,81,94,177,223,239,322,360,663,948,1019,1086,1088,1438,1455,1549,1712,1930,1960,1985 timeout 1200 npx vitest run --reporter=verbose "$PROBE"
lab_old "$PUSHED" "$WEB/stores/editor-store.ts" "$WEB/lib/unheard-save.ts"
lab_probe zz-lab-held-trace.test.ts packages/web/$PROBE
lab_step two-thousand-listed - packages/web env LAB_VARIANT=pushed-head-two-thousand LAB_HELD_SESSIONS=2000 timeout 1500 npx vitest run --reporter=verbose "$PROBE"
