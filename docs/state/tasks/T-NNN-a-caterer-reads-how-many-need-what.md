# T-NNN: a caterer's page says how many guests need what

- Status: In progress
- No database change.
- Impact: 4. Effort: one day. Dependencies: T-1107 (the caterer's page), and the venue's yes to its privacy page's words.
- Source: the owner's answer of 30 December 2026: "Yes, numbers only: '6 vegetarian, 2 no nuts', never who they are."

## What went wrong

A caterer read how many guests come and when they eat. Of the guests' needs their page said only that there are some, and
to ask for the numbers before ordering. The numbers stand on the approved plan, so somebody read them out over the
telephone, and nobody was told when they changed.

## What changes

- **The line "Dietary needs" gives the numbers**: "6 vegetarian · 2 vegan · 2 no nuts", under how many guests come and when
  they eat. They are the plan's six counts, from the approved plan that the pass is made from.
- **Nobody is named and nothing is quoted.** Not a guest's name, not a chair, not a word of a note. Where the plan has
  written notes besides, the line says that there are some and to ask the office. The API asks the database whether there
  are any, and never fetches one.
- **Only the kitchen's part brings it**, whichever way that part came to be on the plan. A florist's, a band's or a
  photographer's pass has no such line.
- **What nobody has recorded is said to be so**: "No dietary needs are recorded in this plan. Ask the venue whether there
  are any." A count of nought is left out, because it does not say that nobody needs it.
- **Needs are not people.** They are never added up, and beside more than one of them stands "One guest can be in more than
  one of these."
- **The office reads the line before it makes the pass**, as the pass will say it. Where a need is counted for more guests
  than the event has, the sheet says so. The pass gives the number as the plan has it.
- **When the plan's numbers change, both sides are told** as for the other lines: what the pass says and what stands now,
  also where the needs have gone. A pass made before this change says that there are needs, and to ask; it keeps its words,
  and both sides read that the plan has numbers now.
- **When the plan forgets its notes, so does every pass made from it.** The same nightly run that removes the notes takes
  the sentence about them off the passes, replaced and withdrawn ones too.

## What it does on the first day

- A new pass with a catering part gives the numbers. A pass that is already out changes nothing of what it says.
- An office page left open from before this change makes passes as it did, without the numbers.

## Left as it is

- The six counts stay with the plan, its sheets and the pass for good, as they did on the plan and its sheets. The
  supplier's link stops thirty days after the event at the latest.
- A note that is worded otherwise, with the same numbers, moves no line: the page cannot say so without a hint at the note.
- The numbers are not in the message that staff send. They stand on the page alone.

## Checks

- `supplier-dietary-line.test.ts`, `supplier-coordination.test.ts` (shared types): the words, the order, what is left out,
  and that only a page that asked is answered with more.
- `supplier-pass-lines.test.ts`: the marks, and what is a change.
- `supplier-pass-scope-postgres.test.ts`, on PostgreSQL: that the line is on a caterer's pass and on no other; that no word
  of the plan is in any answer, on any pass or in the audit log; which plan the numbers come from; what both sides are told.
- `dietary-retention-postgres.test.ts`, `people-erasure-postgres.test.ts`, on PostgreSQL: what a pass loses with the plan's
  notes, and that an erasure leaves it as it was.
- `IssuePassSheet.test.tsx`, `SupplierPassesSection.test.tsx`, `SupplierPortalPage.test.tsx`, `supplier-pass-words.test.ts`,
  `api/__tests__/supplier-coordination.test.ts`: the sheet, the office's list and the caterer's page.
