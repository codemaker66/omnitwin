# T-1186: small findings in the API, the shared types and the checks

- Status: In review, in the pull request that adds this file.
- Impact: 1. Effort: small. Dependencies: none. The site, the API's answers and what is stored stay the same. No migration,
  no setting.
- Source: 96 small findings of the reading of the whole code from 24 to 26 December 2026, in 136 files: the API's source, the shared types with their tests, `.github`, the
  tools and what is left of the old scan package. The owner said yes to the clear-up on 28 December 2026.
- Before, a case went only when nobody was changing its file. Now a single case may go when no change that is waiting to land alters the test that asks the same, and
  that test would still send the same request and await the same answer once each of them has landed.

## What went: 1,283 lines net, in 52 files

1,347 lines go and 64 come back.

**First commit, 514 lines net: comments, one type and tests.** Banners that repeat the line under them, comments about what is gone, a type without a reader. Of the tests: cases
that ask the schema library or a constant against itself; cases whose question another case asks as strictly; and sixteen cases that send a good request to a
route on a pretended database and only see that it gets past its schema. Such requests go to a real PostgreSQL in suites that CI requires, and there the answer is asked for; for one of the sixteen, a picture, a neighbouring case sends a real one.

**Second commit, 44 lines net: code without a caller, with the cases that only called it.**

- A fourth tone of the callout in mails that no mail uses, and a way to read a counter that nobody took.
- The second name of each room in the list of the scanned rooms, always the same as the first.
- In the scanner's own file reader: the rule that told a fisheye from a flat picture by the brightness of its corners.

**Third commit, 736 lines net: work that was thrown away.**

- Sending a layout to the venue worked out five parts of a sheet (its list of furniture, what the equipment asks for, the access notes, the diets and the doors) and threw them away. The caller read
  only the hash of the layout. The sheet itself is made elsewhere, by the code that made it before. The hash is worked out by the same lines, and its values stand written down in
  the tests as they were.
- One case looked at one of those parts, what the equipment asks for, for a piece in the Robert Adam Room, and was the only one that called the reader behind the hash itself.
  It now asks the hash: it has a version made, and the hash that is stored must be the one worked out from the piece's name and kind, where it stands, the room's size and the floor plan.
- T-1154 (#893, live since 30 December 2026) brought a case that asked another of these parts, the list of furniture, for the white cloth that staff chose for a table ("is a white one where white was chosen, and not the rule's black one").
  The sheet takes that list from its maker (`manifest-generator-v2.ts`), and `manifest-generator-v2.test.ts` asks the cloth, the totals and the words at the table there. The case goes with the part that nobody read.
  Sixteen faults were put into the maker and into the reader of what a table is dressed with, one at a time: this case noticed 13. The maker's cases noticed 14 of the 16, 12 of those 13 among them; the thirteenth was that the totals no longer stood in the order of their names.
  So the maker's case on the totals asks more now: the names in their order, and that the numbers add up over two parts of the room; the second neither test file asked before. With it the maker's cases notice all 16, and three more faults in the totals.
  The record of T-1154 named the file of the case that goes as the place where the cloth is asked for a sheet that is sent to the venue. It names `hallkeeper-long-notes-postgres.test.ts` now, which asks that of a sheet sent
  over a real database.
- A supplier's pack read three fields, one of them from a table of its own, that nobody looked at. Two more that it reads of the supplier stay, though nobody looks at them either: a change that is still to land writes a third beside them.
- The comments beside the cuts say what is so now.

**Fourth commit: one test more.** An answer of the room timeline whose `to` differs from its range was refused by a case; the same rule for `from` was asked by none.

## Left in, and why

Of the 96 findings 28 went whole and 6 in part, 2 had gone before, 7 wait and 47 stay. The last 6 lie in the old scan package or ask about the event layouts page; the owner decided on 1 January 2027 that
both go whole, so other steps take them out. Among those that wait or stay:

- what belongs to people's data, sign-in or access between venues keeps its code, for one the three old addresses of a client's own record (385 lines);
- guards that meet a stored thing, a client's answer or a page of another version;
- cuts that would need as many new lines as they take out;
- comments that say why something is as it is;
- the gate of the graphics card itself, where two lines would owe a run on the card;
- `GET /venues/:venueId/pricing/:id/history`, which no page calls: it has an access check of its own;
- the ones that wait: a change that is still to land touches the same lines, the schema that the case asks, or two test files that another step changes. One of them is the line of words that
  `visitor-plan-pdf.ts` hands on for its test: T-1128, still to land, leaves that line as the only one that uses the name it imports, and the types check refuses an import that nothing uses.

## How it was shown

- Each name was looked for in the whole repository: code, strings, tests, tools, workflows, notes and the new planner's folder. Dated papers still name some.
- 63 small faults were put, one at a time, into lines that a removed check asked about or that stand beside a cut; two of them were tried in more than one way. 60 turned a case red that stays. Of the other three, one is noticed by the API's own test of the same
  thing, and one changes nothing, because the list is written in that order already. The third is a gap that was there before and that no removed check covered: no test asks that a supplier's pack refuses a supplier of another venue. The rule itself stands.
- On a hosted machine with a fresh PostgreSQL, 29 were put into the lines behind the suites with a database, a few of them for the second time: 28 turned a case red that stays, and one is that same gap.
- For the sixteen good requests the address was made to refuse that very request: a case that stays turned red each time. For each of them it was also made to turn away the person who asks: red too.
- The 25 test files that change, which all stay, and 62 beside them, which use a changed file, hold what went or were asked by one of these faults, ran green, those with a database on a throwaway PostgreSQL.
- None of the 96 changes that are waiting to land alters a case that holds what went, or the rule of who may send it; and none uses a name that goes. 30 of them add fields to such a request: 20 to a proposal's version, five to the venue's reply to a client and six to a guest's enquiry (one of them to two of these).
  Every new field may be left out, and the cases that stay leave it out, so there too they send the old request and await 200 or 201. Some also change what such an address does once the request is through.

## Test cases

The 25 test files that change hold 903 written cases before and 828 after. 78 titles go, 3 are new: two cases that stay got another title, because they ask more or something else beside it,
and one case is new.

## Seen on the way, not changed here

- The mail that tells the hallkeeper about a sheet says that it holds "technical requirements". No sheet shows them, before this change or after it.
- The catalogue says for each piece what equipment it asks for (`equipmentTags`). With the thrown-away list its last reader in the product has gone; one test of the web app still reads it.
- No test asks that a supplier's pack refuses a supplier of another venue. The rule itself stands.

## Checked

On GitHub's machines, on one tree with every finished step of the clear-up and this one among them:

- The whole suite of the API, in three parts: 7,503 cases, none failed; the 107 suites that need a real PostgreSQL ran every case. The three gates with a database of their own passed too: 3,032 cases in 129 files, 72 and 44.
- Twenty-nine faults were put into the code there, one at a time, and asked of the suites that need a database: 28 turned a case red. The other is noticed by nobody, before this change either.
- The whole suites of the shared types (4,676 cases in 171 files), of the old scan package (479 in 37), of the small app that looks at a scan's files (215 in 14) and of the web app (24,823 in 1,265), and the browser cases (438 pass, 54 skip themselves there).
- `scripts/check.sh`, and the lint and the types of every package. The small app was built and started.
- Beyond the faults put in by hand, a program broke the product's code behind the old test files in one place after the other, in memory, noted each place where an old file turned red, and asked the files that stay about the same break. Where they had not noticed it there, the mistake was put into the real code (194 times in the last rounds, and each time the run turned red) or, for a few, the case that holds it was named by reading. Noticed by the old files alone are only twenty mistakes in the furniture catalogue's lists of equipment, which nothing read but the work that commit 3 takes out.
- Four tests were red there, the same four as on every such tree. One of the 205 tests of the workflows' own scripts reads every workflow file, and those machines bring one of their own, which is not in the repository. Three of `tools/xgrids-xbag` need a picture library that those machines don't have; CI does not run them.
- Everything runs again in the pull request's own CI.

## Going back

This step went up in one request with T-1185, the tests of the API that prove nothing or that another test asks. The request lands as one commit, so a plain revert takes both back.
This step alone comes back by applying its own commits of the branch backwards, the newest first: `8f9de632368`, `6119bbf72e6`, `0f6a8b220c5`, `77900b881d5`.
