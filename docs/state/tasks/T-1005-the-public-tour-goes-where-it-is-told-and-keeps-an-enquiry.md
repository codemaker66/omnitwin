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
  line go to the outcome, and Escape closes it.
- **While an enquiry is on its way** the form stays open, for 35 seconds at most, as the planner's does. Then it is given back and says
  that nobody can tell whether it arrived. An answer that comes later is still shown, or said when the form is next opened within
  the ten minutes. When the guest has sent again by then, the form waits for the later answer, says above it that the earlier one
  arrived, and says nothing of a refusal of the earlier one, nor of its arrival while the later one's sent screen is open. The sentence
  about an arrival goes with the form that said it, and calls the earlier enquiry one sent before the last, so nobody reads it at the
  next opening as the answer to the later one. When both arrived after the form was closed, the next opening speaks of the last one only.
- **What the form says of a refusal** comes from the one place every public form takes it from (`api/enquiry-limit-words.ts`, T-963): which
  limit was met and when to send again, never the server's words or the browser's. This form can be answered after it was closed, so it
  keeps its own count of the sends nobody can tell the end of. While there is one, a later refusal adds that the earlier enquiry may have
  arrived, until that one's end is known, a later one arrives, or the ten minutes are over. Said at the next opening, a refusal is called the last enquiry's, with the wait as it then stands.
- **Reduced motion.** The gold dot in the dollhouse keeps still, and the view comes to rest. The tour asks the browser for that
  preference once and reads it from there, so the dot no longer asks anew in every frame; a change of it counts from the next frame drawn.

## Held by

- `packages/web/src/twin/__tests__/`: `TravelControls`, `WalkControls`, `tour-keys`, `travel-route`, `DollhouseStage`,
  `TwinEnquiryModal` and `TwinViewerControls`; `twin/measure/__tests__/MeasureLayer`; `twin/shell/__tests__/RoomSelector`; and
  `lib/__tests__/use-focus-trap`.
- No browser case is new. The tour's browser specs were read against each name, key and focus the change moves, and none needed a change.

## What ran

- On hosted runners, 23 December: the cases that changed, on master's code, where those named to fail there fail, and on this code;
  the suites beside them; each decision deliberately broken, one at a time; four of the tour's five browser specs; the production build
  with its size limits; and the whole suites. The pull request gives the numbers. Three of the planted faults are not caught. One changes
  nothing a visitor can meet. One takes away one of two guards that hold the same thing. The third, the tour's page not telling a ride
  where the glide before it lands, has no case, because no test here draws that page and picks a room.
- In a browser, with made-up answers: the enquiry form at 320, 390 and 1440 wide: empty, on its way, when nobody can tell, sent,
  refused, and what the next opening says.

## Open

- The fifth browser spec measures the tour's speed. The graphics check runs it once the pull request is open.
- For visitors who have not asked for reduced motion the dot still glows and fades, which redraws the dollhouse without pause. What that
  costs a phone has not been measured.
