#!/usr/bin/env bash
# One session of the larger generated run that parts on the change: how, and the smallest session that parts the
# same way, step by step. Written under LAB_OUT/notes.
set -u
. .audit-lab/lib.sh
lab_step hunt-on-the-change expose-the-recorders-cursor-to-a-probe packages/web bash -c 'node ../../.audit-lab/make-hunt-probe.mjs shrink && npx vitest run src/stores/__tests__/zz-lab-hunt-history.test.ts'
