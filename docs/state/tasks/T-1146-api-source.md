# T-1146: the API's source, what nothing uses

- Status: Done, in #881. Live since 30 December 2026, 10:15 UTC.
- Impact: 1. Effort: small. Dependencies: none. What the site does stays the same. One answer of the API differs, and no page asks for it: an upload
  request that carries a checksum is answered without checking or keeping it. No address of the API closes, no table, no migration, no job of the night, no setting.
- Source: the reading of the whole code from 24 to 26 December 2026, and the owner's yes of 28 December to taking out, in small steps, what nothing uses.

## What went: 788 lines net, in 68 files

One of them is a whole test file. The rest are parts of files.

| What | Net lines |
| --- | --- |
| Comments and banners that only repeat the code or were no longer true, second names of types, settings of the tests that stood twice | 89 |
| Code that nothing calls: four money functions, the lists of next steps of a review and of an enquiry, a filter of who is viewing a review, a getter, a counter, three text styles, with the cases that were about them alone | 422 |
| Functions that only called another, options nobody sets, answers nobody reads, second names and second copies | 114 |
| Checks that ask again what an earlier line has settled: the form of a new short code, three of the inventory's reading of an event | 27 |
| Four ways of rounding money that nothing used, less a case on plain fractions that its test had lacked | 24 |
| A query for accessories whose answer was left out of the result | 35 |
| Two events that nothing sends, with their listeners | 52 |
| The search for prebuilt scan trees in the script that publishes scan tiles | 26 |
| A checksum that an upload request could carry and no page sends | 3 |
| Less two checks that come (next section) | -4 |

## Two checks put back

A machine broke the code that stays, place by place, and asked which breaks only a case taken out by T-1132 had noticed. One was left:

- a piece that stands up to a millimetre outside a room's first wall counts as in the room (`placement-containment.test.ts`). The cases that stay asked the
  other walls. The record of T-1132 had said that this file holds all the points; it is put right here.

A second was seen beside it: this step gives each direction of a proposal's drawing its own line where one helper served both, and the lower limit across the room
was only asked through the other direction. A piece past the left wall stands at the wall (`proposal-layout-snapshot.test.ts`). Five faults planted one at a time each
turn one of the two cases red.

## Decisions worth knowing

- **Prices are rounded as before**, half to even. The three lines that decide, the guard for a value that is no number and the step that puts a hidden
  half penny back on the half are unchanged. The old and the new file gave the same answer in 10,080,052 comparisons on made-up amounts.
- **A stored hallkeeper's sheet is not touched.** The accessories in a sheet come from another reader. The query that went only fed the number that tells
  whether a layout changed, and that number has never counted accessories.
- **Where one rule stood twice, one copy stays**: the count of an invariant in `event-binding.ts`, the stamp of a changed person or organisation in
  `people-records.ts`. The route for a proposed window takes its refusal and its actor from `routes/conversations.ts` now; other routes still have their own
  copies of those lines.
- **The column `files.sha256` stays**, and is empty for a new upload as it is today.

## What stays, of 93 findings

48 are done, four of them in part. 14 wait for an answer of the owner's. 31 stay, most of them for one of these reasons:

- they belong to access, a limit, erasure, retention, a transaction's last guard or a job of the night;
- they are part of a script that somebody runs by hand on the live database, or of the gate before a deploy;
- today's page needs them: the summary of the evidence must go on giving `staleEvents`;
- an honest mend needs new lines;
- nothing else could be named that holds the same. So the tests that read two applied migrations as text stay: no check in CI compares these two with what was
  released.

## How it was shown that nothing uses them

- Every name was searched for in the whole tree: code, tests, tools, workflows and papers.
- For each check that went, the line that settles the same thing before it was read, for each caller.
- A case or a line of one went only when it asked for something that went, or, for two phrases about public dates, when another test holds the same words
  (`packages/types/src/__tests__/public-day-status.test.ts`).
- For the two rows that cross the line between page and server: the one function in the web app that sends uploads sends five fields and has never
  sent the checksum, and a field that the API does not know is passed over, not refused.

## Checked

On hosted Linux machines, on a state that held this step, the small one after it (the first part of T-1148) and the steps of the clear-up that were ready before
it (T-1132 parts A to D, T-1135 to T-1139, T-1141 and T-1142):

- The whole suite of the API, in three parts: 7,555 cases, none failed. The 107 suites that need a real PostgreSQL ran every case. So did the three gates with a
  database of their own: the platform's 3,038 cases in 129 files, the 72 of the event access and the 44 of the integration suite.
- The types and the lint of every package, and the whole suites of the shared types (4,757 cases), of the small app that looks at a scan's files (216), of the credit
  runner (232; six more are left out on those machines), and of the tools `xgrids-lcc2` (73), `twin-forge` (40) and `capture-factory` (10).
- `scripts/check.sh`: in the API 235 files with 4,167 cases passed (the ones that need a database are left out there), in the web app 769 files with 17,442.
- One of the 203 tests of the workflows' own scripts was red there: it reads every workflow file, and those machines bring one of their own, which is not in the
  repository.
- The last commit, four lines in two test files, came after that run. The two files were run by themselves: 35 cases, all pass.

To see a file again: `git show 0e673c0af27c005383ecb3abd6c4ff4eaa21e67b:<path>`.
