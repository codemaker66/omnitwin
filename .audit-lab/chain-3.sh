#!/usr/bin/env bash
# The public tour answers the keyboard and keeps what a guest typed: chain 3, the first half of the web suite.
# The Tab loop every dialog shares changed too, so the whole web suite runs, in two halves.
set -u
. .audit-lab/lib.sh
lab_step web-suite-first-half - packages/web npx vitest run --shard=1/2
