# T-884: Send says why a layout did not go

- Status: in-progress. In review.
- Impact: 4. Effort: 2 days. Dependencies: T-817.
- Source: found in the T-817 pass, 9 December 2026, by reading the code; seen in a real browser on 16 December.

## What changes

A guest presses Send to Events Team. Send saves the layout first, since the events team works from the saved one, and then opens the form for the guest's details. When that save did not go through, the form stayed closed, the button went back to its first words, and nothing said that the layout had not been sent, or why. It was so in the desk's panel, in the phone's top bar and in the Send sheet of the heads-up chrome (`?chrome=hud`), each of which had its own copy of the press.

Send now says what stopped it, in one sentence beside the button:

- a preview of another moment of the day is showing;
- the device is offline, with the changes kept on it or not;
- the layout was changed in another tab: where the planner's save notice is showing, to use that notice first; where none is (it was put away; the heads-up chrome shows a guest none), only that it cannot be sent until that is settled;
- the save was refused over a note this browser is not shown, in the API's own sentence, with the piece named first where the planner knows which;
- the layout is locked while the venue reviews it;
- the last save failed;
- something on the page threw;
- the changes are not saved yet.

Each begins "Not sent" and, where there is something to do, ends with it. They are checked in the order a person can act in: a preview first, being offline second. The sentence stays until the next press or until what stopped the press has passed, and is never shown on another layout. Its words are read from the planner as it is now: a failed save that has since met a clash says the clash, and "kept on this device" is said only while the device keeps the copy. It never says to reload the page: that restores kept work with its clash and loses work that is not kept. Pressing Send again is the next try at the save, and opens the form once the save is through. The sentence is put into one alert region that is on the page from the start, so it is read out. The three places share one press (`components/editor/use-send-press.ts`).

On a desk the sentence stands over the button, at its width, and the view switch and the panel above step up by its height (`--send-words-rise`, which the panel tells the stylesheet); that room is kept while a next press is tried, so nothing drops and rises again. Its first form stood under the button, in the foot of the window, where the planner's own notice of a failed save was drawn over its first words in any window narrower than about 1366 px, and where a visitor's schedule card lies. In the 2D plan's floating panel it stands under the button, at the panel's width. On a phone it has a row of its own in the top bar. In the heads-up chrome it stands in the Send sheet.

## Checked

- 19 December 2026, at `47da58e1c`, which is this change as one commit on master `ae619ccb8`, on GitHub's hosted Linux runners:
  - The six files that pin the change: 110 cases. With master's own files put back, 17 fail.
  - Those and the nearest test files: 718 cases in 27 files, none failing. Every web test file that mentions Send, the guest's form, the planner's bars or the desk's right-hand column: 1,208 cases in 54 files, none failing. 7 more are skipped by their own rule: checks of a finished build.
  - Lint on the changed files and the web typecheck, which covers the browser specs: clean. The six files, ten times over beside four busy processes: no failure.
  - 53 copies of the changed code, each with one decision removed or inverted, after a control run with none (110 cases, all passing). All 53 were caught.
  - The repository's own browser files that press Send (`e2e/editor-mobile-shell.spec.ts`, `e2e/public-config-flow.spec.ts`, `e2e/planner-submit.spec.ts`), whole: 33 cases passed, none failed.
  - One browser case is new in `e2e/public-config-flow.spec.ts`: a visitor with an event link, at 1100 by 700, with the save refused. It fails on master, passes on the change, and fails on each of 9 copies with one fault planted. It took 5.9 s in the whole file's run, 4.9 to 6.0 s over five quiet runs and 9.0 to 10.0 s over five runs beside three busy processes.
  - In a browser (Playwright's Chromium), on the production build, against a stand-in API: with the last save failed, and again with the device offline, master says nothing when Send is pressed and leaves the form closed; with the change the sentence stands beside the button, inside the window, with nothing drawn over it and lying over nothing a person presses or reads, on a desk at 1366 by 641, 1100 by 700 and 960 by 600 and by touch at 393 by 852 and 320 by 568; opened by an event link it stands clear of the schedule card, folded and open, at 1366 by 641, 1100 by 700 and 960 by 600; pressed again once saves get through, the form opens and the sentence has gone. The other seven sentences were not staged in a browser.
- Someone with no part in writing the change read it three times, at different forms of it, and passed it at none as it stood. The third read, of the pull request's first head, found that the clash sentence's advice (reload the page) settled nothing and that the words were stored at the press; the sentence now points to the save notice where one is showing and advises nothing where none is, and the words are read from the planner as it is now. The first read's points are answered in the sentences and the order they are checked in. The second found no way for the page to say "Not sent" of a layout that was sent; what it asked for is in the change (the room kept while a press is tried, the clash sentence, a stricter browser case) or under Open.
- Not checked: the heads-up chrome's Send sheet in a browser; the staff room timeline at the foot of a desk window (it stands where the schedule card stands, which was measured); Safari; a real phone in the hand; a real screen reader.

## Open

- After a failed save two things speak: the planner's own notice, with its Retry, and Send's sentence. The notice is unchanged.
- On a phone 320 pixels wide the save notice reaches under the top bar, and the bar, taller by the sentence, covers more of the notice's first lines. The notice there is a column a word or two wide; the frames of this run show it on master too. Its layout on a phone belongs to the change for a save that cannot succeed (T-885).
- In a desk window 700 pixels wide, today's chrome overlaps itself, and the sentence joins in. That is half of a small laptop's screen, and still the desk's layout. The save notice is drawn over the left end of the Send button there (one of the five points asked), on master as with this change: it takes the middle half of the window whatever its width. The hall's view bar is centred and reaches under the right-hand column at that width, so the sentence, which is whole, lies over that bar's last key for as long as it stands. Measured at 700 by 600; at 960 pixels and wider nothing overlaps. It is kept among the pass's findings for the planner that takes over from today's chrome, and the save notice's own reach belongs to T-885.
- When the server refuses a save that it would refuse again (a plan no longer there, a layout it will not take), Send's sentence still says to send again, as the planner's own notice still offers Retry. Telling the two kinds apart belongs to T-885.
- A guest in the heads-up chrome who meets a clash is told so and is shown no way to settle it there (that chrome shows a guest no save notice): the choice between versions is T-883's.
- In the 2D plan, a sentence under the floating Send panel's button pushes a panel dragged to the window's foot upward, and the panel keeps that place.
- On a phone 320 pixels wide a two-line sentence takes the top bar's foot to about 163 pixels (115 without it), over where the utilities row (119) and the stand-in furniture badge (83) stand when either shows.
- Send does not try the save again by itself.
