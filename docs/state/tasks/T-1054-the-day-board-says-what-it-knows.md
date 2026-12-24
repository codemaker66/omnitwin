# T-1054: the Day Board says when a room is really wanted, and never that nobody waits when it could not ask

- Status: In progress.
- Impact: 4. Effort: medium. Dependencies: none. Web only: no server, database, route or setting changes.
- Source: faults already on the project's own list, each read again on the current code before it was taken up. Built in two cloud
  sessions as [T-1041](T-1041-small-fixes-from-cloud-sessions.md) describes, read whole here, and by a second reader.

The Day Board is what the floor team works from: on the office screen, on a phone in the room, and on the wall.

## What changed

**When the work begins**
- The line that says what comes next gives the set-up by the setup sheet's own rule: "setup 17:00 (4 h)", "setup from 12:00, doors
  18:00" once it has begun, and "doors 18:00 (5 h)" where nothing says when it begins. Where a plan had no set-up of its own, the
  hour of the doors was called the set-up.
- A card does the same: "Setting up · doors 18:00" from the moment that set-up begins, and "Doors · 45 min" where none is known. It
  said "Organisers · 45 min" and counted to the doors.
- A room that is not yet cleared for its next function counts to that function's set-up, and says "until doors" where none is
  planned. It called the doors the set-up there too.

**A room that is wanted without a booking of today**
- A room being set up tonight for tomorrow, or cleared from last night, is on the board with its hours. It was called free, beside a
  building that was held open for it.
- The day's sentence counts it: "Nothing is booked today. One room in use." The wall says "In use 18:00 – 21:00" and names no event.

**The day on paper**
- The printed day holds every room and each function's hours, whatever the screen was narrowed to. It printed the narrowed rooms only.

**Requests that could not be read**
- The board says that they could not be read, or from what time the ones shown are, on the office screen, a phone and the wall. It
  said "Nobody is waiting."
- It asks again every 30 seconds until an answer comes, and at once when the house has answered a press. No answer for 25 seconds
  counts as a failure; one that comes later is still used. Refresh and Try again read the requests too.
- "Every request is in hand." is not said from an old list. An account that receives no requests is told so.

**Every request opens**
- A request without a booking on today's board opens in the list, on the same card a booking shows for it. Its line could not be
  pressed, or opened nothing. Whoever has taken it finds it under "Yours, with no booking on today's board:"; it was nowhere.
- A step that was pressed out of signal and then refused is said for these too. It was thrown away.

**The keyboard**
- On a wide screen a booking that opens takes the place of the list its line was pressed in, and the browser dropped the keyboard at
  the top of the page. It goes into what opened, a request's own card too, and back to the line when that closes. It is never taken
  from somebody who has moved on.
- A supplier form that is open while the day is read again keeps the keyboard, typed in or not.

## Left as it is, and known

- The board and the setup sheet can still differ when the set-up ended before the day shown began, or when an arrival phase was given
  another name: the day's read does not hold them.
- Where one event has two visits in a room, a clear-down timed between them is still taken for the later visit's set-up on the board.
  The setup sheet leaves it out. The calendar's answer does not say which phase is a clear-down, so this needs the server. It was so
  before.
- A request that is open when its booking is moved off today stays open, and keeps the keyboard.
- On paper the date ends in a dot with nothing after it, and a notice keeps its "Try again" button, as before.
- A supplier form with nothing typed in it is let go without a word when its booking leaves the day, as before.

## Checks

On rented machines, on the change as it stood on master 018ca000:
- The five everyday jobs that have a walk, in a browser against the real server and a disposable database: all five pass.
- The five changed page tests three at a time, 253 tests each, and every web test that reaches the change, 1,519: green. Types of the
  web app: green.
- Ten browser cases that open the board: green. The new one three times in a row, 3.5 to 3.8 seconds; on the code before the change it
  fails, because the gallery that is set up tonight is not on the board.
- 20 mistakes were planted one at a time. The tests noticed 19 at once; the last one, a list read again after every press although it
  is current, by a line added for it.
- Looked at, picture by picture: the rooms and an open request on a desk and a phone; the notice that the requests could not be read on
  a desk, a phone and the wall; the wall at two sizes, with nothing cut off and no event's name for a room in use; and the paper, which
  is the same from a board narrowed to one room as from the whole one. No text on them is too faint to read by the house's measure.

Not done: nothing was tried on a real phone, in Safari, with a screen reader or on a venue's own live board. The phone in the pictures
is a browser window of a phone's size.
