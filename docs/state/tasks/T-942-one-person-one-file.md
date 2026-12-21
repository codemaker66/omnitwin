# T-942: one person, one file

- Status: built, in review, in the pull request that adds this file. Nothing on screen changes yet: the client's page
  reads this in a later step.
- Impact: 4. Effort: 2 days. Dependencies: none.
- Source: the venue office's job "find a client and their history". Finding and opening a client took two clicks and
  the name, but one human stood as up to three records (a People Book person, a signed-in account, a guest lead), each
  opening a different, partial profile, and Diary bookings, agreements, signatures, deposits, deal notes and follow-ups
  were shown on none of them. A caller who gave only a phone number could not be found by it.

## What has changed

- `GET /clients/file/:kind/:id` (kind `contact`, `user` or `lead`) opens a client from any of their records and answers
  their whole history at the caller's venue in time order: enquiries, deals with their notes and follow-ups, proposals
  and their versions, agreements and signatures, deposit requests and payments, events, Diary bookings, requests and
  conversations. Each entry has its kind, id, when, one line built from stored fields, and the read a desk opens it
  with. The file also says whether it is whole (`complete`): a walk that reaches its limits says so.
- The three record kinds are one person only where stored records join them: an enquiry's user, guest email and
  People Book person; the enquiry a person came from; the account a guest lead became. Never by a name. Every link is
  followed at the caller's venue alone: leads only where their words were given to the venue, an account only where
  it has a layout or an enquiry there.
- Each entry appears only for the roles that read it on its own read today: enquiries for the venue floor and the
  commercial team; deals, notes, follow-ups, proposals, versions, agreements, signatures and deposits for the
  commercial team; events for the venue floor; Diary bookings for whoever reads the Diary; a request or a conversation
  only where its own audience admits the caller; an agreement only while its document matches its hash. The People
  Book's own rows reach the commercial team alone; a hallkeeper opens a file from an account or a lead, and the book's
  links still find the records a hallkeeper may read.
- Another venue's person answers as no such person (404), as does an erased one; a person merged away answers where
  they went, as the People Book's own read does. The file is read in one repeatable-read snapshot.
- `GET /clients/search` finds a person by phone, however the number was typed, as well as by name and email, and
  answers `people`: one row for each human, with the record their file opens on and every record that stands for
  them. The lists by kind are unchanged for the desk that reads them today. A platform admin's search across every
  venue joins nothing.
- No database change.

## Checked

- An independent read-only review of the change before it was committed found nine defects, all fixed in it: an
  account belonging only to another venue brought in by this venue's lead, a deal stage the database refuses in the
  test's records, a reused query parameter, a deposit payment called paid without its amount, the link from a person to
  the enquiry they came from followed one way only, a hallkeeper missing enquiries linked through the People Book,
  silent truncation, a merge or erasure part way through a read, and a phone written "+ 44" not matched.
- The tests are on real PostgreSQL in `client-file-postgres.test.ts` (new, in the platform PostgreSQL suites) and
  `client-search-postgres.test.ts`: one file from each of a person's three records with every record once and in time
  order; the exact entries for admin, manager, staff, sales, hallkeeper and a platform admin; client, planner and
  caterer refused; a second venue whose person shares her email sees none of her records and does not find her; an
  account of another venue kept out; a merged and an erased person; search by phone for each kind; one search row for
  each human, for the office and for a hallkeeper. They run in this pull request's CI; they were not run on this
  computer.

## Open

- The client's page shows the file, each line opening its own desk, and Enter opens the best match in Find: the next
  step, which reads `people` and `/clients/file`.
- A note or call about a person with no deal waits for notes on people; the file shows deal notes today.
