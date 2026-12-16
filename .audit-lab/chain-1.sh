#!/usr/bin/env bash
# Eighteen hundred generated sessions of two people on the planner's piece identities alone: how often a session still
# ends otherwise than its people left it, where six hundred showed none.
set -u
. .audit-lab/lib.sh
lab_step sessions-on-this-head-long - packages/web env LAB_VARIANT=identities-alone LAB_SESSIONS=900 timeout 2000 npx vitest run src/lib/layout-live/__tests__/piece-identity-sessions.test.ts
