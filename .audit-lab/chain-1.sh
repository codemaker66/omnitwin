#!/usr/bin/env bash
# The twenty sessions that ended otherwise than their people left them, replayed one after another with everything
# said that happens inside them: every act, every request, every copy taken in, every change a page made by itself,
# each reload and what it opened, and at the end every stored revision and every table the verdict was made from.
set -u
. .audit-lab/lib.sh
SEEDS=398:own,1761:grid,1882:grid,1951:own,2629:grid,2679:grid,3446:grid,3552:grid,3748:grid,4540:own,4920:grid,5062:grid,5284:grid,5486:own,6001:grid,6888:own,7940:grid,8538:grid,8779:own,9952:grid
lab_probe zz-lab-rare-trace.test.ts packages/web/src/lib/layout-live/__tests__/zz-lab-rare-trace.test.ts
lab_step twenty-told - packages/web env LAB_VARIANT=twenty-told LAB_SESSIONS=0 LAB_SEEDS="$SEEDS" timeout 1800 npx vitest run src/lib/layout-live/__tests__/zz-lab-rare-trace.test.ts
