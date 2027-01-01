# T-1081: the guest numbers are changed where they are read

- Status: In review, in the pull request that adds this file. The web app only: no database change, no setting.
- Impact: 4. Effort: one day. Dependencies: T-1079, which gives an event's numbers in one write.
- Source: the venue office's job "update final numbers everywhere", taken by goal 23
  ([T-924](T-924-the-house-behind-the-room.md)).

## What was wrong

- A client rings with final numbers. The person who answers has the deal, the enquiry, the booking or the event's own day open,
  sees the guests on it and could change them on none of the four.
- Nothing said which other records held a copy, which of them would go on saying the old number, or who had to hear of it.

## What changed

- One form, opened under the guests on each of the four, asks for three numbers: expected, guaranteed, and what the room is set for.
- Before a Save it names every record that will take the new number, each with what it says now, and what keeps its own: a part of
  the day with its own number, a proposal already sent, a layout already approved. It says when fewer places are laid than guests
  are expected, and that the floor will be asked to acknowledge it.
- A deal or an enquiry that says another number than its event, as those from before T-1079 can, is named with both numbers, and Save
  brings it along. The floor is not asked to acknowledge a number that stands.
- After a Save the page shows the new number at once, in the deal's row, the enquiry's row, the rows of the event's other open enquiries
  and the enquiry that the desk's overview offers next too, and reads its record again. A reading that fails does not bring the old number back, nor, on the event's own day,
  does one that set out before the number was given and lands after it, nor, in a booking's drawer, does the board that has gone on
  to other dates. The Diary's board says the new number once it has been read again.
- A number that a colleague saved meanwhile is shown beside the one typed, and the person says which it is to be. Nothing is written
  until they have.
- When no answer comes, the form reads the numbers and says what it found: saved, not saved, or that nobody can say. While nobody
  can say, it goes on saying so, also when it is put away, when what was typed is let go, and when a second press is refused, until
  the numbers have been read or a second press has been saved. An old number put back over such a Save is asked about.
- A Save that has had no answer for 35 seconds is called off before the numbers are read. A browser asks a change again when it finds
  the line dead, and it would then be written behind the words that say the numbers stand as they were.
- Escape puts the form away and not the panel it stands in. What was typed is kept for that person while the page is open, wherever
  they go, and Sign Out names it.
- When the form folds away, the button that opened it has the keyboard and stands on the screen, also when the page was still gliding
  as the Save was answered. `lib/stay-in-sight.ts` holds it there until the page has come to rest or the person moves it themselves.
- It is offered to the venue's administrators, managers and staff, and to a Venviewer administrator: the people the API lets change
  an event. A hallkeeper reads the number as before. It is not offered on a lost deal or a declined enquiry, which keep the number
  they ended with, nor on an ended booking, which goes on showing its event's number and is no place to change it, nor on the page of
  an event that is closed, cancelled or lost, whose number the floor has nothing to do with any more.

Described in [the bind](../../engineering/the-bind.md#the-events-numbers).

## Held by

- `guest-number-words.test.ts`, `use-guests-shown.test.ts` and `GuestNumbers.test.tsx`, over a stand-in for the API that refuses,
  writes and answers by the shared rules the real one uses.
- One group of cases on each page: `PipelineDesk`, `EnquiriesView`, `BookingDrawer` and `EventDayOpsPage`.
- In the browser, `guest-numbers.spec.ts`: changed once on the deal with the keyboard, read the same on all four pages, and never
  over a colleague's number unasked; and what the page says when a Save is lost on its way there and on its way back.
- `stay-in-sight.test.ts`: brought back while the page moves by itself, left alone once a person scrolls, points or types, once the
  page has stood still for a few drawings (a screen reader or a voice may move it then), and after a second at the latest.

## Good to know

- Another desk that is already open shows the new number when it next reads its record, as it does for any change.
- The words are kept while the page is open. A reload would take them, so the browser asks first.

## Going back

A revert of this change alone, at any time. It stores nothing of its own.

## Open

- No price, sheet or handoff pack reads the guaranteed or the set-for number yet; each reads its own of the three next. A
  quote is worked from the enquiry's number and a proposal from the deal's, so both follow the expected number when they are next
  worked or saved: a quote or a draft that is already there keeps the number it was made with. The event
  sheet and the handoff pack print the layout's own count, which a new number does not change.
- Each department's own acknowledgement, and a day by which the client has to say.
