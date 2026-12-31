# T-881: closing Event details no longer throws away what was typed

- Status: done. [#636](https://github.com/codemaker66/omnitwin/pull/636) merged on 16 December 2026 (master ff4d8b1d5) and is live on production, where a read-only check passed on 19 December 2026 (below).
- Impact: 4. Effort: 1 day. Dependencies: T-817.
- Source: found in the T-817 pass, 9 December 2026, by reading the code; seen in a real browser on 16 December.

## What changes

Event details is the sheet of instructions for the hallkeeper: special instructions, the day-of contact, access, dietary and allergy notes, the door schedule. Closing it with Close, the cross or Escape threw away everything typed since the last save, without a word. Only a click beside the sheet was refused.

With something not saved, those three now ask, in the sheet's own footer: Save and close, which comes first and has the keyboard, Keep editing, or Discard changes. Escape, or going on with the words, answers Keep editing. With nothing unsaved they close at once, as before.

- The middle of the sheet scrolls, between a header and a footer that stay in view; in a window under about 500 pixels tall the whole sheet scrolls, as it did. What the footer asks, and why a save was refused, are said where the person is; a refusal used to be said at the top of the sheet, out of sight of whoever had pressed Save at the bottom.
- A day-of contact with something typed in it and no name cannot be saved. It did not count as unsaved either. It does now, and the question says what is missing and offers no save.
- A close asked for while a save is on its way waits for the answer. Landed, the sheet closes, unless something typed before the close was asked for is not in that save, which is asked about; refused, it stays and says why. Going on with the sheet calls the close off. A click beside the sheet waits for a save too.
- Every save from this sheet is given up on after fifteen seconds with no answer, so a dead connection cannot hold the sheet. It had no limit. The sheet then says that it may not be saved, because a server that has the request may still store it. Only the layout's own request is called off, and only while the sheet is in the page: once the page has taken it down, the request is left to land.
- The browser asks before a reload or a closed tab takes typed changes with it.
- "Unsaved" means something a save would write. A remembered allergy note typed back as it stands, and ticked, was saved and still counted as unsaved.
- A save that lands after the sheet has been filled afresh from an older read no longer marks that older copy as an edit, which the question would then offer to save over the newer words. Nor does it call that copy, or the next layout's sheet, saved.

## Checked

- At `cd87d7b8c`, which is master `dd8a45d29` with this change, on GitHub's hosted Linux runners:
  - The cases that pin the change: `EventDetailsPanel.closing.test.tsx` (34 cases), 9 more in `EventDetailsPanel.remember.test.tsx` and two changed in `EventDetailsPanel.action-log.test.tsx`. 39 of them fail on master's sheet. Of the 6 that pass there too, five hold that the sheet does not ask when there is nothing to ask about, and one that a save is left to land once the page has taken the sheet down, as master left it.
  - The ten test files nearest the change, 153 cases, none failing. Every web test file that mentions the sheet, its focus and Escape handling or the planner's page: 56 files, 1,223 cases, none failing. 7 more are skipped by their own rule: checks of a finished build, which run only where one has just been made.
  - Lint on the changed files and the web typecheck: clean.
  - 48 copies of the changed code, each with one decision removed or inverted, against the three test files that pin the change, after a control run with none (74 cases, all passing). All 48 were caught.
  - The three test files run twenty times over, beside four busy processes: no failure. One case had failed once in an earlier run. A press of Close just after a refusal was shown could be undone by the sheet's own tidying up; the two now happen in one step, and a case forces that moment.
- In a browser (Playwright's Chromium, on the same runners), on the development server, against a stand-in API, at 1366 by 641 with a mouse and at 393 by 852 and 320 by 568 by touch, with the same result at all three. Words typed and the sheet closed each of the three ways: it asks, the question is wholly in the window and the words stay. Enter saves and closes, and the stand-in holds the words. A save the stand-in refuses leaves the sheet open, with the reason in the window. A close during a held save waits, and closes when it lands. The words typed at the top of the sheet stay in view beside the question, and once Keep editing or Escape has answered it. In a window of 683 by 320, what 1366 by 641 comes to at 200% zoom, the first answer is in view with the keyboard on it. A reload with words not saved is asked about by the browser.
  - The same on master at 1366 by 641: the sheet closes at once each way, and opened again the words are gone.
- Not checked: a real screen reader; Safari and Firefox; a phone with its keyboard up.

## 19 December 2026: merged, and checked live

- Live on production, 19 December 2026, 15:40 UTC, read-only. The check ran in Playwright's Chromium on a GitHub-hosted runner, drawing in software, at 1366 by 641 with a mouse, from an instrument branch that is never merged. The draft the planner makes on opening was answered inside the browser by a stand-in, and so was everything the planner then read or saved of that draft. Any other write to the API would have been refused there. One write was tried in all, the draft itself.
- The sheet is offered only on a layout that is someone's own, and the check signs nobody in. So once the planner had made its draft, the stand-in was answered as an owner's saved layout and the planner was opened on it again. The sheet and its closing are the live site's own.
- With words typed in the first box, Close, the cross and Escape each asked "Save before closing?", with Save and close, Keep editing and Discard changes, and the words stayed. Keep editing left the sheet open with the words each time. Discard changes then closed it. Nothing was sent to save the event's details. Ten checks of ten.
- The control: the same presses against a build of master from before the fix (6a6eab0d5, 14 December) fail, as they must. The sheet closed at once each of the three ways, and opened again the words were gone. Against a build of the deployed commit they pass.
- The web's newest production deployment at the check was 7edffc10f's (18 December 2026, 21:46 UTC), and the page's entry script was `/assets/index-BU4XmVCm.js`.
- Not checked live: a signed-in owner's own layout (the stand-in stood for one), a save from the sheet, a phone.

## Open

- The browser's Back, a phone's back gesture and following a link leave the planner with the sheet open, and what was typed went without a question. That is asked about by T-886, in review: [its record](T-886-event-details-leaving-asks.md).
- If the sheet is put away, or another layout opened, while a save is still out, and this one is then opened again, it can show the words from before that save until the next opening, as before. It no longer offers to save them over the newer ones, nor calls them saved. Someone who edits that older copy and saves wrote the older words back; since T-935 a save writes only what that person changed.
- A save given up on, but stored by the server all the same, leaves no entry in the layout's change history unless the person saves again.
- Signing out, a failed access check or another account signing in clears what was typed without a question, as before (mended since by T-1124).
- A section added and left empty (dietary, accessibility, the door schedule) is still saved as an empty section, so closing over one asks. T-1016 answers this.
- Two people saving different parts of the sheet overwrote each other, because a save replaced the whole of the instructions. T-935 answers this.
