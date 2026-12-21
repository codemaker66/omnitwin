# T-959: a link to a phase opens that phase or says it cannot

- Status: in-progress. Built on its own branch in three commits; in review once its pull request opens.
- Impact: 4. Effort: 1 day. Dependencies: none. The When ribbon's own fixes (T-939) change the ribbon, not its fold:
  the last commit stands apart from them.
- Source: findings of the December 2026 review of the planner, taken by goal 22: the room timeline's part of its
  batch "Opening the right event, phase and venue". Two were rated high: someone setting the room on the night could
  be shown one phase's layout under another's name, or the live plan, from a link to a phase.

## What has changed

**A link to a phase.** The planner's address can name a phase of the room's timeline: the timeline writes it there
while a phase is shown, so a copied link carries it.

- A phase the day's timeline does not hold (removed from its event, moved, or another room's) opened the first frozen
  phase of the day in its place. It now shows nothing in its place, with editing paused and "This phase is not in this
  room's timeline for this day." on the stage (for a week, "for this week"). The address keeps the phase it asked for,
  so the link says the same when opened again.
- On a day of one phase, or of none, the link opened the live plan, editable, and the address lost the phase. The
  named phase now opens, alone on its day as well, with the timeline and its way out; a phase the day does not hold is
  said as above.
- While the timeline was read, the live plan showed. The stage is now held empty and locked, with "Opening the room's
  timeline…" and the shared working motion. A read that fails, or is refused for want of a fresh sign-in, says "The
  requested room timeline could not be loaded." and stops working, here and when another day or the week is read
  during a preview (a refused read used to show as loading without end).
- A change of address to a phase the day does not hold (the browser's Back, or a link opened inside the planner) left
  the phase before it on screen and wrote that one back into the address. It now says the phase is not there.
- An ordinary open of a day with one phase still hides the timeline, as before.

**What the stage says during a preview.** The caption over the stage is in plain words and names what it shows:
"Showing the frozen layout for Dinner service. Nothing here changes your layout.", "Moving from Drinks reception to
Wedding breakfast. Nothing here changes your layout." between two phases, and a phase with no usable layout gives its
reason followed by "Nothing is shown in its place." It read "Visualizing phase change · frozen room outline +
furniture are the plan · motion is not saved", and "Layout unavailable · … · no room shell or saved layout shown",
the latter also while a range was only loading. The schedule-gap line is unchanged.

**The way out.** The editing-paused panel that stands in for the right-hand dock during a preview said "Return to the
saved plan to edit." and offered no way to. It now says "Your layout is unchanged. Exit the preview, or press Esc, to
edit it." above an Exit preview button (a 44 px target), and Esc leaves the preview from it. Both end the preview as
the timeline's own Exit preview does: its motion stops and the phase chosen before the preview is put back.

**The room timeline's day.** The Day view drew its axis from the phases' own times with no limit at the day it had read
(04:00 to 04:00), so a phase running past either end, or a late evening padded to eight hours past 04:00, showed hours
of the next or previous day with none of that day's bookings in them. The axis now stays inside the day read; a phase
running past an end is drawn clipped there.

**A gap after overlapping phases.** Phases are listed by start, so one nested in a longer phase is listed later but
ends sooner. In the gap after the long phase the stage blended the nested phase's layout towards the next while the
timeline named the gap after the long one. The gap now starts at the phase that ended last, and where another phase
stands between the two, no layout is blended.

**The When ribbon's fold.** On a linked plan the Booking time fold (Your time for a client) held the When ribbon from
the moment the planner opened, folded or not: it read the room's Diary and held its socket for people who never opened
it. The ribbon now starts the first time the fold is opened and stays from then on, so a time typed in it and not yet
sent is still there when the fold is opened again. The ribbon itself is unchanged.

## Decisions

- The button says "Exit preview", as the timeline's own button and every "Exit preview to send" or "to submit" line in
  the planner do, rather than a new name for the same act.
- "Not in this room's timeline for this day" rather than "any more": the link may name a phase that was never in this
  room (another room's), or one moved to another day.
- The timeline owns how a preview ends. It registers that way out with the preview store while it is mounted, and the
  panel and its Esc use it; with no timeline mounted, the preview is cleared.
- The panel names Esc in its words and not as an `aria-keyshortcuts` value: only the planner's keyboard owner names
  the key in code, and a guard holds that.
- The preview store already marked a range being read (`isLoading`); the caption had not used it. The store is
  otherwise unchanged.

## Checked

- Hosted runners, on an instrument branch of these commits (never merged): the new cases fail on the code before the
  change, each for its own reason, and pass after it; the test files that import a changed module and the source
  guards; lint; typecheck of the web app and its browser tests; the new cases ten times beside three busy processes;
  twenty planted faults, each caught.
- As drawn: a production build opened as venue staff against a stand-in API, before and after, at 1366 by 641 and 390
  by 844: a link to a phase the day does not hold, a link to a phase that is there with the panel and its way out, the
  stage while the next day is read, and Esc from the panel.

## Open

- A day of one phase opened without a link to it hides the timeline, and its day and week controls with it, as the
  timeline's one-phase rule has it; reached by Next day with no preview open, there is then no control to go back.
  This belongs to the timeline being rebuilt (goal 23) and is not changed here.
- While a range is read, and when a linked phase is not there, two other places still say unavailable: the phone's
  top bar ("Room unavailable", "Room preview unavailable") and the desk's room list ("Room preview unavailable" over the
  stage's words). They are outside this change.
- The timeline's own Exit preview button is 28 px tall.
- A phase preview still takes the When ribbon off the screen (the fold is not drawn during a preview), so a time typed
  in it and not sent is lost when a preview opens.
- On phones and tablets there is no editing-paused panel; the way out is the timeline's Exit preview, and Esc is the
  panel's.
