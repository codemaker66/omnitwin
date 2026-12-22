# T-997: a marked test venue, so that live checks never touch a real venue's records

- Status: In review. API and one migration (0116); nothing a venue sees changes. Not merged.
- Impact: 4. Effort: a day. Dependencies: none. Migration number 0115 belongs to another open change that
  is expected to merge first; nothing here depends on it.
- Source: the founder decided on 19 December 2026 that the live site may hold one venue marked as a test, hidden from every
  public list, where live checks of flows that write happen, and whose messages go only to an address the founder controls.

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
  proposals and quotes are left out of what a platform admin reads across venues. Its own team sees them as any team does.
- **Email.** `sendEmail` reads the venue from the record the email's key names, and sends a test venue's email to its one
  address, with "[Test venue]" before the subject. If the venue cannot be read, nothing is sent.
- **Push.** A test venue's notice is recorded as `not_sent` and handed to no push service.
- **Money.** Deposits are off at a test venue, whatever the payment settings say.

How to make one, and what a new list or a new kind of email has to do: [the note](../../engineering/test-venue.md).

## Checked

- The API's types and the lint of every changed file pass.
- The lane's own four test files pass (62 cases), and so do 47 neighbouring files that need no database. Two files ran
  out of time on their first run, on a busy computer: one case in `test-venue.test.ts`, and the set-up of
  `escalation-scheduler-context.test.ts`, which this change does not touch. Both passed when run again.
- 34 faults were planted one at a time (a filter dropped from each list in turn, the real recipient, the mark
  on update, a deposit taken, a plain request to the mail provider, and so on). Each was caught by the case written for it.
- **Not run yet:** every case that needs PostgreSQL, so the migration itself, its check and its trigger, and the ten cases in
  `test-venue-postgres.test.ts` and the new one in `deposits-postgres.test.ts`. They were read against the schema only. The
  hosted checks run them.

## Open

- No test venue exists yet. It is made once, after the release, by a platform admin's own sign-in, and its address is not
  written here.
- Two lists of layouts that a platform admin reads across venues (`GET /configurations` and `GET /configurations/reviews/pending`)
  still show a test venue's layouts. Their files are being changed by other work, which has the two lines to add.
- The planner's own start page finds a venue by its slug in the public list, so a test venue's planner does not open by that
  address. A layout opened by its own id does.
- The public enquiry form files enquiries only at venues named in `TWIN_PUBLIC_VENUE_SLUGS`: a test venue's slug has to be added
  there before that form can be checked in it.
