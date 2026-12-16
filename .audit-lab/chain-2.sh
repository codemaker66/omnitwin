#!/usr/bin/env bash
# The same six, told the same way, where a person whose reloaded page could not load the layout reloads it again once
# their link is up, instead of acting on a page that shows no planner.
set -u
. .audit-lab/lib.sh
SEEDS=4540:own,6001:grid,8538:grid,3063:grid,5126:grid,7757:own
lab_probe zz-lab-rare-trace.test.ts packages/web/src/lib/layout-live/__tests__/zz-lab-rare-trace.test.ts
lab_step six-gone-told-reload-again - packages/web env LAB_VARIANT=six-gone-told-reload-again LAB_RETRY_FAILED_LOAD=1 LAB_SESSIONS=0 LAB_SEEDS="$SEEDS" timeout 1200 npx vitest run src/lib/layout-live/__tests__/zz-lab-rare-trace.test.ts
