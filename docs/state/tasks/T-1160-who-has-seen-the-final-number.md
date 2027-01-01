# T-1160: an event shows who knows the final number of guests

- Status: In progress
- Two tables, migration 0133. No setting to change: every venue starts with no department named.
- Impact: 4. Effort: two days. Dependencies: T-1081 (the numbers are changed where they are read), and the venue's rule for a new
  hold, whose section of Venue settings it shares.
- Source: job 12 of the twenty everyday jobs that goal 23 finishes ([T-924](T-924-the-house-behind-the-room.md)): update the final
  numbers everywhere, and each department knows.

## What changes

One number changed on an event already went to its deal, its enquiry, its parts of the day and its setup sheet, and the floor was
asked to acknowledge it. Whether the kitchen or the bar had heard stood in somebody's head.

- **A venue names who has to know**: up to twelve departments, by the names it uses. Its administrators and managers write them in
  Venue settings, under Who is told the numbers. A department needs no account, and nothing is sent to it.
- **The event's own day shows who knows its numbers**, in the guest numbers' own place: the floor, from what it was asked and
  acknowledged, and each department, in the word of the colleague who said so. "They know: Kitchen" writes down who said it, for
  which numbers and when. "Take it back" undoes a wrong press, and both stay on record.
- **What a department knows is what it was last told.** Another number, and it has yet to hear; the row says what it was told before.
  The number it knows comes back, and it is not asked again, unless somebody has told it the one between.
- **Whoever changes a number reads beforehand whom they have to tell**, in the one form on the deal, the enquiry, the booking and the
  event's day, and again after the Save, with a link to where the departments are marked as told. Take the last number away, and it names
  whoever was told one: that there is none any more is passed on and written down like a number.
- **The first screen says how many events of the next seven days have numbers to pass on**, in the line of what waits there, and opens
  the soonest at its guest numbers.
- **Job 12 is walked** ([the journeys](T-940-the-journeys.md)): one typed number, one write, every copy read back, and each
  department known to know.

## What stays as it is

- **A venue that names nobody** asks the floor alone. On the event's day, one quiet line tells whoever may name a department that they
  can. Nobody else sees it.
- The floor is asked, acknowledges and is reminded as before. Nothing is written for it here.
- Who may change a number, and what follows a change, are as they were. A press by the kitchen itself is not part of this: a caterer
  with a pass sees none of it.
- A client and an outside planner are told none of it. A seller is told nothing of an event; the list of departments they can read, as
  everybody who reads the Diary.

## What is kept about people

Two new tables, and no new column on an older one. A venue that has never named a department has nothing in either.

| Column | Whom it can name | What an erasure does |
|---|---|---|
| `venue_numbers_told.departments`, `event_numbers_told.department` | nobody, by what they are for: a department as the venue calls it, up to 40 characters. The form says to name no person | stays. A person's name typed there by mistake is taken off by hand in Venue settings; one that was pressed for stays on record until a migration takes it out ([erasure requests](../../operations/erasure-requests.md)) |
| `venue_numbers_told.changed_by` | the administrator or manager who set the list last, by the id of their account | stays, as with the venue's other rules. The page reads the name from the account |
| `event_numbers_told.said_by` | the colleague who said that a department knows, or took it back, by the id of their account | stays, as an acknowledgement does. The page reads the name from the account, also after they have left; where the account or its name is gone, it says "a former colleague" |

## Rules

- That a department knows is a colleague's word. No page says it as if the department had said it.
- The three numbers are told as one. A change of the hours alone asks nobody.
- A press is written for the numbers that stood on the page. One that meets another number says which stand now, and the department is
  asked again. It never hides a colleague's newer word. Which word is newer goes by the one that stood on the page, not by the numbers:
  a number can go and come back.
- Several presses on a slow line are made one after another, also once the page is left, and none is dropped without a word. They are
  written in the name of whoever made them or not at all: Sign Out asks first while any is on its way.
- When the numbers change under somebody, the page says so, with the ones before and the ones now. Their next press then asks what they
  told the department, because they may have rung it before the change: any number that stood there meanwhile can be the answer, one that
  came and went too. It asks as well where a colleague's word has turned a button round.
- No answer: everything is read again before anything is said. While nothing can be read, the page says that nobody can tell yet, and
  asks for no second press: by the time the connection is back, that button may do the opposite. The next reading then says how it stands.
- What is said of a press stands only while the numbers and that department's last word are the ones it was said of. The page is read
  again once a minute.
- A button that has just come where another was takes no press for half a second. Nor does a question that has just come, or what is
  beneath one that has just gone, and Enter held down goes through neither.
- An event that has taken place or has ended is over: no department is asked about it, and no press is taken.
- Nothing that was said is changed or deleted.
- How it works inside: [the bind](../../engineering/the-bind.md).

## Going back

By a new change that keeps migration 0133 and its tables, with what was written in them. The event's day then shows the numbers' form
alone, and the first screen no such line. The release before is not put back, and no table is dropped by hand: once 0133 has run, an
API image whose journal lacks it is refused before it starts ([deploy ordering](../../engineering/deploy-ordering.md)).

The site and the API go live some minutes apart. A newer page beside an older API shows the form as it was and no line, and says in
Venue settings that the list could not be loaded. An older page never asks for it.

## Proof

- What a department knows, who has to hear, and how far ahead the first screen looks: `numbers-seen.test.ts` in the shared types. When
  an event is over: `numbers-seen-over.test.ts`.
- On a real database: `numbers-seen-postgres.test.ts`, `numbers-seen-table-postgres.test.ts`, `event-mutations-postgres.test.ts` and
  `client-doors-postgres.test.ts`. The migration's own words, for a database that has it already: `numbers-seen-migration.test.ts`.
- Presses that wait for one another, and the question at Sign Out: `press-line.test.tsx`, `DashboardLayout.test.tsx`.
- On the pages: `EventGuestNumbers.test.tsx`, `GuestNumbers.test.tsx`, `guest-number-words.test.ts`, `EventDayOpsPage.test.tsx`, `NumbersToldSettings.test.tsx`,
  `VenueSettings.test.tsx`, `EnquiriesRequestsLine.test.tsx`, `WhatWaits.test.tsx`.
- In a browser: the journey of job 12.

## Open

- Which departments there are is the venue's to say.
- By when the final number has to be given is on no record, so nothing asks for one that has not come.
- What was taken back is kept and shown nowhere.
