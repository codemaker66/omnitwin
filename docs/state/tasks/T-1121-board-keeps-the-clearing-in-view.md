# T-1121: the event-day board keeps the clearing of a room in view

- Status: Done, in #858. Live since 28 December 2026, 17:37 UTC.
- Impact: 4. Effort: small. Dependencies: none. No migration and no setting. `GET /calendar` gives one more field for a phase, `templateKey`.
- Source: the reading of the whole code from 24 to 26 December 2026. Each was seen happen on the code of 26 December before it was mended.

## What was wrong, and what changes

**A booking inside another took its clearing away.** A dinner that ended 40 minutes ago, with 90 minutes to clear, read "done" as soon as an
option was held inside its hours, and the building could be locked up at once. The board looked for "the next booking" as the next one in order of
start. The clearing now ends at the set-up of the first function whose doors open once this one is over. A show-round in between still does not
count. An option inside another booking keeps its own clearing in the same way, so "Lock up after" can stand later than before because of one: with a dinner
to 23:00 and an option held until 23:59 it says 01:29, not 00:30, and the word "provisional" beside it. An option that began after the dinner always did.

**An option could stand on the wall in place of the dinner that was on.** A room's card names one booking. It took the one that began first, so an option
that nobody had let go, begun before a confirmed dinner, was named while the dinner ran, and the dinner was not on the wall at all. While something
confirmed is under way in a room, running or being cleared away, the card, the next action and the picture of the room now name that one, whichever
began first. The other stands under All of today, and a risk on it is still said. A booking that a hallkeeper has marked in use counts as
confirmed here, as elsewhere on the board.

**The clearing between two visits read as the later one's set-up.** An event with a breakfast to 11:00, a clearing to 12:00 and a dinner at 18:00
said at 11:15 "Setting up · doors 18:00". It also happened when the first visit was the day before: a clearing from 23:00 to 00:30
made the board say "Setting up · doors 18:00" of the next dinner from midnight on. The calendar did not say which kind a phase is, so the board took any
phase before the doors for the set-up. It now says so, and the board leaves that clearing out in the three places that asked. "Open by" and "Lock up
after" call it by its name.

The new field is optional and a plain string: neither an older server nor a kind that the page does not know can make the day fail to load.

## Left as it is, and known

- While a confirmed booking is being cleared away, an option or a show-round that runs beside it is not named on the wall. It is under All of today and in the
  day's sentence, and it leads as soon as a hallkeeper marks it in use.
- A phase of yesterday's visit other than its clearing, that runs past midnight, still counts as today's set-up. The setup sheet leaves out one
  that began before that visit ended, so the two can differ.
- A phase without a kind that somebody has merely named "Clear-down" counts as set-up, as on the sheet.

## Checks

- 18 new cases in seven files, one of them on a real PostgreSQL. Each file has cases that are red without the mend.
- Fifteen shapes of bookings that lie over each other, worked out on the old and the new code and compared.
- Looked at on the wall's, a computer's and a phone's size, before and after, with made-up answers in place of the server's.
- A second reader read and ran the first form and sent it back: with its clearing given back, an option could stand in the place of a running dinner. They
  read this one before it went live and set 170,000 made-up days beside the old board: no option stood in the place of a function under way, and no clearing
  was shorter than before.
- Types, lint and every other test: `scripts/check.sh` on a hosted machine, joined with other small mends, and the pull request's own run.
- Not tried: the screen on the wall itself, a real phone.
