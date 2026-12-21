#!/usr/bin/env bash
# The new and edited cases on the candidate, and on the code before it, the files named taken as they were there.
# Clean: every step named ...-candidate, the two suites beside, and the two-addresses case on the default branch
# exit 0; every other step exits 1, at the case it names.
set -u
. .audit-lab/lib.sh
DEFAULT_BRANCH=a163c0e4604d19058ed5f00b4bc6e8f3f98ee07c
PUSHED=3a2c82d7b32ba999188d4e1d4f3b6f91a4792a2f
S=packages/web/src
PAGE=$S/pages/HallkeeperPage.tsx
QUEUE_SOURCE=$S/lib/progress-sync-queue.ts
MEMORY_SOURCE=$S/lib/sheet-scope-memory.ts
AWAY=src/pages/__tests__/HallkeeperPage.away-tablet.test.tsx
MOVED=src/pages/__tests__/HallkeeperPage.scope-moved.test.tsx
MEMORY=src/lib/__tests__/sheet-scope-memory.test.ts
NEW="$AWAY $MOVED $MEMORY"
TWO_ADDRESSES="never sends a tick waiting at one address over a later untick"

lab_note "the candidate: every step exits 0"
lab_step new-and-edited-cases-candidate - packages/web npx vitest run $NEW
lab_step new-cases-three-times-candidate - packages/web bash -c "for run in 1 2 3; do npx vitest run $NEW || exit 1; done"
lab_step beside-the-sheet - packages/web npx vitest run src/pages/__tests__/HallkeeperPage src/components/hallkeeper/__tests__ src/components/auth/__tests__ src/pages/hallkeeper src/__tests__/EventDayOpsPage.test.tsx
lab_step beside-the-queues - packages/web npx vitest run src/lib/__tests__/progress-sync-queue.test.ts src/lib/__tests__/event-day-offline-queue.test.ts src/lib/__tests__/idb-cache.test.ts

# What must stay: a waiting tick keeps its place at the address it is sent by.
lab_note "one layout open at two of its addresses, three ways: 0 on the candidate, 0 on the default branch's sheet and queue, 1 on the sheet and queue of the pull request's first push"
lab_step two-addresses-candidate - packages/web npx vitest run $MOVED -t "$TWO_ADDRESSES"
lab_old "$DEFAULT_BRANCH" $PAGE $QUEUE_SOURCE
lab_step two-addresses-default-branch - packages/web npx vitest run $MOVED -t "$TWO_ADDRESSES"
lab_old "$PUSHED" $PAGE $QUEUE_SOURCE $MEMORY_SOURCE
lab_step two-addresses-first-push - packages/web npx vitest run $MOVED -t "$TWO_ADDRESSES"

# The sheet and the memory as the pull request's first push had them (and its queue, which that sheet needs).
pushed() {
  lab_old "$PUSHED" $PAGE $QUEUE_SOURCE $MEMORY_SOURCE
  lab_step "$1-first-push" - packages/web npx vitest run "$2" -t "$3"
}
lab_note "the sheet, the memory and the queue of the pull request's first push (${PUSHED:0:9}) under the new cases: every step exits 1"
pushed first-sentence-when-away $AWAY "after one of two events was cancelled, naming where"
pushed first-sentence-of-a-later-move $AWAY "names every earlier place"
pushed first-sentence-on-reload $AWAY "says so once its checks can be read"
pushed still-sending-when-opened $AWAY "and the alert it opens with says so"
pushed still-sending-when-followed $MOVED "says that a tick it had waiting to send counts"
pushed still-sending-tap-that-found-it $MOVED "says so at once when its own tick lands"
pushed full-storage-sheet $AWAY "on a device whose storage is full"
pushed full-storage-memory $MEMORY "remembers nothing once its storage is full"
pushed address-not-an-id-sheet $AWAY "keeps no address that is not an event's id"
pushed address-not-an-id-kept $MEMORY "neither keeps nor recalls an address"
pushed address-not-an-id-read $MEMORY "does not read an entry already kept with an address"
pushed reader-opens $AWAY "is told nothing as it opens"
pushed reader-reloads $AWAY "is told nothing by Reload checks"
pushed reader-follows $AWAY "sees the checks move while it is open"

# The sheet and the queue as the default branch has them: no memory, so a tablet that was away is told nothing.
before() {
  lab_old "$DEFAULT_BRANCH" $PAGE $QUEUE_SOURCE
  lab_step "$1-default-branch" - packages/web npx vitest run $AWAY -t "$2"
}
lab_note "the default branch's sheet and queue (${DEFAULT_BRANCH:0:9}) under the away tablet's cases: every step exits 1"
before away-cancelled "after one of two events was cancelled, naming where"
before away-booked "says so the other way"
before away-opened-event "back on the event it was opened for"
before away-two-moves "changed twice while it was away"
before away-on-reload "says so once its checks can be read"
before away-told-once "says nothing the second time"
before away-second-move "names every earlier place"
before away-deleted-event "was deleted while it was away"
before away-full-storage "on a device whose storage is full"
before away-kept-ids-only "keeps nothing private on the device"
before away-still-sending "and the alert it opens with says so"
before away-another-address "is not said of a tick waiting at another address"
before away-after-a-reader-opened "is told nothing as it opens"
before away-after-a-reader-reloaded "is told nothing by Reload checks"
before away-after-a-reader-followed "sees the checks move while it is open"
