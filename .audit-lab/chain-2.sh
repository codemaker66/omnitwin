#!/usr/bin/env bash
# The whole web suite's second half, then the ribbon's folder five times over: one case could end on an error that no
# test owned, and only now and then. Every step must exit 0.
set -u
. .audit-lab/lib.sh
lab_step web-suite-second-half - packages/web npx vitest run --shard=2/2
for n in one two three four five; do
  lab_step "cockpit-folder-$n" - packages/web timeout -k 15 1500 npx vitest run src/components/editor/cockpit
done
