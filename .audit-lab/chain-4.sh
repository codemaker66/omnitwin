#!/usr/bin/env bash
# One fault planted for each rule of the change: every step exits 1, at the case named.
set -u
. .audit-lab/lib.sh
AWAY=src/pages/__tests__/HallkeeperPage.away-tablet.test.tsx
MOVED=src/pages/__tests__/HallkeeperPage.scope-moved.test.tsx
MEMORY=src/lib/__tests__/sheet-scope-memory.test.ts
fault() { lab_step "$1-fault" "$2" packages/web npx vitest run "$3" -t "$4"; }

lab_note "one fault planted for each rule: every step exits 1"
lab_note "the away tablet is told, and only of a move"
fault away-alert away-alert-never-shown $AWAY "after one of two events was cancelled, naming where"
fault told-of-no-move told-whenever-the-device-remembers $AWAY "changed twice and its checks are where it showed them"
fault told-on-reload reload-checks-tells-nothing $AWAY "says so once its checks can be read"
fault followed-move-remembered followed-move-not-remembered $AWAY "remembers where a sheet that was open followed"
fault earlier-places earlier-places-not-seeded-when-told $AWAY "names every earlier place"
fault no-link-when-opened link-offered-from-the-devices-memory $AWAY "says so the other way"

lab_note "the words are true"
fault first-sentence-when-away opening-sheet-says-after-it-was-opened $AWAY "after one of two events was cancelled, naming where"
fault first-sentence-when-open followed-move-said-as-seen-while-away $AWAY "names every earlier place"
fault still-sending-when-opened opening-alert-silent-on-what-is-still-sent $AWAY "and the alert it opens with says so"
fault still-sending-when-followed following-alert-silent-on-what-is-still-sent $MOVED "says that a tick it had waiting to send counts"
fault still-sending-tap tap-that-found-the-move-not-counted $MOVED "says so at once when its own tick lands"
fault still-sending-queue waiting-ticks-not-counted $AWAY "and the alert it opens with says so"
fault still-sending-another-address tick-of-another-address-said-as-this-sheets $AWAY "is not said of a tick waiting at another address"
fault still-sending-reader reader-told-of-the-venue-teams-ticks $AWAY "is not told of changes still being sent"
fault still-sending-none still-sending-said-when-nothing-was $AWAY "after one of two events was cancelled, naming where"

lab_note "the memory"
fault one-memory-sheet one-memory-for-every-address-of-a-layout $AWAY "an address the device never showed"
fault one-memory one-memory-for-every-address-of-a-layout $MEMORY "keeps the layout's own address apart"
fault expires memory-never-expires $MEMORY "forgets an address sixty days after"
fault forty memory-keeps-every-address $MEMORY "keeps the most recently shown forty addresses"
fault shown-again address-shown-again-keeps-its-old-place $MEMORY "counts an address shown again as the newest"
fault ids-only memory-holds-more-than-ids $MEMORY "holds nothing but ids and the time"
fault address-not-an-id-kept any-text-kept-as-an-address $MEMORY "neither keeps nor recalls an address"
fault address-not-an-id-read any-text-kept-as-an-address $MEMORY "does not read an entry already kept with an address"
fault address-not-an-id-sheet any-text-kept-as-an-address $AWAY "keeps no address that is not an event's id"
fault scope-not-an-id any-text-read-as-a-scope $MEMORY "does not read an entry whose remembered scope"
fault full-storage full-storage-leaves-the-old-entry $MEMORY "remembers nothing once its storage is full"
fault full-storage-sheet full-storage-leaves-the-old-entry $AWAY "on a device whose storage is full"
fault failed-removal failed-removal-stops-the-sheet $MEMORY "what it holds cannot be removed either"
fault blocked-storage-sheet blocked-storage-stops-the-sheet $AWAY "storage is blocked"
fault blocked-storage blocked-storage-stops-the-sheet $MEMORY "when the device's storage is blocked"
fault gone-layout gone-layout-not-forgotten $AWAY "a layout that is gone"
fault gone-layout-reader gone-layout-not-forgotten-for-a-reader $AWAY "has the address forgotten all the same"

lab_note "a reader who may not tick"
fault reader-told reader-told-as-the-sheet-opens $AWAY "is told nothing as it opens"
fault reader-told-on-reload reader-told-as-the-sheet-opens $AWAY "is told nothing by Reload checks"
fault reader-opens reader-uses-up-the-memory $AWAY "is told nothing as it opens"
fault reader-reloads reader-uses-up-the-memory $AWAY "is told nothing by Reload checks"
fault reader-follows reader-following-a-move-uses-up-the-memory $AWAY "sees the checks move while it is open"

lab_note "what stays: a waiting tick takes its turn at the address it is sent by"
fault turn-at-its-own-address waiting-tick-takes-its-turn-at-the-open-sheets-address $MOVED "never sends a tick waiting at one address over a later untick"
