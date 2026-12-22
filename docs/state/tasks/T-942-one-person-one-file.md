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
- An email address joins people only while it is one person's: an address two of the venue's live people hold (a
  couple's shared inbox), or one the venue's enquiries file under two people or two accounts, joins nobody. The
  records reached are grouped strongest link first (an enquiry's own People Book person decides whose it is).
- Two different People Book people are never one file or one search row unless the People Book has merged them,
  whether or not anyone has marked them as two people. The book never merges people by itself, and a mark is made
  only when someone looks at a pair it suggests, so most pairs carry none. A link that would join two such people
  (one person's record made from the other's enquiry, one account that sent an enquiry for each) is not taken, and
  each keeps what its stronger links hold. The file reads no marks, so one left on a record that was merged away
  since cannot be missed.
- A signed-in account whose enquiries are filed under two People Book people (one sign-in a household or an agency
  shares) is shared, as such an address is, and joins nobody: it is in neither person's file, in whichever order the
  rows are read. Each keeps the records filed under them; the account's own file names neither of them and none of
  their enquiries, and the search lists it as a row of its own. An account whose enquiries are all one person's
  stays theirs, with an enquiry it sent that names nobody.
- Whose a record is follows the erasure's rule: a deal made from someone's enquiry and led by another live person is
  that person's, with its notes, proposals, agreements, deposits and events; a proposal goes with its deal; a booking
  pencilled from someone's enquiry onto another person's event goes with the event.
- Events are also reached through layouts: the person's own layouts at the venue and the layouts of their enquiries
  and proposals, linked as the client's own events page reads a link; another person's deal's event stays out.
- Each entry appears only for the roles that read it on its own read today: enquiries for the venue floor and the
  commercial team; deals, notes, follow-ups, proposals, versions, agreements, signatures and deposits for the
  commercial team; events for the venue floor; Diary bookings for whoever reads the Diary; a request or a conversation
  only where its own audience admits the caller; an agreement only while its document matches its hash. The People
  Book's own rows reach the commercial team alone; a hallkeeper opens a file from an account or a lead, and the book's
  links still find the records a hallkeeper may read.
- Another venue's person answers as no such person (404), as does an erased one; a person merged away answers where
  they went, as the People Book's own read does. The file is read in one repeatable-read snapshot.
- `GET /clients/search` finds a person by phone, however the number was typed, as well as by name and email, and
  answers `people`: one row for each human, named by the account's display name or else its name, opened on the
  preferred record of all that stand for them, with every record that stands for them; and `peopleComplete`, false
  when the links ran past what one search follows. The lists and the grouping are read in one read-only snapshot. The
  lists by kind are unchanged for the desk that reads them today, except that a lead's `convertedToUserId` is given
  only when that account is the venue's, and a person's organisation and a deal's main contact are read at their own
  venue only. A platform admin's search across every venue joins nothing.
- A guest lead (which names no venue) is the venue's only while the enquiry that first wrote it is still there, and
  words written over it later count only when they are the guest name and phone of one of the venue's own
  enquiries: when the first venue erases the guest, a second venue that still holds an enquiry under the address no
  longer reads the words the guest gave the first. This is the one rule every read of guest leads uses (the search,
  the lead's profile and file, Recent and Upcoming).
- The file answers with `Cache-Control: private, no-store`, as the reads of requests and conversations do.
- When one read reaches its limit (1,000 enquiries, 8 rounds of links) it still asks for one row more, so a file or a
  search that stops there says it is not whole.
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
  account of another venue kept out; a merged and an erased person; search by phone for each kind; one phone number
  held at two venues, by an account at each and by a People Book person at each, found by each venue's staff as their
  own record only; one search row for each human, for the office and for a hallkeeper. They run in this pull
  request's CI.

- A second independent review (21 December) found eight more ways the read could join or show the wrong records:
  the guest lead after an erasure, a shared inbox, a deal another person took over, the account a lead became in the
  search, organisation and contact names read across venues, events reached only through layouts, the walk's limit
  not noticed at exactly 1,000 enquiries, and the missing cache header. Each has its own commit and its own
  PostgreSQL case in `guest-lead-tenancy-postgres.test.ts`, `client-file-postgres.test.ts` or
  `client-search-postgres.test.ts`. Planted faults are listed in the pull request and have not been run.
- Run once on a disposable migrated database while building: `client-file-postgres.test.ts` 13 of 13 passed and
  `guest-lead-tenancy-postgres.test.ts` 5 of 5 passed; the API typecheck showed no error in the files this change
  touches. `client-search-postgres.test.ts`, `correlated-subqueries-postgres.test.ts`, eslint after its fixes and
  every check against the main branch were not run there: the pull request's CI runs them.
- The shared account (22 December): the grouping is tested with no database in `client-file-links.test.ts`, with
  the account's three links read in each of their six orders. When the setting aside was added its cases carried a
  mark that the two people are two: 1 of the 3 failed before that change (the account and the enquiry naming nobody
  were in the first person's group) and 3 of 3 passed after it, and the PostgreSQL account case in
  `client-file-postgres.test.ts` failed before it in a run of that file (1 failed, 13 passed: the first person's
  file held the account). That PostgreSQL case has not been run since, because the disposable database was not
  running; the pull request's CI runs it.
- A final independent review (22 December) found that the file still made one person of two People Book people
  nobody had marked as two, and did not read a mark held on a record merged since. Both are answered by one rule,
  each with its own commit: two People Book people are never one file, marked or not, and the file reads no marks.
  The no-database cases no longer carry a mark. Run while building, on the code as it now stands:
  `client-file-links.test.ts` 3 of 3 passed, and eslint on `client-file.ts` and the two test files reported
  nothing. Five faults planted in the grouping one at a time were each caught by that file: taking every link, which
  is what the code did before for two unmarked people (its first and third cases failed); never setting an account
  aside (its first); setting aside whatever stands at a link not taken (its first and third); reading every account
  as shared (its second and third); taking links in the order read, not strongest first (its first and third). The
  new cases were not run on the code before the change other than as that first fault. The API typecheck reported
  the same 81 errors as after the merge, none in a file this change touches. Not run: the three PostgreSQL cases
  that prove the rule on stored rows ("keeps two people who enquire from one account in two files without it,
  though nobody has marked them as two", the shared-inbox case without its mark, and "keeps two people in two files
  though the mark that they are two is held on a record merged into one of them since"); no fault was planted
  against them. The pull request's CI runs them.
- The main branch was merged in on 22 December. One file was changed on both sides, the list of PostgreSQL suites:
  it keeps this change's suite, the plan-read suite the main branch added, and that branch's eight-minute limit.
  Run on the merged tree while building: `client-file-links.test.ts` 3 of 3, and eslint on the three files the
  shared account changed, which reported nothing. The API typecheck there reported 81 errors, none in a file this change
  touches: each is an export the shared types lacked, or follows from one, because the shared-types package linked
  into that tree was behind the main branch. The pull request's CI builds the types first, then runs the typecheck
  and every suite.
- Two cases were added to `client-search-postgres.test.ts` on 22 December, as tests only, for a rule the search
  already had and no case held: a record found by its phone is held to the caller's venue. "finds an account by its
  phone at its own venue only, though another venue's account has the same number" and "finds a People Book person
  by their phone at their own venue only, though another venue's person has the same number" each put one number at
  two venues and expect each venue's staff to be answered their own record alone, with nothing of the other venue's
  record anywhere in either answer. With the venue rule applied only when the query is not a phone number, the
  venue's staff are answered both records and the case's first check fails. Run while building: eslint on that
  file reported nothing, and the API typecheck reported the same 81 errors as before, none in that file (its first
  run reported one there, a helper's parameter typed too narrowly for the new case, corrected before the commit).
  Both passed on GitHub's runners later that day, and failed with that fault planted (below).
- On 22 December seven more decisions between venues were given a case each, as tests only; the rules were already
  in this change. In `client-file-postgres.test.ts`: another venue's enquiry under an address this venue's lead
  stands for, and another venue's deal, proposal, event and Diary booking that name this venue's person, enquiry or
  deal, are none of them in the person's file. In `guest-lead-tenancy-postgres.test.ts`: a lead written over with a
  phone, or with a name, that only an erased guest of another venue gave is not read by the venue that remains. Run
  while building: eslint on both files reported nothing, and the API typecheck reported the same 81 errors as before,
  none in either file.
- Run on 22 December before the push. On GitHub's runners: 23 cases that read or search a client failed on the code
  before this change and passed on it; of 48 planted faults 41 were caught, and the other 7 were the seven decisions
  above, which had no case then. On a disposable PostgreSQL 16, in a separate run: both files passed whole (27 of 27), and
  each of those seven faults was caught by its own case alone. On GitHub's runners again, with everything in place: the
  API's whole suite, the platform gate on an empty database, the API's typecheck and lint all passed.

## Open

- The client's page shows the file, each line opening its own desk, and Enter opens the best match in Find: the next
  step, which reads `people` and `/clients/file`.
- A note or call about a person with no deal waits for notes on people; the file shows deal notes today.
- Dates in a file's lines are the UTC day (a booking at 00:30 British Summer Time reads as the day before), stored
  codes such as `proposal_sent` are shown as stored, and a deal's notes and follow-ups are all listed although the
  deal's own read returns its newest 100 of each.
- An enquiry that a shared account sent and that names no person is listed in no file, the account's own included,
  and the account's file still says it is whole. Any two People Book people on one account now make it shared, so
  this is met more often than when only marked pairs did. Showing those enquiries in the account's own file is the
  first thing for the follow-up change.
- A guest lead whose address is on one person's enquiry, and which became an account that sent an enquiry filed
  under another person, goes with the account into that second person's file, with the name and phone the lead
  holds. Neither is read as shared today: the address is on one person's enquiries and so is the account. The same
  holds for a lead whose address is on one person's enquiry and on an enquiry another person's record was made
  from: it goes with whichever is read first. Treating a lead at a link not taken as shared, as an account there
  is, would leave it out of both files.
- An enquiry that two people's records were both made from, and that is filed under neither, goes into the file of
  whichever of the two is read first.
- A file with no named person, account or lead is named from one of its enquiries, read in no fixed order. The
  search has no case with two people of one full name. A guest lead with no first enquiry recorded skips the check
  that the enquiry which wrote it is still there (nothing in the API leaves it empty today). The guest lead's own
  profile still returns the account it became as stored. The role case does not open each record's own read with
  the same callers.
