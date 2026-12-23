# T-1012: venue settings and the venue registry never undo a colleague's work

- Status: In review.
- Impact: 4. Effort: three days. Dependencies: none. No database change.
- Source: a review of the venue's settings and of the registry of venues and rooms, each point read again on the code of
  23 December 2026.

## What it does

**Two people at once**

- **A save sends only what was changed, with what the form was showing.** Two people with one form open each wrote the
  whole of it back, so the second undid the first without a word. A field that somebody else has changed since is now
  refused, nothing of that save is stored, and the form shows both versions in full with "Use what is saved" and "Keep
  mine". Save waits until every such field is settled. This holds for a venue's name, address, logo and colour, and for a
  room's name, height and floor plan. It holds too for a colleague's value that comes back with the save of another field,
  when words were typed over it while that save was on its way.
- **A changeover time is not removed over a newer one.** Remove says which time was being looked at. If a colleague has
  changed it since, it stays and is shown. While one time is on its way no other can be saved or removed, so no answer is
  dropped, and what is being typed in another row stays. A time this page asked for earlier, in a press that was never
  answered, is not called somebody else's. A row that is open keeps the time it was opened on, also when the list is read
  again for another row.

**A venue still booked ahead is not deleted**

- Deleting a venue closed its Diary, its rooms and its set-up to the people who work there, whatever was booked. It is now
  held to the rule a room is: with a booking or an event phase still to come it is refused, and the refusal counts them.
  A booking made at the same moment is either counted or refused, never lost between the two.
- That refusal, and a room's, stays in the question that was answered. It used to be a notice that went after four seconds.

**An answer that never came**

- Saving the settings, making, changing or deleting a venue or a room, bringing a room back, and setting, changing or
  removing a changeover time or a check of the forward book each look at what is stored before the page says anything: it
  is there, it is not there, or nobody can tell. The words are said in the dialog they belong to, and what was typed stays.
  Once the registry has been left they are said in a notice, which names no button that is gone.
- A venue or a room that was made although its answer was lost is found again by its address and its details, and is not
  offered to be made a second time.

**The floor plan**

- Its corners can be moved with a finger, and set by the keyboard: each corner has its own two distances in metres, can be
  removed, and another can be added. The drawing numbers the corners and says the length of each wall. The page still
  scrolls under a finger that is not on a corner.
- A press moves a corner only once it has gone a few pixels, and only as far as the pointer went, so choosing a corner
  never shifts it. A distance may be typed with a point or a comma and with its "m". What cannot be read stays in its
  box, with words that say where the corner stands meanwhile, and the room is not saved until it is put right or the box is
  emptied. The crossed lines stand at the room's own zero, from which the distances count.

**What the settings page says**

- "Dates for assistants and the website" promised dates for every venue, though the public surfaces answer for Trades Hall
  only. For any other venue it now says that a check is kept and that no date is shown.
- The list of venues stopped at the first page. It is read to the end, and two venues made at the same moment are each
  listed once.

## How it is built

- `utils/shown-values.ts` compares, under the row's lock, what the form showed, what it sends and what is stored. A field
  that already holds what is sent is no conflict: that is how a save looks when its answer was lost and it is pressed again.
  A page opened before this names nothing and saves as it did.
- `services/booked-ahead.ts` is the one count of what is still to come, for a room and for a venue. `lockLiveRoom`, which
  every write that books a room already took, now takes the venue as well.
- On the web, `lib/saved-or-yours.ts` holds the rule for one form and `SavedOrYours` the question; `venue-settings-form.ts`
  and `registry-lost-answer.ts` hold the words and the comparisons, without React.

## Open

- An administrator's form for a price rule still saves over a colleague's newer one: it goes with the pricing desk.
- A venue whose rooms, prices or layouts matter but which has nothing booked can still be deleted by a platform
  administrator, as before. Its records are kept, not erased, and there is no page to bring a venue back.
