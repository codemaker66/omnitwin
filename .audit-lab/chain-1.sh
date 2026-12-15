#!/usr/bin/env bash
# The whole allergy-note retention suite on the change as committed. It must exit 0.
set -u
. .audit-lab/lib.sh
lab_step retention-suite - packages/api npx vitest run src/__tests__/dietary-retention-postgres.test.ts
