# T-1123: the client's "Your time" shows no unread day as free, and drops no time without a word

- Status: In progress. Three small changes, one after another; this file came with the first.
- Impact: 3. Effort: small. Dependencies: none. No migration, no setting and no new route.
- Source: the reading of the whole code from 24 to 26 December 2026. Seen happen on the code of 26 December before it was mended.

This is the planner's When ribbon: "Your time" for a client who has the plan of their own event open on a computer, "When" for the office.

## 1. A day that could not be read looked free (the first change)

A client proposed a time on another day. While that day's bookings were read, and when they could not be, the ribbon drew the day empty: a room that
was taken looked free, and after a failure nothing said so. Now:

- A day is drawn only once it has been read. Until then the ribbon says that the day is loading, or that it could not be reached, with Try again.
- What became of the proposal stays on the screen all the while, and is read aloud once.
- A day that cannot be read AGAIN keeps the bookings it had, and says that newer ones may be missing.
- The field for typing a time stays while the day is read, with its words and the keys. Otherwise the next Backspace would reach the plan and remove the
  furniture that is selected there.
- A client is no longer told "The ribbon has been refreshed" before anything was. The office's sentence for a slot that was just taken still says it.

The office's side draws and says what it did, but for one thing that was missing: a refusal that arrives after the bar has gone is now read aloud there too.

## 2. The second time of "7 for 7:30" was dropped (the second change)

The field itself suggested typing "7 for 7:30", read it as doors at 7 and beginning at 7:30, and kept only the 7. It now suggests "7 till 11".
Somebody who still types a second time is told that it is left out, and where it goes: in the office, to the Doors and Live markers; for a client, to the
office, under Requests in Event details. The client's words are true before the proposal is sent, after it, and where nothing is asked. No more is stored
than before; [the decisions](../../engineering/decisions.md) say why.

## 3. A proposal past midnight does not name its day (the third change)

It will name the day, and say that the bookings of that day are not shown. The third change also keeps the ribbon when the event's own schedule cannot be read: until then
a connection that fails for both reads still takes the field, its words and the sentence away, as before.

## Left as it is, and known

- A proposal may stand over a booking that the ribbon has not read: the server keeps every proposal as a provisional hold, and the office decides.
- When the office confirms the time while the client is typing, the field goes, and a Backspace then removes the furniture that is selected in the
  plan, as before.
- New with the first change: in one rare case the office hears a refusal twice. An Enter was kept while a move was out, and the booking went to another room.
- The ribbon is not offered on a phone.

## Checks

- 17 new cases for the first change. With the old source put back 7 of the 13 cases in the hook's file fail, and 8 of the 18 in the client's. The two
  other new ones hold what already worked.
- 6 new cases for the second change; each fails with the source of the first put back.
- The office's own 327 cases, recorded before and after the first change: the same words, pictures and places for the keys, but for what is named above.
- Looked at in a browser at 1280, 1024 and 390 pixels while the day loads, fails and comes back.
- A second reader read and ran the first form, and read this one before it went live.
- Types, lint and every test and browser case: the pull request's own run on hosted machines.
- Not tried: a real screen reader. What is called "read aloud" is what the page hands to one.
