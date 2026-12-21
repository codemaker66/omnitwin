# T-974: a tablet that was away is told where its room's checks went when it next opens the sheet

- Status: in review, in the pull request that adds this file. Its figures (the hosted run's steps and counts) are in that pull request's description.
- Impact: 1. Effort: one day. Dependencies: T-916 (merged). No migration, no API change.
- Source: the release lead's verdicts on T-916's pull request: item 4 (a tablet with no sheet open learns nothing of a move) and follow-up 2 (the upgrade's edge: ticks queued offline before that change are keyed by the scope their sheet had learned).

## What a person gets

- **A tablet that was away is told.** When a layout's events change while no sheet is open on a tablet, the next sheet it opens at that address shows the new place's checks, and now says so, in the alert a sheet that is open already uses when it sees the move: "The events on this layout changed after this sheet was opened." then where its checks now count, then where the earlier ones are (the sentences are the same as for a move seen live, listed under T-916's Words on screen, each exactly). Where the earlier checks are is where this device last showed them at that address: with no event, or with an event, never a guess about moves in between. A sheet that is then open when the events change again names every earlier place, those the device remembered included.
- **Nothing is said when nothing moved.** A tablet that last showed the address in the scope the server answers with now says nothing, even if the layout's events changed twice and came back. A device that never showed that address says nothing: it has nothing to compare with, and the first sheet it shows at an address is only remembered. Another address of the same layout is another address (the layout's own, and each event its link names).
- **A tick queued before the upgrade is the sheet's own.** A tick queued offline by a sheet from before T-916, which queued it under the scope that sheet had learned from the server, is taken as the open sheet's own when the server answers for the sheet's address with that very scope. It shows as ticked, counts on the "edits pending sync" badge, is replaced by a newer tap on its row, and a tap on its row waits behind it while it is sent: an untick made while it is on its way stands.

## What the device remembers

- **What it holds.** One entry for each address the device has shown a sheet at: the layout's id, the event named in the sheet's link (or none), the scope shown (an event's id, or none), and the time it was shown. Ids and a time. No name, no row, no tick, no count, and nothing about who was signed in. A case reads everything the device stored after a sheet with a tick on it and finds the layout's id and none of the room's or the venue's words or rows.
- **Where.** This browser's local storage, under one key, on this device only. Nothing is sent to the server. (The offline queue is in IndexedDB, in a database that is opened at version 1 with one store for each handle, so a second store in it would never be created: a store of its own would need a second database, for a few hundred bytes.)
- **For how long.** Each time a sheet shows an address its entry is replaced, so there is one for each. An entry is forgotten 60 days after it was last shown, the moment the layout is found to be gone (the server says not found), and, past 40 addresses, the one shown longest ago goes first. A device whose storage is blocked, full or damaged remembers nothing and the sheet works as it did.
- **When the remembered place is gone.** The layout deleted: the sheet cannot open ("Configuration not found."), nothing is said, and the address is forgotten at that moment. The event deleted: the server answers with another scope, so the tablet is told as for a cancelled event, with the same words. The sheet cannot tell a deleted event from a cancelled one or one that left the layout, and the server removes an event's checks when it deletes the event: for a deleted event the words say where the checks were kept, which is all they claim (see Open).

## Decisions and why

- **The device's memory, not the server's.** The sheet's page holds no history, and the server is asked by address on every request. What a device last showed at an address is a fact only the device has, so it is kept there, in the one place the app already keeps small things about a device (local storage: arrival rooms, tracked layouts), bounded in time and number.
- **Remember what was shown, and compare when the sheet opens.** The memory is written when a sheet shows its checks at an address (its first read, a read the person asks for, a move it follows), and read once, when the sheet opens, before it is written. So the words come from what this device showed, not from a guess at who changed what, which is why they can be sure where the earlier checks are. A move the device saw (a sheet that was open followed it) is already in the memory, so the next sheet says nothing.
- **The same alert, one more way into it.** The alert, its words and its structure are T-916's; the only addition is that a sheet can open with it set, and that the places the device remembered are among those it names when the checks move again.
- **An earlier tick is recognised by where it was queued.** Ticks carry no version, and ticks queued after T-916 and before this change carry none either, so an earlier tick is one queued under an event that is not the sheet's address and is the very scope the server answers with for that address now. For such a tick asking by the address and asking by that scope land in the same place, so taking it as the sheet's own changes where nothing goes, only how the sheet counts it and orders it. A tick queued under another scope is another sheet's and is left alone.
- **Moved, not copied.** The tick is written under the sheet's address, keeping its wish and its time, before its old key is cleared, and only while it is still the tick queued under the old key: a drain that sent or cleared it meanwhile is not undone, and a stop between the two steps leaves it queued twice (a second send is harmless), never lost. Where the row also holds a tick of the sheet's own, the newer stands.
- **The turn.** A queued tick of the open sheet's layout takes its row's turn at the open sheet's address whatever it is sent by, so a tap on that row waits behind it even when the sheet takes it as its own while it is already on its way.
- **Taking it before the sheet is shown.** The sheet takes earlier ticks as its own when it reads the shared checks (on opening, and on Reload checks), before a tap is possible, so no turn is needed and a slow send cannot hold the sheet up.

## Words on screen

None are new. The alert is T-916's, in its three sentences, each exactly as listed there: the first always "The events on this layout changed after this sheet was opened."; the second one of "Its checks now count on the only event going ahead, and show what has been checked for it.", "Its checks now count on the event this sheet was opened for, and show what has been checked for it." and "Its checks now count on no event."; the third one of "Checks made here while it counted on no event stay with no event, and aren't shown here.", "Checks made here while it counted on an event stay with that event, and aren't shown here." and, after two moves or more, "Checks made here while it counted on no event stay with no event, and those made while it counted on an event stay with that event; none are shown here."

## What has changed

- `packages/web/src/lib/sheet-scope-memory.ts` (new): the memory: recall, remember, forget, and the bounds above.
- `packages/web/src/lib/progress-sync-queue.ts`: `isEarlierScopeTick` and `adoptEarlierTicks`.
- `packages/web/src/pages/HallkeeperPage.tsx`: the sheet recalls and remembers the scope when it learns it, remembers where it follows, forgets the address when the layout is not found, takes earlier ticks as its own when it reads the shared checks, and the open layout's queued ticks take their row's turn at the sheet's address.
- Cases: `HallkeeperPage.away-tablet.test.tsx` (the away tablet each way, two moves while away, nothing said, remembered once, the deleted event and layout, blocked storage, what is kept; the earlier tick shown, moved, replaced, left alone, never sent over an untick), `sheet-scope-memory.test.ts`, four cases in `progress-sync-queue.test.ts`. Three existing page test files clear the device's storage between cases.

## Checked

By reading, on a machine that ran nothing of the repository: the cases fail on T-916's merged sources for the reasons the pull request's description names. The run's figures are in that description, not here.

## Open

- A device's first sheet at an address is only remembered: a move that happened before the device showed it for the first time (or after 60 days without showing it) is not told.
- The sheet cannot tell a deleted event from a cancelled one. When the remembered event was deleted its checks went with it, and the words ("stay with that event") then say where they were kept, not that they remain.
- The memory is written when the sheet shows the checks, not when the alert is read: a sheet left before the alert was read does not say it again the next time.
- The memory is the device's, not the tab's: a second sheet opened on the same device at an address whose events changed since a first sheet there last read says the same alert as the first will when it reads again.
- An earlier tick whose recorded scope is not the one the server answers with for the sheet's address now (the layout's events changed between queueing it and opening the sheet) is not taken as the sheet's own. It is still sent, by its recorded scope and in the open sheet's row order, but it does not show as ticked on this sheet.
- A tick taken as the sheet's own is sent at the next try (every 30 seconds while anything waits, and when the device comes back online) when the send the sheet began on opening had already passed it by.
- The dates the memory keeps use the device's own clock. A device whose clock is far wrong keeps or drops entries accordingly.
