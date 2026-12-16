#!/usr/bin/env bash
# Twenty thousand generated sessions of two people on one layout, on the planner's piece identities alone: the same
# seeds as the run on the planner that never discards work, to tell which odd endings are older than that change.
set -u
. .audit-lab/lib.sh
lab_step two-people-wide-identities-alone - packages/web env LAB_VARIANT=wide-identities-alone LAB_SESSIONS=10000 timeout 2300 npx vitest run src/lib/layout-live/__tests__/piece-identity-sessions.test.ts
