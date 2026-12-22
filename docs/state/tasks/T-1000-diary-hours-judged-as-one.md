# T-1000: the Diary refuses a move over any change to a booking's hours the person did not see

- Status: in review.
- Impact: 3 (lost work on the live Diary and planner: a colleague's change to a booking's hours written over). Effort:
  half a day. Dependencies: the Diary's "what the person saw" rule (#631) and T-939, which sends it from the planner.
- Source: an independent read of T-939, confirmed by asking the rule itself.

## What was wrong

A move of a booking says which hours the person saw, and the Diary refuses it when someone has changed them since. An
hour that already was what the move sets was let through, because the same move sent twice must not be refused. That was
asked of the start and the end apart. So: a booking is shown at 18:00 to 22:00; a colleague makes it start at 19:00, an
hour shorter; the person moves the whole evening an hour later, to 19:00 to 23:00. The start already was 19:00 and the
end was still the one they saw, so the move went ahead, and the colleague's shorter evening was gone with nothing said.
An Undo did the same after a colleague had pulled one end back to where it was before the move. The planner's When
ribbon, the Diary board's drag, its move from the keys, its Undo and the booking's own form all share the rule.

## What changes

- A booking's two hours are judged as one thing. An hour changed since is let through only when the write would leave
  both hours exactly as they are stored: the same write sent twice, or the very move a colleague already made. An hour
  the write does not set stays as stored. Every other field is judged as before.
- The refusal's words needed no change on the board and the ribbon: both say the booking "has been moved since you last
  saw it", which is so whichever hour was changed.
- The booking's form did. It showed what was saved beside a draft only for a field that was changed elsewhere to something
  other than the draft. Refused as above, it would have said "changed elsewhere, so nothing was saved" and shown nothing,
  since the start was the same in both and the end had not been changed. Now, where either hour was changed elsewhere, each
  hour the person changed is shown with what is saved, unless the two are the same. So the evening as it stands is
  always on the form, and pressing Save again is a choice made knowing it.

## Decisions

- One end changed in the form while a colleague changed the other end still saves both, as two people changing two
  different fields always have (the form says what it saw of the fields it changes and no others). Neither person's change
  is lost by it. A write that says it saw both hours, as every move does, is refused.
- The rule is in the shared types, so a page that reads a booking to find out what a refusal was about judges as the API
  does. A page from before this change judges by its own older copy only then, and otherwise shows what the API answers.

## Checked

- The rule: a table of nine (three of them, the harm in its three forms, went ahead before) and three more cases in
  `booking-seen.test.ts`. Four of the twelve fail on the rule as it was.
- On PostgreSQL, through the update the routes use, in `booking-mutations-postgres.test.ts` (41 cases, on a hosted
  runner): the move over a shortened evening is refused with the booking as it stands and nothing is written; the same
  move sent twice goes ahead. With the rule as it was, the first is written over; with no hour ever let through, the
  second is refused.
- On the pages, against stand-ins that judge each write by this rule: the board's Undo and the ribbon's move are refused in
  the words above, and nothing more is sent. The form shows the saved end beside the draft, and the second Save sends
  only the end. All three fail on the rule as it was.
- The form for every way two people's hours can differ by an hour (8 drafts over 9 saved versions): after each of the 40
  refusals, each hour as saved is in its field or beside the draft, never both.
- 600 generated sessions of the form, whose judge keeps its own record of what each person was shown, now with the two
  hours watched as a pair: on the rule as it was it finds hours replaced that their writer had not seen together; now it
  finds none.
- Eight planted faults, one changed decision each, all caught: the old rule put back; one hour as stored taken for both;
  no hour ever let through; an hour not set taken for changed; other fields made to wait for the hours; and three in the
  form.

- The whole types suite (4,534 cases), lint of the changed files, and the types of the API, the web app and its browser
  tests are clean. `scripts/check.sh` left the tests related to the API and the web app to CI, for time: nearly every one
  loads the shared types.
- In Chromium, the Diary's own page against a stand-in that judges by this rule, at 1366 by 768 and 390 by 844: the form
  says the booking was changed elsewhere and shows "Saved elsewhere: Sat 16 Jan 2027 22:00" under the end the person
  typed, nothing is written, and Save pressed again sends the end alone. At 1366 by 768 the board's Undo over a start
  pulled back is refused in the board's words.

## Open

- Not checked: a screen reader, a real phone, the ribbon in a browser with this change, or the live site.
