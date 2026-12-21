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
  a move could change the Saloon's booking. A plan whose event is booked only in other rooms now says where, for
  example "This event is booked in another room: Saloon, Wed 16 Sept — times live in the Diary.", and offers no bar
  to move. A booking that leaves the plan's room and comes back has its phases read again.
- T-894. A move, an Undo and a confirmation from the ribbon each say what the person saw: where the bar showed the
  booking (its hours and room), the event, and its standing. The Diary judges the write against that under the
  booking's lock and refuses it, changing nothing, when someone has changed one of those since. A move or an Undo of
  a booking that has left the Diary since (released or called off) is refused too, before what was seen is judged.
  Either way the ribbon says what became of the booking (moved, moved to another room, confirmed, moved and
  confirmed, left the Diary, moved to another event, or changed) and what the person can do, sends nothing more,
  holds the bar and reads the Diary again until a read lands. Undo says it saw the booking where the move put it, so
  a colleague's later move is never put back over.
- After such a refusal, or a confirmation that got no answer, a bar that has gone to another booking of the same event
  in this room says so, with its day and hours. Two options can have the same title and hours, and the same question
  would otherwise be asked of the wrong one, word for word. With nothing of the event left in this room, the sentence
  stays beside the note that takes the bar's place. That note names the room and day where the calendar read shows the
  event still booked, or, with none of it shown in another room, says "This plan has no booking in the Diary now", not
  that it "isn't in the Diary yet".
- An Enter in the time field that the ribbon keeps while another write is out, the bar is held, or the bar's own move
  has had no answer (from #618) is sent only if the bar still stands where it stood at the press. It used to go from
  wherever the bar stood by then, saying the person had seen that, so it could replace a colleague's move made in
  between, even straight after the ribbon had said the booking was moved. A second Enter waits as the first did.
  While the time waits, the ribbon says "The time you typed is not sent yet: it waits for the Diary to answer." Set
  aside, the time stays in the field and a line of its own says it was not sent, and why where there is a why to tell:
  the booking has since moved (to these hours, with the day when that changed too; Set sends it from there), said only
  when it stands somewhere other than where the person knows it to be; the ribbon now shows another booking of the
  event (its day and hours, to be checked before Set); or there is no bar left. The person knows the booking where the
  bar showed it at the press, and where their own moves of it that were not yet told when Enter was pressed, or that
  they made since, went from or to. Once one of those moves or Undos is told as made (by its answer, or by a read that
  shows the booking where it asked), where it put the booking takes the place of the press and of their moves before
  it. Found at one of those places (where it stood before the bar's own move or Undo that was refused or never landed,
  or where that move, an earlier move of theirs still unanswered, or a later one put it), the line says only "The time
  you typed was not sent. Press Set to send it." So a colleague who puts the booking back after the person's own move
  or Undo was told as made is said to have moved it, unless a move of theirs sent after that one went from or to the
  same place. The line goes once the field no longer holds that time. Beside it, a refusal over a change made since
  gives only its first sentence, so the two lines ask one thing.
- A move or Undo goes through the Diary's own bridge for an API from before that rule (sent once more without the
  word), now with the ribbon's request time bound.
- The refusal's sentence keeps the ribbon's rules for the keyboard and for what is said aloud, as #618 set them. It
  asks nothing, so it takes neither the focus nor Escape; the question it answers is no longer in the spoken line, so
  the same question asked again is said again with its choices.
- When the booking has gone from this room (to another room, confirmed there or not, out of the Diary, or onto another
  event), the sentence that says so stays beside the note that takes the bar's place. A keyboard that was in the
  ribbon goes to that note, where the arrows do not nudge the furniture, and back to the bar when the booking returns.
  No other sentence of the ribbon's is shown while there is no bar (the line about a typed time aside), and when a bar
  returns every sentence not tied to a booking goes, one answered while the bar was away included, so none comes back
  with it. The line about a typed time is said again of the bar as it then stands.
- A ribbon button that cannot be pressed for now ("Confirm this time" while the Diary is read again, Undo while a write
  is out) is drawn faint, so it does not look ready beside a sentence that says it was not confirmed.

## Decisions

- The bar's room is the room of the plan open in the planner. The planner shows the ribbon only once that plan has
  loaded, so the room is always the open plan's.
- The ribbon judges nothing itself: the Diary's API refuses a write over a change made since, as it does for the
  Diary's own writes.
- A move or Undo refused because the booking is no longer active is handled as a refusal over a change made since:
  the person saw the booking active, and the Diary says so before it judges what was seen.
- The standing is left out of a move made while this planner's own confirmation is still untold, since it may or may
  not have landed; the hours, room and event are still said.
- A refusal says what changed, then what the person can do. A confirmation refused because a colleague confirmed the
  booking first is said as a note, not an error. A booking that has left the Diary or moved to another event is told
  so, with nothing offered to do with it.
- The refusal never says that the ribbon shows where the booking stands: the bar is still at the refused place until the
  calendar has been read, which may take a while.
- A kept Enter waits while the bar's own move has had no answer: the read that tells that move also tells whether the
  booking stands where the person saw it. What the ribbon says of a waiting time promises neither that it will be
  sent nor that it will not.
- A time set aside is said to have been moved past only when the booking stands somewhere other than where the person
  knows it to be: where the bar showed it at the press, and where the person's own moves of it that were not yet told
  when Enter was pressed, or that they made since, went from or to. The calendar under the bar while the bar's own write
  is out does not count: a read that lands then is kept there unseen, and may hold a colleague's move. An earlier move
  still unanswered when a later one was sent counts among the person's own, since it may have landed. The places of the
  bar's own move count for an Enter pressed until a read has shown where that move left the booking: while it is out,
  has had no answer, or was refused and the read after the refusal is still owed. A move told before the press is in
  the bar as drawn; where it went from does not count.
- Once one of the person's own moves or Undos is told as made, by its answer or by a read that shows the booking where
  it asked, the person knows the booking stood there: that place takes the place of the bar at the press and of the
  places of their moves before it. A colleague who then puts the booking back, even to where it stood before that move
  or where the bar stood at the press, is said to have moved it, unless a move of theirs sent after that one went from
  or to the same place.
- With no bar left, the keyboard goes to the note and not to its link "Open the Diary": an Enter meant for the bar
  would otherwise leave the planner.

## Open

- Bookings that run past midnight (T-945) and clock-change days (T-946) are separate tasks at the same ribbon.
- A client's proposed time still does not say what the client saw (T-895).
- Found here and not changed, from #618: Undo pressed from the keyboard on a time confirmed since, and a time typed on a
  confirmed booking, open their question without saying it; after Undo the focus is on the bar, not on "Move it".
- Seen in a browser and not changed, as they were before this change: while a move's question is open the bar is drawn
  past the time it names, its end running into the strip's edge; the bar's end time can sit under the clear-down marker,
  and its title is cut short; another booking's name can cover an hour label; the open ribbon covers the room's
  Plan / Room / Walk switch; while a move is asked, the markers under the strip still show the old times; after Undo
  nothing says the booking went back; while the Diary is read again, "Refreshing event times…" wraps onto two lines and
  squeezes the day, the hint and the field's placeholder; the note that takes the bar's place is not announced when the
  bar goes. A refusal that runs to two lines can leave its last word alone on the second (seen here on the new sentences;
  the line-breaking rule tried for it had no effect in the browser and was taken out).
- When a calendar read puts another booking of the same event in this room on the bar (two options can share a title
  and hours), the ribbon says so only after its own refusal or a confirmation that got no answer. Otherwise nothing is
  said, and a time typed and sent then goes to the booking now on the bar, as it did before this change (#618). A time
  kept while a write is out goes on saying it waits when this happens; left alone it is then set aside with the other
  booking named, but an Enter pressed again meanwhile is kept for the bar as it then stands, and goes to that other
  booking once the write is over, with nothing said.
- A refusal that says the booking has gone from this room (to another room, or out of the Diary) stays while the bar
  shows the booking, if a colleague has put it back by the read that follows the refusal. And a refusal that the
  booking has left the Diary, answered after a read has already put the event's other booking on the bar, speaks of
  "This booking" beside that other booking until the next read replaces it.
- As #618 left it: a move dragged or keyed while the bar's own earlier move has had no answer goes from where the bar
  then stands, which is where the booking stood before that move unless a read has landed since. If that move had
  landed and no read has shown it, the Diary refuses the new one and the ribbon says the booking has been moved since
  the person saw it, though the move was theirs. Only a typed time waits for the answer.
- A drop that settles in the moment between a calendar read and the ribbon's telling of its own untold move can still
  count that move's places for a time typed meanwhile; at worst the line then says only that the time was not sent
  where it should say the booking has moved.
- The spoken line keeps what it last said when the bar goes (a marker's time nudged from the keys, for example), so the
  bar's live region holds it again when the booking returns. Whether a screen reader says it again was not checked.
- Seen in a browser against a stand-in Diary only: not yet against the real API, with a screen reader, or on the live
  site.
