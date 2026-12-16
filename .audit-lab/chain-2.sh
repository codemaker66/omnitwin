#!/usr/bin/env bash
# The board's and the queue's new and changed cases on the pushed head's page and queue, then each planted fault
# against the case named for it.
set -u
. .audit-lab/lib.sh
BOARD=src/__tests__/EventDayOpsPage.test.tsx
QUEUE=src/lib/__tests__/event-day-offline-queue.test.ts
HELD=src/__tests__/event-day-staff-words.test.ts
PUSHED=784e0b37abb59f5e29198027b277938c3da85bba
DEFAULT=b198ebd2aaa4b6c03fe1ff326f7f20ed4a1d5eff
PAGE=packages/web/src/pages/EventDayOpsPage.tsx
STORE=packages/web/src/lib/event-day-offline-queue.ts

default_branch_schema() {
  if git fetch --quiet --depth=1 origin "$DEFAULT" \
    && git show FETCH_HEAD:packages/types/src/event-day-ops.ts > packages/types/src/zz-lab-default-branch-event-day-ops.ts \
    && node .audit-lab/default-branch-parser.mjs; then
    return 0
  fi
  LAB_NOT_TAKEN="the default branch's issue schema could not be put in the board's test"
  return 1
}

lab_note "on the pushed head's page and queue (${PUSHED:0:9}): both cases fail, the queued input holding the id"
lab_old "$PUSHED" "$PAGE" "$STORE"
lab_step board-cases-on-the-pushed-head - packages/web npx vitest run --reporter=verbose "$BOARD" -t "in the shape a page from before an issue's own id sends|sends a kept change under whoever signs in next"
lab_note "on the pushed head's queue: the queue's case fails, the id inside the input and none beside it"
lab_old "$PUSHED" "$STORE"
lab_step queue-case-on-the-pushed-head - packages/web npx vitest run --reporter=verbose "$QUEUE" -t "keeps an issue's own id beside what is sent"
lab_note "the default branch's own issue schema reading a report the pushed head queued: fails, the schema refusing the key id"
default_branch_schema
lab_old "$PUSHED" "$PAGE" "$STORE"
lab_step older-board-reads-the-pushed-heads-report - packages/web npx vitest run --reporter=verbose "$BOARD" -t "in the shape a page from before an issue's own id sends"
lab_note "the author signing in while their row goes under someone else, on the pushed head's page: both pass there (the check was in, with no case); the two faults below fail them"
lab_old "$PUSHED" "$PAGE"
lab_step author-signs-in-on-the-way-on-the-pushed-head - packages/web npx vitest run --reporter=verbose "$BOARD" -t "the server refuses for the person it went under when the one who made it signs in on its way"

lab_note "each fault must fail the case named for it"
caught() { lab_step "fault-$1" "$1" packages/web npx vitest run --reporter=verbose "$BOARD" -t "$2"; }
caught queued-report-keeps-its-id-inside "in the shape a page from before an issue's own id sends"
lab_step fault-queued-report-keeps-its-id-inside-in-the-queue queued-report-keeps-its-id-inside packages/web npx vitest run --reporter=verbose "$QUEUE" -t "keeps an issue's own id beside what is sent"
caught queued-report-sent-without-its-id "answer never came again under the id it was logged with"
caught issue-sender-read-only-when-its-answer-is-in "keeps a queued issue the server refuses for the person it went under"
caught task-sender-read-only-when-its-answer-is-in "keeps a queued task status the server refuses for the person it went under"
caught issue-not-resent-without-its-id "logs an issue pressed live without its id"
caught queued-report-takes-a-new-id "answer never came again under the id it was logged with"
caught forbidden-drops-a-queued-row "refuses for the next person signed in"
caught own-refusal-keeps-the-row "refuses for the very person who made them"
caught a-row-of-nobodys-taken-for-ones-own "with no author that the server refuses"
caught any-403-taken-for-the-servers-answer "keeps the rows of the very person who made them"
caught the-sender-read-only-as-the-row-goes "keeps the rows of the very person who made them"
lab_step fault-held-hyphen-not-the-no-break-one held-hyphen-not-the-no-break-one packages/api npx vitest run --reporter=verbose "$HELD" -t "holds only the phrases"
