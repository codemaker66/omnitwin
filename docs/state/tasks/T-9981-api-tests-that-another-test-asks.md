# T-9981: tests of the API that prove nothing, or that ask what another test asks

- Status: In review, in the pull request that adds this file.
- Impact: 1. Effort: small. Dependencies: none. What the site and the API do stays the same; no migration, no setting. The API is built and started anew after the landing, with the same
  program.
- Source: 61 small findings of the reading of the whole code from 24 to 26 December 2026, all in the tests of the API. The owner said yes on 28 December to taking out, in small steps, what it proved is not needed, with the
  site looking and working the same.
- Before, a case went only when nobody was changing its file. Now a single case may go when no change that is waiting to land alters the test that asks
  the same, or the lines of the product that decide its answer. Whatever belongs to sign-in, access between venues, payments, deposits, or what is kept about people,
  still stays.

## What went: 314 lines net, in 21 files

318 lines go and 4 come back. 20 of the files are tests; the one file of the product loses one heading and nothing that runs.

**First commit, 129 lines net: what proves nothing.** Five cases: four ask only the test's own list, the database driver or the sample data of the email preview; the
fifth sends an enquiry and waits for its mail, as a case that stays does, and counts rows under a key that can have only one. Single checks beside an exact
comparison of the same value; a tracker that nobody read; headings that say no more than the lines under them.

**Second commit, 91 lines net: what another test asks.** Addresses looked for as text in a source file, where other cases really call each of them. Two further refusals
of a stored sheet's stamp: one case here holds that a stamp that does not read refuses the sheet, and the shared types' own tests hold the rest. Two lists of words and
the eight layout styles, which the shared types' own tests hold. Two cases whose question a neighbour asks with the same answer or a stricter one.

**Third commit, 94 lines: five more ways of reaching the same event.** A reply, an enquiry opened as an event, or a deal joins the event that the enquiry already reaches, or is
refused or left without one when it reaches several. The generated suite beside these cases asks the enquiry's writer for each path and each set of events, and the
deal's writer, which reads them through the same function, for each set; it compares both with the database's own join. The commit stands alone, so that it can be
dropped alone.

## Left in, and why

Of the 61 findings 13 went whole and 11 in part, and 37 stay:

- 15 belong to the rule above: who may see or claim a plan, deposits, links that open without an account, the nightly deletion, what is blacked out in an error report.
- 8 wait, because a change that is still to land touches the code they ask about.
- 4 need lines written anew, and this step only takes away.
- 10 hold something that no other test holds: a date, the limit in an answer, the order of two steps, the level at which a mail is logged, the widths of the font. Three
  of these had been taken out and came back: a fault planted for the first was noticed by nothing else that runs without a database; the second is the only proof that
  the test's own measure of contrast can say no; the third alone asks that a step is refused when a colleague changed the booking's
  next action while it waited for the lock.

## How it was shown

- For each case or single check that goes, the one that stays is named, in a list of 30. Seven of the 30 have none: what went ran no line of the product, or stood
  beside an exact check of the same value. None of the 78 changes that are waiting to land alters the cases that stay, or the lines of the product that decide
  their answers.
- 45 small faults were put into the code, one at a time: 28 into the lines that the removed checks asked about, 17 into lines of checks that were to go and came back.
  All 28 turned a test red that stays. Of the 17 two, both in the guard of the journeys' stack, were noticed by nothing, before or after; the old tests stay there.
- A fresh reader found one fault more that only the removed cases noticed: a stored sheet with a damaged approval stamp taken for one that never had a stamp. One of the
  three cases about it is back, and notices it.
- Three more faults were put into what the tests themselves use to look: a measure that always gives the best answer, and two files read as if they were empty.
  Two cases were too thin for that after a first try; what they need is back, and all three faults are noticed.
- The same 20 test files were run before and after without a database: 925 cases before and 906 after, 181 of them waiting for one. None failed.
- The eight suites that need a database were read twice here; they run in the checks below.

## Test cases

The 20 test files that change open 666 cases before and 647 after, 19 fewer.

## Seen on the way, not changed here

- The guard of the journeys' stack compares the whole address, so it refuses its own address with `?sslmode=disable` behind it.
  No case asks that with the right password in the address, before or after this change. The list of fourteen refused addresses beside it has the same gap: none of them
  has a password, so each would be refused for that alone, whatever its name says. The list stays, and wants its passwords: a step of its own.
- The check that the nightly deletion does not start when its file is only imported (`run-cleanup.test.ts`) cannot fail: the record of the calls is wiped
  before the check reads it. `run-plan-nightly.test.ts` has the form that works.
- The head of `state-machines/booking.test.ts` says that managers and sales move bookings. The decision of 10 October 2026 took that from them, and the cases below it say so.
- "Still lets a hallkeeper read room utilisation" also passes when the address does not exist.

## Checked

On GitHub's machines, on one tree with every finished step of the clear-up and this one among them:

- The whole suite of the API, in three parts: 7,501 cases, none failed; the 107 suites that need a real PostgreSQL ran every case. The three gates with a database of their own passed too: 3,031 cases in 129 files, 72 and 44.
- Thirty more faults were put into the code there, one at a time, and asked of the suites that need a database: 29 turned a case red. The thirtieth, the planner's own time given out as the server's in the list of changes to a layout, is noticed by nobody, before this change either.
- The whole suites of the shared types (4,674 cases in 171 files) and of the web app (24,589 in 1,258), the browser cases (435 pass, 54 skip themselves there), `scripts/check.sh`, and the lint and the types of every package.
- Four tests were red there, the same four as on every such tree. One of the 205 tests of the workflows' own scripts reads every workflow file, and those machines bring one of their own, which is not in the repository. Three of `tools/xgrids-xbag` need a picture library that those machines don't have; CI does not run them.
- Everything runs again in the pull request's own CI.

## Going back

This step went up in one request with T-9982, the small findings of the API, the shared types and the checks. The request lands as one commit, so a plain revert takes both back.
This step alone comes back by applying its own commits of the branch backwards, the newest first: `df0ca91c086`, `23cd7b87cd6`, `17ff7375e2e`.
