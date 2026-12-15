#!/usr/bin/env bash
# The sequences that parted in the larger run, each made as small as it still parts, printed step by step with the
# undo timeline, the recorder's cursor and what was sent. Written under LAB_OUT/notes, one file a sequence.
set -u
. .audit-lab/lib.sh
lab_step shrink-the-partings expose-the-recorders-cursor-to-a-probe packages/web bash -c 'node ../../.audit-lab/make-shrink-probe.mjs && npx vitest run src/stores/__tests__/zz-lab-shrink-history.test.ts'
