# T-1005: the public tour goes where it is told, and keeps an enquiry

- Status: In review. The web package only: nothing the API stores or answers changed, and no database change.
- Impact: 4. Effort: a day. Dependencies: none. Part of T-924 (goal 23).
- Source: the December 2026 review's findings on the public tour, each read again in the code as it stands now. The change was written
  in December and never went out; joined to the code of today, one thing had to be added (the 35 seconds below).

## What changed

- **Walking.** D and the right arrow walk to the visitor's right, A and the left arrow to the left. They went the other way.
- **Keys.** The tour leaves alone a press that is not meant for it: one held with Ctrl, Cmd or Alt (page zoom, back, bookmark), one a
  field, a list or a dialog takes, and one another control has just used.
- **Rooms.** A room picked while the walk is still gliding is reached. The route began at the viewpoint being left, so the walk could stop
  short. Shift+Tab from the panel's heading stays in the panel, and in the eighteen other dialogs that share
  `lib/use-focus-trap.ts`. The planner's pop-overs, the diary's question and the browser's own dialogs do not share it.
- **Measuring.** Escape in the enquiry form closes the form and leaves the measurement behind it.
- **The enquiry form.** What was typed is kept until it has been sent, however the form was closed, in the page's memory and nowhere else.
  Ten minutes after it was closed the form opens empty, and says nothing of what became of an enquiry sent before, because one open page
  can serve several people. Until then the next of them still sees what was typed.
  The dark margin closes it only for a press that began and ended there. "1e2" guests is sent as 100. After a send, focus and the spoken
  line go to the outcome, Escape closes it, and the address named is the one the enquiry was sent with.
- **While an enquiry is on its way** the form stays open, for 35 seconds at most, as the planner's does. Then it is given back and says
  that nobody can tell whether it arrived. An answer that comes later is still shown, or said when the form is next opened within
  the ten minutes. When the guest has sent again by then, the form waits for the later answer, says above it that the earlier one
  arrived, and says nothing of a refusal of the earlier one, nor of its arrival while the later one's sent screen is open. The sentence
  about an arrival goes with the form that said it, and calls the earlier enquiry one sent before the last, so nobody reads it at the
  next opening as the answer to the later one. When both arrived after the form was closed, the next opening speaks of the last one only.
- **Reduced motion.** The gold dot in the dollhouse keeps still, and the view comes to rest. The tour asks the browser for that
  preference once and reads it from there, so the dot no longer asks anew in every frame; a change of it still counts at once.

## Held by

- `packages/web/src/twin/__tests__/`: `TravelControls`, `WalkControls`, `tour-keys`, `travel-route`, `DollhouseStage`,
  `TwinEnquiryModal` and `TwinViewerControls`; `twin/measure/__tests__/MeasureLayer`; `twin/shell/__tests__/RoomSelector`; and
  `lib/__tests__/use-focus-trap`.
- No browser case is new. The tour's browser specs were read against each name, key and focus the change moves, and none needed a change.

## Open

- Run on 23 December, on the code as it stands: the ten test files of this change and two beside them, 260 cases, all green (one of them,
  in `bundle-splitting`, reads every source file; it ran past its 20 seconds at the first try and passed at the second); the five other
  test files that put their own `matchMedia` in the page, 120 cases, all green; the cases of the form, the rail and the dollhouse on
  master's code, 30 of 62 red; and seven of the 51 planted faults, each caught.
- Run on 22 and 23 December, before the last three changes to the code (an arrival goes with the form that said it, what became of an
  enquiry goes with the words, the preference is asked for once): 24 more of the planted faults, each caught; the web app's types; lint on
  the changed web files; and the enquiry form, walked through in a browser at 1440 and 390 wide with made-up answers. Nobody has walked
  through it in a browser since.
- The hosted checks run the rest before review: the types and the lint on the code as it stands, the other cases on master's code, the
  other twenty faults, the suites beside these, the production build and four of the tour's five browser specs. The fifth measures the
  tour's speed, and the graphics check runs it once the pull request is open.
- For visitors who have not asked for reduced motion the dot still glows and fades, which redraws the dollhouse without pause. What that
  costs a phone has not been measured.
- A send that fails before the 35 seconds shows the server's sentence, the app's own, such as "Network error — check your connection",
  or, when a good answer breaks off half way or cannot be read, the browser's, and does not say that the enquiry may have arrived, as
  before.
