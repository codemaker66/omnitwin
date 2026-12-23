# T-997: a marked test venue, so that live checks never touch a real venue's records

- Status: In review. API and one migration (0116); nothing a venue sees changes. Not merged.
- Impact: 4. Effort: a day. Dependencies: none.
- Source: the owner's decision of 19 December 2026.

## What it is for

A change to an enquiry, a hold or an invitation could be looked at on the live site only by reading, because pressing the
button would have written into a real venue's day and emailed real people. With a marked venue the same flow can be pressed for
real, and its rows, its email and its figures stay out of everybody else's.

## What changes

- **The mark.** `venues.test_mail_to`: null for every venue there is today. `POST /venues`, a platform admin's, takes
  `testMailTo` as the venue is made. `PATCH /venues/:id` answers 400 to it, and a trigger refuses the same in the database.
  `POST /venues` now refuses a field it does not know, so a misspelt mark never makes a real venue.
- **Lists and figures.** A test venue is in neither the rows nor the count of `GET /venues`, is never told to an assistant or a
  search engine, and is left out of the unattended look at competitors' pages. Its enquiries, clients, deals, pipeline value,
  proposals, quotes and notices are left out of what a platform admin reads across venues. Its own team sees them as any team
  does. A person's file is opened there only when no other venue holds the person.
- **Email.** `sendEmail` reads the venue from the record the email's key names, and sends a test venue's email to its one
  address, with "[Test venue]" before the subject. If the venue cannot be read, nothing is sent.
- **Push.** A test venue's notice is recorded as `not_sent` and handed to no push service.
- **Money.** Deposits are off at a test venue, whatever the payment settings say.

How to make one, and what a new list or a new kind of email has to do: [the note](../../engineering/test-venue.md).

## Checked

On GitHub's runners (run 51218501701), joined with the default branch at 1e9ffcd0f:

- Without a database, 66 of 66 cases in four files; 29 of them fail on the code before. On PostgreSQL, `test-venue-postgres.test.ts` 11 of 11
  (all 11 fail with the routes before), `deposits-postgres.test.ts` 21 of 21 and `client-file-postgres.test.ts` 30 of 30, with one case
  of each failing before. None skipped, none failed when repeated beside busy processes.
- The migration on tables in use and from nothing, 114 of 114 applied, and both halves of the database gate: 738 and 687 cases.
- 71 planted faults, five of them in the migration: 70 caught. The other showed a rule that no case held: an email whose key names no
  record goes as it always has, and is not lost because the database refuses the question. Two cases hold it now.

Not run: a test venue on the live site. None exists.

## Going back

Once a test venue exists, delete it (`DELETE /venues/:id`) before the API goes back past this change: older code does not know
the mark, would list the venue publicly and would email whoever is typed in there.

## Open

- No test venue exists yet. It is made once, after the release, by a platform admin's own sign-in, and its address is not
  written here.
- Two lists of layouts that a platform admin reads across venues (`GET /configurations` and `GET /configurations/reviews/pending`)
  still show a test venue's layouts. Their files are being changed by other work, which has the two lines to add.
- The planner's own start page finds a venue by its slug in the public list, so a test venue's planner does not open by that
  address, and "Plan" in its own menu opens the first public venue, a real one. A layout opened by its own id does open.
- The public enquiry form files enquiries only at venues named in `TWIN_PUBLIC_VENUE_SLUGS`: a test venue's slug has to be added
  there before that form can be checked in it.
