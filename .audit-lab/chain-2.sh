#!/usr/bin/env bash
# This round's new cases on the code before the change (master's piece-note pass, allergy-note pass, people pass,
# scheduled clean-up script and admin routes, the tests as committed): each must FAIL on its own case's line.
# Then the reviewer's own probes on the final tree, each must exit 0: the lock order beside the other writers,
# a guests' note put back by a write, and what a write costs as the tables grow (last: it fills the database).
set -u
. .audit-lab/lib.sh
. .audit-lab/before.sh
BEFORE_CHANGE=27c17a0b291e02cb71f9b199e312bbb680500f93
CODE=(packages/api/src/services/piece-note-retention.ts packages/api/src/services/dietary-retention.ts packages/api/src/services/people-retention.ts packages/api/src/scripts/run-cleanup.ts packages/api/src/routes/admin.ts)
SUITE=src/__tests__/dietary-retention-postgres.test.ts
before_change() {
  local label="$1"; shift
  lab_old "$BEFORE_CHANGE" "${CODE[@]}"
  lab_step "before-change-$label" - packages/api npx vitest run "$@"
}
before_change allergy-note-put-back-on-a-sheet "$SUITE" -t "blanks it between"
before_change allergy-statement-lock-timeout "$SUITE" -t "allergy statement that waits past"
before_change passes-meet-at-the-revisions "$SUITE" -t "first meet at its saved revisions"
probe_step lock-order - zz-lab-lock-order.test.ts
probe_step put-back - zz-lab-put-back.test.ts
probe_step write-cost - zz-lab-write-cost.test.ts
