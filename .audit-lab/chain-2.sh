#!/usr/bin/env bash
# A trial rule over the larger run: the recorder sends steps in timeline order and stops at the first step the
# planner can still fold into, the steps beneath the open one included.
set -u
. .audit-lab/lib.sh
lab_step larger-run-with-the-trial-rule try-steps-sent-in-order-once-closed packages/web npx vitest run src/stores/__tests__/editor-store-history-replay.test.ts
