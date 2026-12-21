#!/usr/bin/env bash
# One fault planted for each rule of the change: every step must fail, at the case named.
set -u
. .audit-lab/lib.sh
AWAY=src/pages/__tests__/HallkeeperPage.away-tablet.test.tsx
MEMORY=src/lib/__tests__/sheet-scope-memory.test.ts
QUEUE=src/lib/__tests__/progress-sync-queue.test.ts

lab_note "one fault planted for each rule: every step must fail"
lab_step away-alert-never-shown-fault away-alert-never-shown packages/web npx vitest run $AWAY -t "after one of two events was cancelled, naming where"
lab_step told-when-nothing-moved-fault told-whenever-the-device-remembers packages/web npx vitest run $AWAY -t "changed twice and its checks are where it showed them"
lab_step followed-move-not-remembered-fault followed-move-not-remembered packages/web npx vitest run $AWAY -t "remembers where a sheet that was open followed"
lab_step one-memory-for-a-layout-fault one-memory-for-every-address-of-a-layout packages/web npx vitest run $AWAY -t "an address the device never showed"
lab_step one-memory-for-a-layout-memory-fault one-memory-for-every-address-of-a-layout packages/web npx vitest run $MEMORY -t "keeps the layout's own address apart"
lab_step gone-layout-not-forgotten-fault gone-layout-not-forgotten packages/web npx vitest run $AWAY -t "a layout that is gone"
lab_step second-move-not-named-fault earlier-places-not-seeded-when-told packages/web npx vitest run $AWAY -t "names every earlier place"
lab_step memory-never-expires-fault memory-never-expires packages/web npx vitest run $MEMORY -t "forgets an address sixty days after"
lab_step memory-keeps-every-address-fault memory-keeps-every-address packages/web npx vitest run $MEMORY -t "keeps the most recently shown forty addresses"
lab_step blocked-storage-stops-the-sheet-fault blocked-storage-stops-the-sheet packages/web npx vitest run $AWAY -t "storage is blocked"
lab_step blocked-storage-memory-fault blocked-storage-stops-the-sheet packages/web npx vitest run $MEMORY -t "when the device's storage is blocked"
lab_step earlier-ticks-not-taken-fault earlier-ticks-not-taken-as-own packages/web npx vitest run $AWAY -t "is kept under the sheet's address with its wish and its time"
lab_step earlier-ticks-not-taken-on-reload-fault earlier-ticks-not-taken-on-reload packages/web npx vitest run $AWAY -t "read again with Reload checks"
lab_step other-scope-taken-fault tick-of-another-scope-taken-as-own packages/web npx vitest run $AWAY -t "is left alone when it was queued under a scope"
lab_step other-scope-taken-queue-fault tick-of-another-scope-taken-as-own packages/web npx vitest run $QUEUE -t "is a tick of the layout recorded under the scope"
lab_step old-key-kept-fault earlier-tick-left-under-its-old-key packages/web npx vitest run $AWAY -t "is kept under the sheet's address with its wish and its time"
lab_step older-over-newer-fault earlier-tick-over-a-newer-own-tick packages/web npx vitest run $AWAY -t "gives way to a newer tick of the sheet's own"
lab_step newer-under-older-fault earlier-tick-over-a-newer-own-tick packages/web npx vitest run $AWAY -t "stands over an older tick of the sheet's own"
lab_step time-lost-fault earlier-tick-loses-its-time packages/web npx vitest run $AWAY -t "is kept under the sheet's address with its wish and its time"
lab_step turn-by-the-scope-fault drain-turn-by-the-recorded-scope packages/web npx vitest run $AWAY -t "is never sent over an untick made on its row"
lab_step later-tick-taken-fault earlier-ticks-taken-whatever-time-they-were-queued packages/web npx vitest run $AWAY -t "after sheets asked by their own address"
lab_step later-tick-taken-queue-fault earlier-ticks-taken-whatever-time-they-were-queued packages/web npx vitest run $QUEUE -t "is only a tick queued before sheets asked by their own address"
lab_step reader-queue-taken-fault earlier-ticks-taken-for-a-reader-who-may-not-tick packages/web npx vitest run $AWAY -t "for a reader who may not tick"
