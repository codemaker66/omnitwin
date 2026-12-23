# T-985: the Event Architect says what is so

Status: In review
Source: eight findings of the December review of the platform.

## What changed

- **A brief read by the assistant marks what it was not told.** A quote cut out of a longer number ("50 guests" from "150
  guests") no longer counts as the planner's own words, and a guest count, budget, date or time that the quoted words do
  not give is shown as assumed, with a sentence saying so. A number written in words
  ("eighty") is still taken as said; a day in words beside a year ("the twelfth of June 2027") is marked too, which asks
  only for a look.
- **"Today", for a date without a year, is the venue's own day**, not London's; London's only when the venue's zone cannot
  be read.
- **Before a planner's words are sent**, the note under the box says who reads them, what is taken out first and that
  names are not.
- **One venue's used-up allowance hides brief reading at that venue alone**, not at every venue the person has opened.
- **An operations sign-off stops being called current at the moment it runs out**, on a screen left open too; the
  panel asks the server again then and whenever the person comes back to the page. What they are writing is not touched.
- **A sign-off that is refused says why**: which date is out of range, with the cursor in it, or the server's own reason.
  When no answer came, or one it cannot read, it says it cannot tell, and that the same review sent again is recorded once. The two date fields
  offer only what the server takes.
- **Table names on the hallkeeper's sheet**: "Table 01" and "Table 1" are two tables and print as two; a number too long
  to count from, in a care note, no longer stops the sheet's PDF.

## Held by

`packages/types`: `event-brief-draft.test.ts`, `sheet-brief.test.ts`. `packages/api`: `event-brief-drafts-route.test.ts`.
`packages/web`: `EventArchitectOpsReviewPanel.test.tsx`, `EventArchitectOpsReviewPanel.lost-answer.test.tsx`
(through the app's own client) and `use-event-brief-reader-available.test.ts` (all new),
`EventArchitectPage.test.tsx`.

## Not in this change

- Three findings about the room captures page, a page that draws in 3D: built, and kept for the next change that takes the
  graphics check.
- The note names the one company configured today; if another reads briefs one day, the note must follow it.

## Checked

- Hosted run 51056911793 (this change joined with master db5adf990): 16 of the changed files' cases failed on the code before it and all 193 pass
  on it; the screen's 40 five times over beside three busy processes; 22 planted faults, all caught; the API's, the web app's and
  the types' whole suites, typecheck and lint passed.
