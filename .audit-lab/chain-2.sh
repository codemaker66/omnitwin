#!/usr/bin/env bash
# The whole web suite on the three changes joined, first half. It must exit 0.
set -u
. .audit-lab/lib.sh
lab_step web-suite-first-half - packages/web npx vitest run --shard=1/2
