# T-1055, second part: page tests that look too early, and one reader of a colour

- Status: in review, in the pull request that adds this file. The first part is
  [its own file](T-1055-tests-that-fail-with-nothing-wrong.md).
- Impact: 3. Effort: half a day. Dependencies: none. Small changes to three staff pages; no migration.
- Source: the owner's request of 24 December 2026 to find and mend the causes of every flaky check, and three findings from the
  same day: six page cases that go red when the machine is busy, a daily check of the live site that now and then called a
  readable button unreadable (both the release lead's), and one red case in the checks of a change that had not touched its page.

## What was wrong

1. **Page tests that looked before the page had caught up.** React draws first and runs its effects a moment later. On a quiet
   machine that moment is too short to notice; on a busy one a test that looks at the focus, at a scroll or at a blocked way
   back straight after the drawing finds the page as it was.
2. **One of the six was the page's own fault.** On the Enquiries desk a list asked for before a decision, and answered just as
   the decision was drawn, put the older status back on the row until the next read. A person could see their "Approved" turn
   back into "New".
3. **Two staff pages could lose the keyboard after a very quick press.** "Retry asset registry" on the asset registry, and
   "Retry" and "Re-read ledgers" on the capture intake, note that the coming answer belongs to a press, so that the keyboard can
   go to what arrives. The effect that reads the note ran after the drawing. A press between the two had its note taken by the
   answer before it, and the keyboard stayed on the page's heading. A person is hardly that quick; a test on a busy machine is.
4. **The browser checks read colours in four ways, and none knew them all.** A browser gives a `color-mix(in srgb, …)` as
   `color(srgb …)`. The contrast check passed that over and measured the paper behind the button instead. That happened when
   the pointer lay on a button whose hover colour is such a mix.

## What changes

1. Four test files wait for the thing they ask about: `GuestListPage`, `RotaView`, `InventoryNavigationGuard` and
   `EnquiriesKeptWork`.
2. `EnquiriesView.tsx`: a row from a read is put aside when the desk already holds a later version of the same enquiry, by the
   server's own time of its last change. A new case puts the two in that order on purpose.
3. `TradesHallAssetStatusPage.tsx` and `CaptureIntakePage.tsx`: the keyboard moves with the drawing itself, so no press can come
   in between. Three new cases press in the very moment the button is drawn.
4. One reader of a colour, `src/test/in-page-colour.ts`, for every browser check that measures contrast. It reads what Chromium
   gives for a plain colour and for a mix in srgb, oklab or oklch. A colour it does not know stops the check and is named, in a
   gradient too, where whatever is no length counts as a colour. `e2e/support/in-page.ts` sends it into the page.

## How they were found

- The logs of the last runs, read raw: which case went red, and whether the change under test could reach its page.
- Every page test on a pretended busy machine, where the page's effects come late every time. What is red there and green
  without the pretence looks too early, or finds a page that does.
- A search of the source for every note that a press leaves and an effect takes away: 40 places, read one by one.

## Checked

- 24 December, on GitHub's runners (run 51658936010), on the default branch at ce5f74cd5:
  - The 143 browser cases that measure contrast, all passed.
  - The three pages' own mends, taken out one at a time: each new case fails without its mend and passes with it. On Enquiries the
    desk then says "In review" where the person had pressed "Approved".
  - Types, and the 40 cases of the colour reader and of the check's own controls.
- Every page test once on the pretended busy machine: 11,092 cases in 513 files. The cases mended here are green there. Seventeen
  others, in eleven files, are red there and green three times over without the pretence. None of them has failed in CI in
  December. They are the next part of this task.
