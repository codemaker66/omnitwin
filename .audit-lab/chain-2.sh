#!/usr/bin/env bash
# The platform database gate, half 2 of 2, as the pull request would run it, and how long each of its files takes.
set -u
. .audit-lab/lib.sh
mkdir -p "$LAB_OUT/notes"
lab_step gate-half-2 - . bash -c 'pnpm --filter @omnitwin/api run test:platform-db --shard 2/2; rc=$?; cp -r packages/api/.test-results/platform-db "$LAB_OUT/notes/receipts"; exit $rc'
