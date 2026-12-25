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

- Hosted run 51839877760, on master with this change: the page tests that reach the changed files, 590 in 35 files; `scripts/check.sh` with
  537 related tests; and six files of browser cases in the way CI runs them, 101 of 101 with no second try.
- Each new test fails without its part of the change: sixteen faults planted one at a time (silent after a failed question, asking only
  once, silent while the answer takes long, deaf to the returning connection, asking out of view, going on after it was told, taking the
  answer about another layout, and nine more), each caught by the case that names it. In the browser, the sheet as it was fails the
  extended case of the rejected sheet, and paper that doubts an approved sheet fails the one of the approval stamp.
- Every state looked at on a phone, on a desk and on paper (hosted run 51845663923): not known, rejected, not the approved sheet, and the
  first moments, in which the page says nothing yet. The band stands above the work, and nothing is wider than the screen. A question
  that is never answered was called not known after 4.4 seconds on the desk and 4.8 on the phone, counted from when the sheet stood there.
- On the whole product, with the real API and a database made for the run (hosted run 51850031896), on a desk and on a phone: layouts were
  sent, rejected and approved through the API, and the hallkeeper opened their sheets. Draft; rejected; not known, with the question cut
  off; rejected again, once the line was back; not the approved sheet, when the venue approved it meanwhile; and the approval's stamp when
  the sheet was loaded again. Each of six people may ask where a layout stands exactly when they may open its sheet.

## Left as it is

- Whether the rows of a rejected sheet may still be ticked is the owner's open question (Q-E3). They can, as before.
- The mark that tells a newer version from this one (`SheetStandingMark.tsx`) asks by itself and is unchanged. When the venue approves a
  layout while its sheet stands open, the mark and the band both say "Not the approved sheet", one above the other. One is enough:
  T-1080, which works on the same page, lets the mark speak alone.
