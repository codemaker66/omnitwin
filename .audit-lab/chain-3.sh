#!/usr/bin/env bash
# The whole web suite on the three changes joined, second half. It must exit 0.
set -u
. .audit-lab/lib.sh
lab_step web-suite-second-half - packages/web npx vitest run --shard=2/2
