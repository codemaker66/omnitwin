#!/usr/bin/env bash
# The repository's own browser cases on this candidate, as its CI shards run them. Clean: every step exits 0.
set -u
. .audit-lab/lib.sh
export PWTEST_SHARD_WEIGHTS="117:20:37:67:31:49:97:27"
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
told() { while IFS= read -r line; do lab_note "$line"; done < <(head -n 14 "$LAB_OUT/browser/$1/outcomes.txt" | cut -c1-330); }
lab_step browser-shard-3 - . bash .audit-lab/browser-run.sh shard-3 --shard=3/8
told shard-3
lab_step browser-shard-4 - . bash .audit-lab/browser-run.sh shard-4 --shard=4/8
told shard-4
