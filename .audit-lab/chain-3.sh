#!/usr/bin/env bash
# Each of the twenty alone in a fresh run, told the same way: whether a session ends the same with no session before it.
set -u
. .audit-lab/lib.sh
for one in 398:own 1761:grid 1882:grid 1951:own 2629:grid 2679:grid 3446:grid 3552:grid 3748:grid 4540:own 4920:grid 5062:grid 5284:grid 5486:own 6001:grid 6888:own 7940:grid 8538:grid 8779:own 9952:grid; do
  label="alone-${one%%:*}"
  lab_probe zz-lab-rare-trace.test.ts packages/web/src/lib/layout-live/__tests__/zz-lab-rare-trace.test.ts
  lab_step "$label" - packages/web env LAB_VARIANT="$label" LAB_SESSIONS=0 LAB_SEEDS="$one" timeout 600 npx vitest run src/lib/layout-live/__tests__/zz-lab-rare-trace.test.ts
done
