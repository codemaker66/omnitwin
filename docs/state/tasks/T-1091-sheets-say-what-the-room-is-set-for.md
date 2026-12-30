# T-1091: a setup sheet says how many the room is set for

- Status: In review
- In the pull request that adds this file. Shared types, server and web. No migration, no setting, and nothing that is stored changes.
- Impact: 5. Effort: medium. Dependencies: T-1079 (an event's numbers are given in one write, the number its room is set for among them).
- Notes that describe it: [paper version check](../../engineering/paper-version-check.md#how-many-the-room-is-set-for), [premises
  prompts](../../engineering/martyns-law-readiness.md), [the day on paper](../../superpowers/specs/2026-11-06-hallkeeper-sheet-a-d-f-design.md).

Whoever sets a room works from the setup sheet, and has to read on it how many the room is to be set for.

## What went wrong

- The sheet, its PDF, the day's cover and the handoff pack gave the number that the drawing was made with. When the office gave the event
  another one after the layout was approved, all four went on saying the old one, and nothing told the two apart.
- A drawing without a number said "0 guests", though nobody had said nought.
- The day's cover added those same numbers up for the whole house.
- A sheet, a cover and their footers wrote "Sat 18 Sept" for a day in another year than the one they were printed in.
- The paper's code was offered with "check this copy is current", which reads as an answer about the number too. The check knows the
  layout and its hours only.

## What a sheet says now

- **The event's number, as it stands.** It is read each time a sheet is opened or printed, together with the hours and from the same
  event: that of the booking that gives the sheet its hours; on the day's PDF, each booking's own. A layout that serves two events says the
  number of the one it is read for and never adds them up. An event that is deleted, not going ahead or another venue's gives none.
- **In one set of words**, from one function (`guestsOnSheet` in `packages/types/src/sheet-guests.ts`), on the page, on both kinds of
  printed copy, on the cover and in the pack: "Set for 130", with "126 expected" beside it where the two differ; "126 expected" while
  nobody has said what to set for; "Layout for 120" where the event has no number and the drawing has; "Guests not set", never 0. A sheet
  that is told of no event's number says "No number on this layout" where the drawing has none, and claims no gap in what the venue knows.
- **That the drawing is for another number**, where it is approved and the room is set for another, or more are expected than were drawn
  while nobody has said what to set for: "This layout was approved with 120. Set what is drawn, and ask the duty manager." It stands at the
  head of the setup's own page too. Nothing is worked out anew, and nothing says whether the chairs drawn are enough. The cover says it on
  the event's card, and on a busy day's row as "Approved with 120".
- **The premises prompts** go by the largest number on the sheet, and say which one it is. No line says what the Act asks of the venue.
- **The cover** counts each event once, by the same rule. An event with no number is counted as not set, never as 0.
- **The handoff pack** is a stored document, so it says "Guests when this pack was made". Its digest covers those words: a pack made twice
  without a change is the same pack, a number that changed makes a new one, and a pack already made is not altered.
- **The year**, where a day is in another one than the day the paper is printed, by one helper for page and paper
  (`packages/types/src/paper-day.ts`).
- **The public check** says "This is the current layout.", and that it did not compare the number of guests.

The number that a client guarantees is about the price and is not on the sheet. Somebody from outside the venue who owns the layout is given
none of the event's numbers: their sheet has the layout's own.

The address `GET /events/:id/changes-since-last-handoff` and the function in the web app that would have asked it were used by nothing and
are gone. The same answer is part of the event day's board.

## Held by

- `sheet-guests.test.ts`, `paper-day.test.ts`, `protected-premises.test.ts` and `ops-compiler.test.ts` in the shared types: every
  combination of numbers, the words, the year, and what an older page makes of the new key.
- `sheet-set-for-postgres.test.ts` on a real database: a number given after approval, changed and taken back; two bookings of one event in
  one room; a layout two events share; an event of another venue, one cancelled, one deleted; a sheet approved before this; and the approved
  snapshot's bytes and hash compared before and after.
- `hallkeeper-day-facts.test.ts`, `hallkeeper-day-cover.test.ts` and `hallkeeper-pdf-v2.test.ts`: the cover and the sheet's PDF, with
  "1,250" in the narrow column.
- `HallkeeperPage.test.tsx`, `HallkeeperPage.release.test.tsx`, `SheetCheckPage.test.tsx` and `sheet-facts.test.ts` in the web app: the
  screen and its printed page in each state, beside an older API too.
- The browser case "displays the guest count in the header".

## Left as it is

- An event has one number for all its rooms. A room drawn for a part of it, a ceremony for 80 of 120, therefore says that its layout was
  approved with 80.
- A layout that was saved without a number of guests has nothing to hold the event's number against, so its sheet does not say that it was
  drawn for another.
- A supplier's pass made from an earlier pack says that the plan changed once the pack is made again, also where only these words differ.
- A sheet that is open shows a new number once it is read again.
- Nobody is asked to acknowledge a number that changed, and a line of a sheet cannot be changed from here.
- On a busy day the cover's row has room for one number: those expected stand on the event's own sheet.
