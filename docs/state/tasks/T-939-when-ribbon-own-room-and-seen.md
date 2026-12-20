# T-939 and T-894: the When ribbon changes only its own room's booking, and says what the person saw

- Status: in review.
- Impact: 3 (lost work on the live planner: a booking time written over). Effort: one day.
- Dependencies: the When ribbon pull request #618 (T-798) and the Diary's "what the person saw" rule (#631), both on
  master; the API of #631 is used unchanged.
- Source: a finding of the December 2026 review of the planner, taken by goal 22. T-894 as widened on 19 December
  2026: the ribbon sends what the person saw with a move, an Undo and a confirmation, and handles
  BOOKING_CHANGED_SINCE_SEEN as the Diary does.

## What has changed

- T-939. The planner's When ribbon shows the event's booking in the open plan's own room and no other. It used to
  take the event's first live booking in any room, so on the Grand Hall's plan of an event that also books the Saloon,
  a move could change the Saloon's booking. A plan whose event is booked only in other rooms now says "This event is
  booked in the Diary, but not in this room — times live in the Diary." and offers no bar to move. A booking that
  leaves the plan's room and comes back has its phases read again.
- T-894. A move, an Undo and a confirmation from the ribbon each say what the person saw: where the bar showed the
  booking (its hours and room), the event, and its standing. The Diary judges the write against that under the
  booking's lock and refuses it, changing nothing, when someone has changed one of those since. The ribbon then says
  what changed and what the person can do, sends nothing more, holds the bar and reads the Diary again, so the bar
  shows the booking as it now stands. Undo says it saw the booking where the move put it, so a colleague's later move
  is never put back over.
- An Enter in the time field that the ribbon keeps while another write is out (from #618) is sent only if the bar still
  stands where it stood at the press. It used to go from wherever the bar stood by then, saying the person had seen
  that, so it could replace a colleague's move made in between, even straight after the ribbon had said the booking was
  moved. Now the time stays in the field, the ribbon says it was not sent, and Set sends it from where the booking
  stands. The same holds while an Undo or a save of the markers is out. When the booking has left the room there is no
  bar to send it from: the kept Enter is over, and is not sent by itself should the booking return.
- After a refusal, or a confirmation that got no answer, a bar that has gone to another booking of the same event in
  this room says so, with its day and hours. Two options can have the same title and hours, and the same question would
  otherwise be asked of the wrong one, word for word.
- A move or Undo goes through the Diary's own bridge for an API from before that rule (sent once more without the
  word), now with the ribbon's request time bound.
- The refusal's sentence keeps the ribbon's rules for the keyboard and for what is said aloud, as #618 set them. It
  asks nothing, so it takes neither the focus nor Escape; the question it answers is no longer in the spoken line, so
  the same question asked again is said again with its choices.
- When the booking has gone to another room, confirmed there or not, the sentence that says so stays beside the note that
  takes the bar's place. A keyboard that was in the ribbon goes to that note, where the arrows do not nudge
  the furniture, and back to the bar when the booking returns.

## Decisions

- The bar's room is the room of the plan open in the planner. The planner shows the ribbon only once that plan has
  loaded, so the room is always the open plan's.
- The ribbon judges nothing itself: the Diary's API refuses a write over a change made since, as it does for the
  Diary's own writes.
- The standing is left out of a move made while this planner's own confirmation is still untold, since it may or may
  not have landed; the hours, room and event are still said.
- A refusal says what changed (moved, moved to another room, confirmed, moved and confirmed, or changed), then what the
  person can do. A confirmation refused because a colleague confirmed the booking first is said as a note, not an error.
- The refusal never says that the ribbon shows where the booking stands: the bar is still at the refused place until the
  calendar has been read, which may take a while.
- A kept Enter waits while the bar's own move has had no answer: the read that tells that move also tells whether the
  booking stands where the person saw it.
- With no bar left, the keyboard goes to the note and not to its link "Open the Diary": an Enter meant for the bar
  would otherwise leave the planner.

## Open

- Bookings that run past midnight (T-945) and clock-change days (T-946) are separate tasks at the same ribbon.
- Found here and not changed, from #618: Undo pressed from the keyboard on a time confirmed since, and a time typed on a
  confirmed booking, open their question without saying it; after Undo the focus is on the bar, not on "Move it".
- A refusal because the booking was released, with no other booking of the event here, is said only until the calendar is
  read: the bar then goes, and the sentence with it.
- Not seen yet in a real browser: the new sentences, and the focus on the note.
