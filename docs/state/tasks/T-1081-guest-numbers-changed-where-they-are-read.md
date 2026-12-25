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
- After a Save the page shows the new number at once, on the deal's list and the enquiry's row too, and reads its record again.
  A reading that fails does not bring the old number back.
- A number that a colleague saved meanwhile is shown beside the one typed, and the person says which it is to be. Nothing is written
  until they have.
- When no answer comes, the form reads the numbers and says what it found: saved, not saved, or that nobody can say.
- Escape puts the form away and not the panel it stands in. What was typed is kept for that person while the page is open, wherever
  they go, and Sign Out names it.
- It is offered to the venue's administrators, managers and staff, and to a Venviewer administrator: the people the API lets change
  an event. A hallkeeper reads the number as before. A lost deal, a declined enquiry and an ended booking keep the number they ended
  with, so it is not offered there.

Described in [the bind](../../engineering/the-bind.md#the-events-numbers).

## Held by

- `guest-number-words.test.ts`, `use-guests-shown.test.ts` and `GuestNumbers.test.tsx`, over a stand-in for the API that refuses,
  writes and answers by the shared rules the real one uses.
- One group of cases on each page: `PipelineDesk`, `EnquiriesView`, `BookingDrawer` and `EventDayOpsPage`.
- In the browser, `guest-numbers.spec.ts`: changed once on the deal with the keyboard, read the same on all four pages, and never
  over a colleague's number unasked.

## Good to know

- Another desk that is already open shows the new number when it next reads its record, as it does for any change.
- The words are kept while the page is open. A reload would take them, so the browser asks first.

## Going back

A revert of this change alone, at any time. It stores nothing of its own.

## Open

- The quote, the event sheet and the handoff pack still read the guest count alone. Each reads its own of the three next.
- Each department's own acknowledgement, and a day by which the client has to say.
