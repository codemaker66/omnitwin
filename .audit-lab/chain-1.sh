#!/usr/bin/env bash
# A layout opened again while its earlier log is still being sent, and what becomes of the layout left behind: new
# cases on the sender as it is; then one rule taken out at a time, against the repository's own suites (does any case
# notice?) and against the new cases (which must).
set -u
. .audit-lab/lib.sh
PROBE=src/stores/__tests__/zz-lab-reopened-layouts.test.ts
OWN="src/stores/__tests__/action-log-sync-sending.test.ts src/stores/__tests__/action-log-sync-server.test.ts src/stores/__tests__/action-log-sync.test.ts src/stores/__tests__/action-log-store.test.ts src/stores/__tests__/editor-store-action-log.test.ts src/stores/__tests__/action-log-sync-reopened.test.ts"
new_cases() { lab_probe reopened-layouts.test.ts "packages/web/$PROBE"; lab_step "$@"; }
new_cases reopened-layouts - packages/web npx vitest run "$PROBE"
lab_step repository-suites - packages/web npx vitest run $OWN

lab_note "one rule taken out at a time, the repository's own suites: a step that passes is a rule no case holds (only the one that sends again what was recorded may: the server keeps each id once)"
for fault in attempt-counts-as-the-newest-logs attempt-waits-for-no-earlier-request any-failure-ends-the-open-layouts-tries any-answer-ends-the-open-layouts-tries attempt-sends-again-what-was-recorded earlier-upload-holds-nothing-back; do
  lab_step "repository-$fault" "$fault" packages/web npx vitest run $OWN
done

lab_note "the same rules taken out, the new named cases: each must fail"
new_cases named-newest-log attempt-counts-as-the-newest-logs packages/web npx vitest run "$PROBE" -t "holds a save back while the attempt"
new_cases named-no-wait attempt-waits-for-no-earlier-request packages/web npx vitest run "$PROBE" -t "holds an absorbed save's attempt back"
new_cases named-upload-holds-nothing earlier-upload-holds-nothing-back packages/web npx vitest run "$PROBE" -t "holds its first small save back"
new_cases named-any-failure any-failure-ends-the-open-layouts-tries packages/web npx vitest run "$PROBE" -t "leaves the open layout's waiting try alone"
new_cases named-any-answer any-answer-ends-the-open-layouts-tries packages/web npx vitest run "$PROBE" -t "leaves the open layout's waiting try alone"

lab_note "and the new generated runs, with changes of layout: each must fail"
for fault in attempt-counts-as-the-newest-logs attempt-waits-for-no-earlier-request earlier-upload-holds-nothing-back; do
  new_cases "generated-$fault" "$fault" packages/web npx vitest run "$PROBE" -t "stores each layout's changes in the order they were made"
done
