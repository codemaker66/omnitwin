# T-1092: a setup sheet never keeps silent about an approval it could not read

- Status: in review, in the pull request that adds this file.
- Impact: 4. Effort: hours. Dependencies: none. The web app alone; no migration, nothing new is kept.
- Source: the reading of every page for T-1075 (25 December 2026): what does each page show when one of its readings fails?

## What was wrong

A setup sheet says where its layout stands in the venue's review: "Rejected. Do not prepare the room from this sheet.", "Awaiting
approval", "Changes requested". That is a question of its own to the server. When it failed, on a lost signal or a server that did not
answer, the sheet showed nothing in that place, on the screen and on paper, and never asked again. A sheet with nothing against it looks
like one that may be set up from. So a rejected layout could be prepared, by somebody whose phone had lost its signal for a second.

The code took a failed question for one of two harmless things: a layout from before the review workflow, or a reader who may not know.
Neither exists. Every layout has an answer, and whoever may open its sheet may read it (`packages/api/src/routes/configuration-reviews.ts`,
the available transitions, and `routes/hallkeeper-sheet.ts` ask the same access rule).

## What changes

- **On the screen** a sheet that carries no approval says "Approval not known" when the question has failed or has taken five seconds: the
  page cannot tell yet, keeps asking, and the duty manager is the one to ask until it can. It asks again every half minute while the
  sheet is in view, at once when the connection is back or the page is shown again, and stops when it has been told. A rejection that
  comes after that is read out by a screen reader.
- **On paper** such a sheet always has its box. Paper cannot catch up, so a copy printed before the answer is there says that approval was
  not known when it was printed.
- **A sheet from before an approval** no longer passes for the approved one: when the server says approved but the sheet carries no
  approval, it says "Not the approved sheet" and to load it again. The box used to call that sheet the source of truth.
- An approved sheet keeps its own stamp, whatever becomes of the question.

## Held by

- `components/hallkeeper/__tests__/useSheetReviewStatus.test.tsx`: silent for the first moments; not known after a failure and after five
  seconds; asked again every half minute, on a returning connection and on coming back into view, and not while hidden; told once, it
  stops; another sheet starts afresh.
- `ApprovalBand.test.tsx` and `HallkeeperStatusBanner.test.tsx`: the words on the screen and on paper for every answer and for none.
- `e2e/hallkeeper.spec.ts`: both cases that open a sheet, extended under their old titles: the question refused once, then answered.

## Checked

- @HOSTED@
- Each new test fails without its part of the change: @FAULTS@

## Left as it is

- Whether the rows of a rejected sheet may still be ticked is the owner's open question (Q-E3). They can, as before.
- The mark that tells a newer version from this one (`SheetStandingMark.tsx`) asks by itself and is unchanged.
