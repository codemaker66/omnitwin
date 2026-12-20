#!/usr/bin/env bash
# The test that follows every request for pool work after its commit, against a marker move's notices as the default
# branch writes them (inside the request, after the commit). On this head it passes; with the fault put back, and with the
# default branch's own file in place, it must fail and name the marker move.
set -u
. .audit-lab/lib.sh
AFTER_COMMIT=src/__tests__/pool-work-after-a-commit.test.ts
lab_note "this head: exits 0"
lab_step after-commit-reading - packages/api npx vitest run --reporter=verbose "$AFTER_COMMIT"
lab_note "a marker move's notices waiting with the request again: exits 1, and names the marker move"
lab_step after-commit-reading-phase-move-notes phase-move-notes-wait-with-the-request packages/api npx vitest run --reporter=verbose "$AFTER_COMMIT" -t "every place that waits"
lab_note "the default branch's own events file: exits 1, and names the marker move"
lab_old 7ac0b6ef4d99e0b20eb4ca1d0f1e17a701865c5d packages/api/src/routes/events.ts
lab_step after-commit-reading-on-the-default-branch - packages/api npx vitest run --reporter=verbose "$AFTER_COMMIT" -t "every place that waits"
