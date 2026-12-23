# T-1002: a client's whole history on one page

- Status: In review
- In the pull request that adds this file. No database change.
- Impact: 4. Effort: 2 days. Dependencies: T-942 (the read this page shows), T-940 (the journeys).
- Source: the venue office's job "find a client and their history", whose target is two presses and the name, with the
  whole history on one page. T-942 built the read; no screen used it.

## What has changed

- **One row for one human.** For the venue's own team, the Clients search and Find list each person once, from the
  search's `people`, opened on the preferred of their records. A platform administrator's search across every venue still
  lists each record. The row gives any other name the words found, not every name they are recorded under. When the search could not follow every link it says that two rows may be one person.
- **Enter in Find opens the best match.** The kind that holds the best match leads: a client whose own name begins as
  typed comes before a page whose name does. Pressed before the clients have answered, Enter waits, says so, and then
  opens the best match. If they cannot be searched it says nothing was opened and stays; a second try that answers
  finishes it. Moving to a row, by key or by pointer, or typing on, lets the Enter go. On the Diary too, a booking
  already found on the board opens once the clients have answered, since a client may be the better match. What the board
  found is listed best first too, so Enter opens the same booking before the clients have answered and after.
- **The client's page is one file**, read once from `GET /clients/file/:kind/:id`: every address and number, which records
  stand for them in plain words, what is still to come with the soonest first, then the history by year, newest first.
  Each line is in the desks' own words and opens the desk that keeps the record.
- **No stored code is shown.** Every kind, state and type the read can send is listed in `packages/types/src/client-file.ts`
  (the API's types hold each kind to it; the states and types come from the records' own shared lists, and a PostgreSQL
  case checks one of each), and `client-file-format.test.ts` checks that the page has words for each. An
  enquiry's state and a proposal's status take theirs from the tables of the Enquiries and Clients desks, where the
  typecheck fails if one has none. A kind the page does not know yet is "Another record".
- **It claims no more than it knows.** Its own words for: a history that is not whole; a file that could not be read, with
  Try again; one the role may not open, with who can; one that is gone; an expired sign-in; a person joined to someone
  else, whose file opens and says so; and what a role is not shown ("with the venue since at least"). Where other
  enquiries came from the same account, or from any address the page gives as theirs, and are filed under other people or
  under nobody, it says how many and where they are (`enquiriesElsewhere` in the file), never that there are none, and
  leaves out every figure that would say none. An
  answer for one client never lands on another's page. A role is offered only the desks it opens, and a saved layout only
  where the planner opens it.
- **Days are the venue's clock.** An entry now also sends what it is made of (`facts`), instants among them, so the page
  reads the day in the venue's zone: a booking at 00:30 in summer is on its own day. The line and the route an entry had
  before are unchanged, and `facts` is optional, so a page and an API of different ages still work together: where an
  older API does not say whether a deal was won, the page leaves that figure out.
- "With the venue since" is the first thing on record, never the day an account was made. What won deals were worth says
  beside the sum how many of them have no worth recorded.
- **An enquiry sent for nobody named, from an account or an inbox that two people share,** is now in that account's or
  that guest's own file, and in no one else's (`personOf` and `linkPeople` in `services/client-file.ts`).
- The person in a file also carries every email and phone the People Book holds, their organisation and their role, and the
  layouts their account saved. The emails and phones end with those on each of their enquiries, the newest first: a
  returning guest's new number is on the enquiry alone. The address of an account two people share stays the account's
  (`givenOnEnquiries`). A platform administrator with no venue opens a person at the one venue that holds them;
  where two do, the API asks which and the page says so.
- The three older profile reads (`/clients/:userId/profile`, `/clients/leads/:leadId/profile` and
  `/clients/contacts/:contactId/profile`) still answer, for pages already open. This web app no longer calls them.

## Checked

- **The journey, `job-10-find-a-client.journey.ts`: 2 presses and 1 field, against a target of 2 and 1.** Staff open Find,
  type a name and press Enter. The client stands as three records, with two enquiries, a deal, a call, a follow-up, a
  proposal, a signed agreement and two bookings with their events. The page must show each of the thirteen once, and what
  the admin reads back from the API must be those thirteen and no other. It passes against the real API and PostgreSQL on a
  hosted runner, beside the four older journeys and after the stack's own check, and fails, naming the record, when one is
  left out of the API's answer (run 51137362811). It keeps the browser's real clock: the Clients desk corrects its clock by
  the server's, so a made-up one did not last.
- **On PostgreSQL, on a hosted runner:** the 36 cases of a client's file and of what links them, and 79 in the files that
  read the same modules, none skipped. On the code before this change the 17 new ones fail (the same run).
- Failing first: on the code before each change, 1 of 4 cases for the shared account, 17 of the cases for one row and
  Enter, and all 13 for the page failed; and since, 4 for the enquiries in other people's files, 2 for what an enquiry
  gives, 1 for what was won and 1 for the pointer. All pass now.
- 94 faults planted one at a time on hosted runners. 93 were caught at the first asking (run 51131698423). The one that was
  not, enquiries from the person's account left out of the count, is caught since a case sends one from the account's older
  address (run 51137362811). With one status's words taken out of each of the two desks' tables, the typecheck failed on both.
- The API's whole suite on every database CI gives it, and the web app's (run 51122826541), before the last commits, which
  change tests, the journey and one comment. Two web cases failed there and were put right: one read the address before the
  router had moved, and a comment held a letter the site's fonts do not. Types and lint of every package passed at the end.
- 43 web test files that use the Clients desk, Find, the Enquiries desk, the dashboard page or the staff header, the guards
  for colour, contrast, motion, size and wording among them; the API's tests that touch clients and need no database; the
  typecheck of the API, the web app and the browser specs; lint on every file changed. Two suites first ran out of their
  setup time on a cold disk, and passed unchanged when run again.
- `clients-desk.spec.ts` and `find-anything.spec.ts` in a real browser: 5 of 5, with their accessibility audits, and all 5
  fail on the code before. No new browser case was added.
- Looked at in a browser at 1440 and 390 px wide, with long names and addresses: the page whole, not whole, with one line,
  two hundred lines and none, with enquiries in other people's files, and from an older API; as a hallkeeper and as sales;
  opening, refused, failed, gone, signed out, joined to someone else, and on record at more than one venue; and Find
  waiting, failed and found. Two hundred lines were laid out in under 40 ms on the build machine.

## Not run

- `scripts/check.sh` as one command, the production build and the graphics checks. Nothing ran in Safari.

## Open

- A call or note about a person with no deal still has nowhere to be kept: it needs a table.
- Correcting a person's details, and a page for an organisation.
- The other points of T-942's "Open" list about which records join. Of that list this change answers the first (the page),
  the third's day and codes, and the fourth (the shared account).
- The design note `docs/design/find-anything-2026-10-07/README.md` still says that Enter, while clients are being searched,
  goes to the Clients desk. It now waits for them.
- The Clients desk's list calls an archived enquiry "Done"; the client's page says "Archived", as the Enquiries desk does.
- Once a merged person is opened, their row in the list beside the page is not marked as the open one.
