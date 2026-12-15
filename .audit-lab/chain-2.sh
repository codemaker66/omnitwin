#!/usr/bin/env bash
# Each new or changed case on the code before this change: the piece-note pass, the allergy-note pass, the
# people pass, the scheduled clean-up script and the admin routes taken as master has them, the tests as
# committed. Every step here must FAIL, each on its own case's assertion (see the hand-back for the line).
set -u
. .audit-lab/lib.sh
BEFORE=27c17a0b291e02cb71f9b199e312bbb680500f93
CODE=(packages/api/src/services/piece-note-retention.ts packages/api/src/services/dietary-retention.ts packages/api/src/services/people-retention.ts packages/api/src/scripts/run-cleanup.ts packages/api/src/routes/admin.ts)
SUITE=src/__tests__/dietary-retention-postgres.test.ts
before_change() {
  local label="$1"; shift
  lab_old "$BEFORE" "${CODE[@]}"
  lab_step "before-change-$label" - packages/api npx vitest run "$@"
}
before_change one-layout-fails-alone "$SUITE" -t "fail alone"
before_change scheduled-cleanup-fails-after-every-pass "$SUITE" -t "scheduled clean-up as a failure"
before_change reads-a-batch-at-a-time "$SUITE" -t "a batch at a time"
before_change heavy-rows-written-in-groups "$SUITE" -t "heavy rows back"
before_change two-batched-passes-at-once "$SUITE" -t "two batched passes"
before_change allergy-note-first "$SUITE" -t "before the piece notes"
before_change lock-timeout "$SUITE" -t "past the lock timeout"
before_change dry-run-with-a-failing-layout "$SUITE" -t "fails on a dry run"
before_change failure-row-not-written "$SUITE" -t "failure row cannot be written"
before_change one-allergy-statement-fails "$SUITE" -t "one allergy statement fails"
before_change passes-meet-at-the-write "$SUITE" -t "first meet at their grouped write"
before_change clean-up-message-says-what-failed src/__tests__/admin-dietary-retention.test.ts -t "own sentences"
