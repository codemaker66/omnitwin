#!/usr/bin/env bash
# What a planner does beside a colleague, as the page is left, with a slow save, with the clock changed and with
# another layout opened: is each in the change history, on the change as it now stands?
set -u
. .audit-lab/lib.sh
CASES=src/stores/__tests__/zz-lab-history-with-a-colleague.test.ts
lab_probe history-with-a-colleague.test.ts "packages/web/$CASES"
lab_step named-cases - packages/web npx vitest run "$CASES"
