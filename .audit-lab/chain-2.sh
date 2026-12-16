#!/usr/bin/env bash
# Six thousand generated sessions of one person's two and three tabs on this head, the same seeds as the run that
# found five odd ones: how many are odd now, told by seed.
set -u
. .audit-lab/lib.sh
lab_step tabs-wide - packages/web env LAB_VARIANT=tabs-wide LAB_SESSIONS=3000 timeout 2300 npx vitest run src/lib/layout-live/__tests__/kept-copies-sessions.test.ts
