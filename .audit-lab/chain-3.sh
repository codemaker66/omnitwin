#!/usr/bin/env bash
# The new cases, two ways: on the candidate (every step exits 0), and on the default branch's sources, the files
# named taken as they were there (every step in the second part must fail, at the case named).
set -u
. .audit-lab/lib.sh
BEFORE=a163c0e4604d19058ed5f00b4bc6e8f3f98ee07c
S=packages/web/src
AWAY=src/pages/__tests__/HallkeeperPage.away-tablet.test.tsx
MEMORY=src/lib/__tests__/sheet-scope-memory.test.ts
QUEUE=src/lib/__tests__/progress-sync-queue.test.ts
NEW="$AWAY $MEMORY $QUEUE"

lab_note "the candidate: every step exits 0"
lab_step new-and-edited-cases - packages/web npx vitest run $NEW
lab_step new-cases-three-times - packages/web bash -c "for run in 1 2 3; do npx vitest run $NEW || exit 1; done"
lab_step beside-the-sheet - packages/web npx vitest run src/pages/__tests__/HallkeeperPage src/components/hallkeeper/__tests__ src/pages/hallkeeper src/__tests__/EventDayOpsPage.test.tsx
lab_step beside-the-queues - packages/web npx vitest run src/lib/__tests__/progress-sync-queue.test.ts src/lib/__tests__/event-day-offline-queue.test.ts src/lib/__tests__/idb-cache.test.ts

# The sheet and its queue as the default branch has them: the new cases fail, each for its own reason.
before() {
  lab_old "$BEFORE" $S/pages/HallkeeperPage.tsx $S/lib/progress-sync-queue.ts
  lab_step "$1" - packages/web npx vitest run "$2" -t "$3"
}
lab_note "the default branch's sheet and queue (${BEFORE:0:9}) under the new cases: every step must fail"
before away-tablet-cancelled-before $AWAY "after one of two events was cancelled, naming where"
before away-tablet-booked-before $AWAY "says so the other way"
before away-tablet-opened-event-before $AWAY "back on the event it was opened for"
before away-tablet-two-moves-before $AWAY "changed twice while it was away"
before away-tablet-told-once-before $AWAY "says nothing the second time"
before away-tablet-named-after-a-second-move-before $AWAY "names every earlier place"
before away-tablet-deleted-event-before $AWAY "was deleted while it was away"
before away-tablet-kept-ids-only-before $AWAY "keeps nothing private on the device"
before earlier-tick-shown-before $AWAY "is kept under the sheet's address with its wish and its time"
before earlier-tick-on-reload-before $AWAY "read again with Reload checks"
before earlier-tick-replaced-by-a-tap-before $AWAY "is replaced by a tap made on its row"
before earlier-tick-then-untick-before $AWAY "is never sent over an untick made on its row"
before earlier-tick-newer-own-before $AWAY "gives way to a newer tick of the sheet's own"
before earlier-tick-older-own-before $AWAY "stands over an older tick of the sheet's own"
before queue-knows-an-earlier-tick-before $QUEUE "is a tick of the layout recorded under the scope"
before queue-moves-an-earlier-tick-before $QUEUE "moves such a tick to the sheet's address"
before queue-answers-the-same-queue-before $QUEUE "answers with the queue it was given"
before queue-tells-earlier-from-later-before $QUEUE "is only a tick queued before sheets asked by their own address"
before queue-keeps-the-newer-before $QUEUE "keeps the newer of an earlier tick and the sheet's own tick"
lab_note "the memory's own cases with no memory module: the suite fails to load"
lab_step memory-module-missing-before - . bash -c "rm packages/web/src/lib/sheet-scope-memory.ts && cd packages/web && npx vitest run $MEMORY"
