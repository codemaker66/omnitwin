#!/usr/bin/env bash
# What one batch costs in memory by what its rows weigh, in this code's form and in two others, and what the pass
# holds as a layout grows, before and after the change. Alone in its job: nothing else shares the machine or the
# database. Must exit 0; the numbers are in notes/weights.txt and notes/weights.jsonl.
set -u
. .audit-lab/lib.sh
. .audit-lab/before.sh
beside_it
lab_probe zz-lab-weights.ts "$SRC/scripts/zz-lab-weights.ts"
lab_step what-a-batch-weighs - packages/api node --max-old-space-size=4096 --import tsx src/scripts/zz-lab-weights.ts plan
