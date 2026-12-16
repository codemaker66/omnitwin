#!/usr/bin/env bash
# The same twenty, told the same way, where a person whose reloaded page could not load the layout reloads it again
# once their link is up, instead of acting on a page that shows no planner.
set -u
. .audit-lab/lib.sh
SEEDS=398:own,1761:grid,1882:grid,1951:own,2629:grid,2679:grid,3446:grid,3552:grid,3748:grid,4540:own,4920:grid,5062:grid,5284:grid,5486:own,6001:grid,6888:own,7940:grid,8538:grid,8779:own,9952:grid
lab_probe zz-lab-rare-trace.test.ts packages/web/src/lib/layout-live/__tests__/zz-lab-rare-trace.test.ts
lab_step twenty-told-reload-again - packages/web env LAB_VARIANT=twenty-told-reload-again LAB_RETRY_FAILED_LOAD=1 LAB_SESSIONS=0 LAB_SEEDS="$SEEDS" timeout 1800 npx vitest run src/lib/layout-live/__tests__/zz-lab-rare-trace.test.ts
