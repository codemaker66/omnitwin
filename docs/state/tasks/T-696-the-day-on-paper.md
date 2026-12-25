# T-696: the whole day on paper, a cover and then every event's sheet

- Status: In review.
- Impact: 4. Effort: 3. Dependencies: none open. No database change, setting or new package.
- Source: the last part (F) of [T-696's row](../tasks.md). The owner chose the once-a-day cover on 6 November 2026, and on 18 November
  that the day's PDF is the cover plus each event's own sheet.

Whoever opens the building prints one PDF from the Day Board and has the day in hand: what is in which room and when each must be
ready, what to keep in view, who to call, then each event's setup sheet in the order of the day.
[How it is built](../../superpowers/specs/2026-11-06-hallkeeper-sheet-a-d-f-design.md#as-built-f-24-december-2026).

## What changed

- **A button on the Day Board**, "Today’s sheets", beside Print. It says what it is doing, can be cancelled, and has words of its
  own for each way it can end: signed out, another venue, too many sheets, too slow, no answer, no connection.
- **One PDF from the server** for that venue's floor alone. Another venue's staff are refused before anything is read.
- **The cover.** Up to six events have a card each. More are numbered on the board and listed under it with the same numbers.
- **May this room be set?** The first thing under each event's name: approved by whom, or a draft on the same wash as the allergies.
- **Until when** each event has its room, on every card and in every line.
- **A room held for an event that is off** says "No longer going ahead" on the board, and prints no sheet.
- **Work with no booking**, such as tonight's set-up for tomorrow, is on the board as on the Day Board.
- **An event on its second day** has no sheet again, and the lists say which day's sheets have its allergies and contacts.
- **Allergies first.** Each allergy, and the meals made for allergens, stand before the access needs of the day.
- **What nobody entered is named**, room by room, so an empty list never reads as "none".

## Left as it is, and known

- No phone number is stored for a duty manager, so On duty gives a name and a role.
- A day of more than 35 sheets is refused, and the Day Board's own sheets print one by one. The busiest day the rooms can
  hold is about 20.
- A ceremony that is written only in a wedding's notes is not on the cover until it is booked as a room.
- The item names and access words are the setup sheet's own ("10 Banquet Chair", "Hearing loop in Centre").
- An event moved to another date after its sheet was approved keeps the approved times, with their old date beside them, on the
  cover as on its own sheet.

## Checks

- **The route, against a throwaway PostgreSQL:** 27 cases, and 13 more on who is refused. A full day comes back as the cover and
  every sheet in order; another venue's staff and a signed-out caller get nothing; another venue's layout never prints; events
  cancelled, lost or deleted; the venue's own hour and the clock change; too many sheets; too slow; the reader gone.
- **The PDF:** 115 cases on what the cover says and how it is laid out. Planted mistakes, one at a time, each made a test fail;
  where one did not, the missing test was written, but for one that changed nothing: a second rule refuses the same.
- **A second reading by somebody who had not worked on it** found what the first had missed: allergy notes run together, a week's
  move shown by its weekday, two options for one hour, the second day, work with no booking, hires from midnight, and several
  people asking at once. Each is mended, with a test.
- **The button in a browser, against the real route:** five sizes from 320 by 640 to 1920 by 953, and each way it goes wrong:
  another venue, signed out, too many sheets, too slow, asked too often, the connection dropped, nobody answering for a minute,
  pressed twice, Enter held down, cancelled, another day chosen meanwhile. An ordinary day took 1.3 to 2 seconds there and a day
  with 17 events and 49 pages about 10, on a busy PC, with several windows asking at once.
- **On hosted runners:** the Day Board's browser cases three times in a row, the new one among them, and 51 of its neighbours; the
  hallkeeper pages' own tests (904); lint, types and the tests this touches; the repository's tooling tests (679).
- **Every kind of day drawn and looked at,** in colour and in grey: ordinary, full, empty, half-filled, very long names, and the
  night the clocks change.

## Not done

- A print of a real day by somebody signed in as the venue's staff. The live check does not sign in as anyone.
