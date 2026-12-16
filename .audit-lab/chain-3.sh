#!/usr/bin/env bash
# The other fifteen sessions odd both here and on the joined head, told the same way, for the causes that may lie in
# this head's own rules.
set -u
. .audit-lab/lib.sh
SEEDS=1761:grid,1951:own,2629:grid,2679:grid,3446:grid,3552:grid,3748:grid,4920:grid,5062:grid,5284:grid,5486:own,6888:own,7940:grid,8779:own,9952:grid
lab_probe zz-lab-rare-trace.test.ts packages/web/src/lib/layout-live/__tests__/zz-lab-rare-trace.test.ts
lab_step fifteen-told - packages/web env LAB_VARIANT=fifteen-told LAB_SESSIONS=0 LAB_SEEDS="$SEEDS" timeout 1800 npx vitest run src/lib/layout-live/__tests__/zz-lab-rare-trace.test.ts
