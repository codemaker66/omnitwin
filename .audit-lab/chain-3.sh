#!/usr/bin/env bash
# The reviewer's lock-order probe, whole, on the final tree: no deadlock with the code before the change, no
# save kept waiting by the log, and each case watching for the removal where this form waits. It must exit 0.
set -u
. .audit-lab/lib.sh
. .audit-lab/before.sh
probe_step lock-order - zz-lab-lock-order.test.ts
