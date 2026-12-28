# T-1120: the setup sheet and the visitor's plan leave nothing out

- Status: Done, in #853. Live on 28 December 2026: at 15:17 UTC the API named the merged commit and answered that it was ready.
- Impact: 4. Effort: small. Dependencies: none. No migration, no setting and no new route.
- Source: the reading of the whole code from 24 to 26 December 2026. Each was seen happen on the code of 26 December before it was mended.

## What was wrong, and what changes

**Two equal dance floors read as one.** Two floors of 5 × 5 panels in one part of the room gave one row that said "Laid as one floor". The page
and the PDF say each of a row's words once, so two floors with the same words were said once; two floors joined with the planner's Group button were
counted as one of 10 × 5. A floor is now the panels that lie side against side, whoever grouped them. With more than one, each has its number from the
left of the plan: "Dance floor 1 of 2 (5 × 5 panels, 4.55 × 4.55 m), Dance floor 2 of 2 (…)". A panel by itself beside a floor is said to be laid singly.
One floor alone reads as before. The rows, their counts and the keys that ticks are kept under have not changed.

**A time on another day showed only its hour.** For a Saturday event, Friday's deadline read "Structure 18:00" on the hallkeeper's page, and a
door locked at half past midnight read "00:30 lock" under the event's day. The page now uses the rule that "Keep in view" beside it already had,
and the PDF: "Structure Fri 2 Oct, 18:00". A time on the event's day keeps its hour alone. With no booking nobody knows the event's day, so
every deadline and door time has its date.

**On a visitor's printed plan the stage could cover what stands on it.** The pieces were painted in the order of their ids, each with a solid
fill, so a lectern, a table's chairs or a part of the table could be gone. Staging and floor panels are now painted first, as on the
hallkeeper's own sheet.

## Left as it is, and known

- An approved sheet is served from its frozen copy, words included. One that was approved with the old words keeps them until the layout is
  changed and approved again.
- Only staging and floor panels are painted first. A laptop on a table, or a platform on a larger piece of staging, can still be hidden on the
  visitor's plan, by the order of their ids; the hallkeeper's sheet has the same rule.
- Two floors that were joined with the Group button still share one row, filed where the middle of the group is, because the crew's ticks are kept under
  the row's key. A floor that is no rectangle is given without a size. A slanted floor by itself says only that it is laid as one floor; numbered, it gives its
  panels.
- A floor whose panels are filed in several parts of the room repeats the whole floor's words on each row of the page. The counts are right, and the PDF
  joins the rows.
- With no booking, the big "Ready by" at the head of the sheet still gives its hour alone, on the page and in the PDF, and so do the hours beside "Setup, in
  order" in the PDF.

## Checks

- 16 new cases. Without the mend 15 of them are red; the last one holds what must stay as it was. A seventeenth, for T-1119's email: an event that was called
  off while its booking still stands gives no day.
- 15 layouts made in the planner give the same rows, keys, counts and fingerprints as before. Three example sheets with a booking, 12 pages of PDF, are the
  same to the pixel.
- Looked at: the finished PDFs, before and after, and the hallkeeper's page on a phone's and a computer's width.
- On hosted Linux machines, in their first form and joined with the other mends of the same reading: `scripts/check.sh`, the platform database gate, the 107
  test files that ask for a database of their own, every browser case and every page test. All green. The rule for grouped floors and the PDF's dates
  came after that; the pull request's own run holds them.
- A second reader read and ran the first form, and read this one before it went live.
- Not tried: a real phone, a real printer.
