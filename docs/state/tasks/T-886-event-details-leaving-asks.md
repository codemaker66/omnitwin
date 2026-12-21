# T-886: leaving the planner with Event details unsaved asks first

- Status: in-progress. In review.
- Impact: 4. Effort: 2 days. Dependencies: T-817, T-881.
- Source: found in the T-817 pass, named under Open in T-881's record, and read from the source on 19 December 2026.

## What changes

Closing Event details with something unsaved asks first (T-881). Leaving the planner did not: the browser's Back, a phone's back gesture and a link to another page took the planner, and the sheet with what was typed in it, without a word.

Leaving now asks the sheet's own question, in its own words ("Save before leaving?", "Save and leave", "Leave without saving?"), and the move waits for the answer. Saved or discarded, the person goes where they were going; Keep editing, Escape or typing on, they stay.

- `EventDetailsLeavingGuard.tsx` holds a move with the router's `useBlocker`, only under the application's own (data) router, as the inventory page's guard does. It holds only the person's own way out: not a replace, and not a move that keeps the path (the planner's own moves, and the timeline dock's changes to the address's query).
- It does not judge for itself when it is safe to go: a held move goes on only once the sheet has closed. The sheet's own closing, which waits for a save to its end, decides when that is. A question that ends with the sheet still open (Keep editing, a refused save, typing on, a refusal of the remembered allergy note's step) means the person stays.
- A save in flight, and the note's step after the layout has landed, are held too, and said in the leaving's words ("Leaving once this is saved."). Close, the cross and Escape pressed over that wait keep it a leaving; Escape means staying, and the save goes on.
- The focus trap that keeps Tab inside the sheet follows the sheet: it was kept for a sheet that a preview had put away, and could not reach the question that brings it back.
- A room timeline preview puts the sheet out of sight and keeps its words: a move held then brings the sheet back for the question, and puts it away again if the person stays. Nothing is saved while a preview shows, so the question then offers no saving ("Leave without saving?", with the reason, Keep editing and Discard changes).
- Each move the router holds is answered at most once, by the identity of the hold, and never when the router holds it no more. If another move lets go of it (the dock rewriting the address), the question that stands turns into the one about closing.
- A remembered allergy note the sheet filled in by itself is not asked about; an edit that puts the sheet back as it was saved, while the question stands, keeps the person on the page.
- `EventDetailsPanel.tsx` changes in eight small hunks and `EventDetailsCloseQuestion.tsx` takes a `leaving` form of its words. Nothing in the load, the save, the API calls or what the sheet sends changes.

## Checked

- At `42bc04582`, which is this change on master `22b7a66d6`, on GitHub's hosted Linux runners, on 21 December 2026:
  - 27 of the 33 cases in the new file fail on master's sheet. With it, the sheet's test files and those nearest them: 471 cases in 26 files, none failing. Every web test file that mentions the sheet, its focus and Escape handling, the planner's page or a router: 1,882 cases in 73 files, none failing.
  - Lint on the changed files and the web typecheck: clean. The new file, twenty times over beside four busy processes: no failure.
  - 44 copies of the changed code, each with one decision removed or inverted, after a control run with none (98 cases, all passing). All 44 were caught.
  - In a browser (Playwright's Chromium, on the development server, against a stand-in API) at 1366 by 641, with a mouse, 393 by 852, by touch and 320 by 568, by touch: words typed and not saved, Back asks "Save before leaving?" with the question wholly in the window and the keyboard on Save and leave. Keep editing stays with the words, and the next Back asks again. Discard changes goes, and saves nothing. Save and leave saves, then goes: the stand-in holds the words. With nothing typed Back goes at once. The same on master at 1366 by 641, with a mouse and 393 by 852, by touch: Back leaves with the words typed and nothing asked.
- The change was read twice by four independent readers each, with a second reader for each told to refute: the first form's findings are answered in the second; the second form's 15 findings (14 confirmed, 1 in part) include one must, which three readers found: under a room timeline preview the question offered a save that cannot be made. It is answered (the question says nothing can be saved until the preview ends), with the focus trap that outlived the sheet, four gaps in the cases and a lint error the hosted run found. What each found that stays is under Open.
- Not checked: a real phone's back gesture; Safari; a real screen reader.

## Open

- A Back onto a history entry the router did not write is not held. The router holds a Back only onto an entry it made itself; an in-page link to a fragment (the staff shell's "Skip to workspace") makes one it did not. The browser's own question does not come either, as the document does not change.
- A change of the address that keeps the path (the timeline dock's) is not held; with no `?chrome` in the address, another tab that has changed the device's remembered chrome swaps it on the next query change, and the sheet goes with it, as before. After the skip link has made an entry the router did not write, a held jump of several entries is reverted by a wrong count by the router's own bookkeeping.
- Signing out, a failed access check or another account signing in clears what was typed without a question, as before: they remount the page, and no move is made for a guard to hold.
- Two guards in the held-move logic (which held move has been answered; a question whose move has gone by another route) are not pinned by a case: the router's refusal of a repeated answer is swallowed by the guard, and the stale render that would make them matter does not occur under test timing.

