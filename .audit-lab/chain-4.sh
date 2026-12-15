#!/usr/bin/env bash
# Peak memory of the piece-note pass over one large layout: the code before this change against the
# batched code, on the same data, each pass in its own fresh process. Alone in its job, so no other
# step's rows share its database. Must exit 0; its numbers are under $LAB_OUT/memory/.
set -u
. .audit-lab/lib.sh
lab_step memory-before-and-after - packages/api bash ../../.audit-lab/memory/run.sh
