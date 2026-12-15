#!/usr/bin/env bash
# The heap a real run needs for a layout's heaviest rows, before the change, after it, and with smaller writes.
# Alone in its job. Exits 1 only if this code needs more than 256 MB, or a run ends in another way than expected.
set -u
. .audit-lab/lib.sh
. .audit-lab/before.sh
beside_it
lab_probe zz-lab-real-run-heap.ts "$SRC/scripts/zz-lab-real-run-heap.ts"
lab_step real-run-heap - packages/api node --max-old-space-size=4096 --import tsx src/scripts/zz-lab-real-run-heap.ts plan
