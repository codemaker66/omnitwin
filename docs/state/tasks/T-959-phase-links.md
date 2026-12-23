# T-959: a link to a phase opens that phase or says it cannot

- Status: in review, in the pull request that adds this file. No API change and no migration.
- Impact: 4. Effort: 1 day. Dependencies: none. The When ribbon's own fixes (T-939) change the ribbon, not its fold.
- Source: findings of the December 2026 review of the planner, taken by goal 22: the room timeline's part of its
  batch "Opening the right event, phase and venue". Two were rated high: someone setting the room on the night could
  be shown one phase's layout under another's name, or the live plan, from a link to a phase.

## What has changed

**A link to a phase.** The planner's address can name a phase of the room's timeline: the timeline writes it there
while a phase is shown, so a copied link carries it.

- A phase the day's timeline does not hold (removed from its event, moved, or another room's) opened the first frozen
  phase of the day in its place. It now shows nothing in its place, with editing paused and "This phase is not in this
  room's timeline for this day." on the stage (for a week, "for this week"). The address keeps the phase it asked for,
  so the link says the same when opened again. The timeline's bar says "Phase not found on this day" and the way on:
  "Open the timeline to choose one of this day's phases." where there are several, "Exit the preview to edit your
  layout." where there is one or none. It never names the day's other phase there, which read as that phase's layout
  being empty; opening the folded timeline keeps the word until a phase is chosen. Exit preview, or an address that
  drops the phase, then gives back the timeline a plain open of the day shows, the freeze of the day's phase with it.
- On a day of one phase, or of none, the link opened the live plan, editable, and the address lost the phase. The
  named phase now opens, alone on its day as well, with the timeline and its way out; a phase the day does not hold is
  said as above.
- While the timeline was read, the live plan showed. The stage is now held empty and locked, with "Opening the room's
  timeline…" and the shared working motion. The bar says the same words, quietly, so the wait has one name and is
  announced once; with no preview open, the bar alone says it, with its working motion (it read "Loading room timeline ·
  Reading saved phase keyframes…"). A read that fails says "The requested room timeline could not be loaded." and stops
  working; one refused for want of a sign-in says "Sign in to view the room schedule.", and the bar no longer says the
  paused layout is "available to edit". Both apply here and when another day or the week is read during a preview (a
  refused read used to show as loading without end).
- On a range of one phase reached during a preview, the stage is empty and the bar says "One phase in this range"
  instead of naming that phase and its state. The same holds where a link names the room flip on a day whose only
  phase is another: the bar named that phase and its frozen layout over the flip's empty stage.
- Moving during a preview to a day the timeline cannot open (no phases, one, or a read that fails) and back left the
  stage locked on "Opening the room's timeline…" for good, though the read had ended. This was so before the change
  (in the words "Loading the authoritative room timeline…"); the change's working motion made the wait look real. The
  day read again now opens as any day moved to during a preview does, on its first phase.
- A change of address to a phase the day does not hold (the browser's Back, or a link opened inside the planner) left
  the phase before it on screen and wrote that one back into the address. It now says the phase is not there.
- An ordinary open of a day with one phase still hides the timeline, as before.

**What the stage says during a preview.** The caption over the stage is in plain words and names what it shows:
"Showing the frozen layout for Dinner service. Nothing here changes your layout.", "Moving from Drinks reception to
Wedding breakfast. Nothing here changes your layout." between two phases, and a phase with no usable layout gives its
reason followed by "Nothing is shown in its place." It read "Visualizing phase change · frozen room outline +
furniture are the plan · motion is not saved", and "Layout unavailable · … · no room shell or saved layout shown",
the latter also while a range was only loading. A gap in the schedule reads "Nothing is scheduled in the room at this
time. Nothing is shown in its place." where it read "Schedule gap · … · no room shell or saved layout shown".

While a preview holds the stage, its caption alone says the stage's news to a screen reader: what it shows, or why
nothing is shown. The timeline's bar shows the same news without saying it again; it said the phase, a missing phase,
a refused sign-in or a failed read a second time, the last as an alert. The caption stays in place, empty and out of
sight, while no preview holds the stage, so the first words of a preview arrive in a region already there, as a screen
reader needs in order to say them (a region put on the page already holding its words is often not read), as when a
preview starts from the timeline's bar (Next day, Day or Week, Jump to event). With no preview, the bar speaks as before,
except that a failure the stage has already said comes back as a status: an alert there, with focus moving to the
timeline, would have said it a second time. A failure that arrives with no preview is still an alert.

The reason a phase has no layout is said in the planner's own words, chosen by the reason the timeline gives: "This is
the room's turnaround between phases." for a room flip, "No layout has been frozen for this phase.", "This phase's
layout has not been frozen." and "This phase's frozen layout did not pass its checks." The stage, the timeline's cards
and the desk's room list, which repeats the stage's reason, showed the timeline's own sentence, such as "Saved layout
is mutable and cannot drive a room preview." or "Frozen layout proof does not verify against its canonical snapshot.";
a flip between phases that cannot be blended said "Room flip preview unavailable because the surrounding phases are
not a continuous valid frozen sequence."

**The way out.** The editing-paused panel that stands in for the right-hand dock during a preview said "Return to the
saved plan to edit." and offered no way to. It now says "Your layout is unchanged. Exit the preview, or press Esc, to
edit it." above an Exit preview button (a 44 px target), and Esc leaves the preview from it. Both end the preview as
the timeline's own Exit preview does: its motion stops and the phase chosen before the preview is put back. Focus that
was on a way out which goes with the preview moves to something in sight that can be used, not to a hidden bar: to the
timeline's bar; with the tools hidden, to the crest, the one mark left on that screen; with the bottom bar folded
away, to its spine, which brings the bar back; with no timeline left to show, to the crest, or to the left spine when
the left dock, and the crest with it, is folded, or, on a phone or tablet, which has neither, to the first control of
its top bar that can be used, as the chrome's own fallback does there. The crest takes it without showing its name, as
it does whenever the chrome moves focus there. Where it goes is read from the chrome's own state: a folded bar is
hidden only after its fold's delay, so it can still look visible when focus moves. The panel is titled "Phase
preview" while a phase is shown and "Room timeline" while none is.

**The freeze the timeline offers.** Leaving a preview gives back the timeline's offer to freeze the day's phase from
the saved plan, for staff who may. Its button was switched off while it saved and froze, and once it had frozen, so
the keyboard on it fell to the page. The timeline is then read again to show the new frozen layout, and that read took
the phase, and with it the button and its "Frozen layout saved.", away at once, so the word was gone almost as soon as
it was said. Both were so before this change. The button now says it is busy (aria-busy) and takes no second press
(aria-disabled) without being switched off, so it keeps the keyboard, and it stays, with its word, while the
timeline is read again, through a read that fails as well, until a read lands or the room, plan or range changes. A
second press is taken once that read has landed, and the server then says "This frozen layout is already current." if
nothing has changed. A refused freeze showed the route's own sentence, such as "This saved plan has no
planning-evidence run attached to its canonical snapshot."; it is now said in the planner's words, chosen by the
route's code: "Sign in again to freeze this layout.", "Your account cannot freeze layouts for this venue.", "This
phase has no room yet", "This layout is for another room", "The layout changed while it was being frozen", "This
layout did not pass the checks a frozen layout needs", and the house's request limit as too many requests this minute,
each with "nothing was frozen". An answer that may have come after the freeze was saved (no connection, a server
fault, an answer that cannot be read) says "The freeze was not confirmed. Reload the planner to see whether it was
saved."

**Which phase a freeze is for, and what came of it.** What is frozen is what the hallkeeper sets out from, so the bar
has to be on the phase it says, and an answer has to reach the person who pressed.

- On a day of several phases the bar went back to the day's first phase with a layout once the timeline had been read
  again after a freeze, saying nothing: someone who froze the evening and pressed again froze the drinks reception with
  the evening's layout. The bar now stays on the phase it was on, wherever that phase stands among the day's phases
  when they are read again. A preview opened before the answer came keeps the stage on the phase it shows, where the
  same read took it to the first.
- A freeze whose button had left the bar before its answer came (a preview was opened, the day was changed, or the plan
  was edited) told nobody how it ended, a freeze that was not saved among them. The bar now says it in a line of its
  own, with the phase's name: "Evening reception: The freeze was not confirmed. Reload the planner to see whether it was
  saved." One said as saved goes after eight seconds; any other stays until the next freeze is pressed or another plan
  or room is opened. A freeze not yet sent when a preview opens is not sent, and that is said too.
- A colleague's save can change the plan on this screen without a change of one's own. "Frozen layout saved." is then
  taken away and the freeze can be pressed again. If their save arrives while the freeze is being answered, it says "The
  plan changed while it was being frozen. Freeze again to be sure the frozen layout holds the change." instead of
  "saved", because the answer does not say which of the two the frozen layout holds.
- The plan's own changes are saved before a freeze is sent. When that save fails, it now says "Your latest changes are
  not confirmed as saved yet, so nothing was frozen. Try again." It said they had not reached Venviewer, which nobody
  knows of a save whose answer was lost.
- On a phone or a tablet held upright the timeline's bar is as wide as the screen, and the margin of the cockpit's cards
  pushed it 10 px past the right edge, with the end of that line and of every row in it. The bar now ends at the edge.
  Folded, it is 36 px taller while the line is there, so the phase's own words keep their room.

All of these were so before this task but one: the button that stayed switched off after a colleague's change came with
this task's own earlier rounds.

**Hiding the tools during a preview.** The \ key and the crest's "Hide the tools" clear the screen but keep the
preview's panel and its phase on it, as the cleared screen is drawn to. They ended the preview once the panel took Esc:
the live plan came back on a bare screen with no caption, where a named phase had been. They now leave the preview as
it was; Esc on the cleared screen leaves the preview first, the panel being in sight, then brings the tools back.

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
sent is still there when the fold is opened again. The ribbon itself is unchanged. It has since been rewritten on
master (#699, #724), and the same holds of it: folding keeps a time typed and not pressed, one that waits for the Diary
while a change is being saved, and what the Diary refused with the time it set aside, and sends none of them. A time
already pressed goes once the Diary answers, folded or not, as it does with the fold open.

## Decisions

- The button says "Exit preview", as the timeline's own button and every "Exit preview to send" or "to submit" line in
  the planner do, rather than a new name for the same act.
- "Not in this room's timeline for this day" rather than "any more": the link may name a phase that was never in this
  room (another room's), or one moved to another day.
- The timeline owns how a preview ends. It registers that way out with the preview store while it is mounted, and the
  panel and its Esc use it; with no timeline mounted, the preview is cleared.
- The panel names Esc in its words and not as an `aria-keyshortcuts` value: only the planner's keyboard owner names
  the key in code, and a guard holds that.
- The preview store already marked a range being read (`isLoading`); the caption had not used it. It now also keeps
  the phase a link named that the range does not hold (`missingPhaseId`), set only by that case and cleared by every
  other change of what is shown, so the bar, the address and Exit preview read one truth instead of matching words.
- The panel's Esc stands where the selection's does in Escape's order: after any popover or panel open over the
  preview, and before the tools hidden away. Clearing the screen closes popovers and panels, which would have closed
  the preview; the key owner's order is unchanged.
- Esc pressed in a text field during a preview (the room list's search) leaves the preview, as Esc steps back the
  planner's top layer wherever focus is. Nothing is lost: the preview is read-only and the earlier phase is put back.
- A day moved back to during a preview opens on its first phase, as any day moved to does, not on the phase shown
  before the move.
- The words for a phase with no layout are chosen by the timeline's reason codes, so the planner never repeats the
  timeline's own sentence. A layout whose state is anything but frozen is said as not frozen; the timeline checks
  nothing further for it.
- The freeze button is busy, not switched off, while it works and while the timeline is read again after it, as Send
  has been since T-950: a switched-off button that has the keyboard drops it.
- A refused freeze says nothing was frozen only where that is known: every refusal (4xx) comes before the route saves,
  and one inside its transaction undoes it. No connection, a server fault or an answer that cannot be read may come
  after the save, so they say the freeze was not confirmed and how to see whether it was.
- The word on a freeze belongs to the plan it was said of, known by the plan's revision here. A second press costs
  nothing: the server answers a layout it already holds as current and writes nothing.
- The line for an answer whose button has gone is the bar's own and not a notice in the corner: the app's notices are
  drawn on the staff pages and not in the planner.

## Checked

On hosted runners, run 51168933183 on 22 December 2026, on commit e4c1a10df (joined with master 7c2f43602) by way of an
instrument branch that is never merged. After it this record changed, and master's 49ded698c (#747) was joined: it moves
one package of the API's mail renderer in the lockfile, and nothing the planner is made of.

- The six test files this change adds to, 248 cases, pass; ten more runs beside three busy processes had no failure.
  With the source files as master has them 115 of the 248 fail, ten of those because they call something master does not
  have. With the timeline's and the freeze's files as they stood on this branch on 21 December, 43 of the 172 cases for
  the two fail.
- 89 faults planted in the change, one at a time: the cases caught each.
- The 139 test files that import a changed module, the 168 source guards and the ribbon's own 18 test files as master
  has them: no failure. Lint, and the typecheck of the web app and of its browser tests: clean.
- The freeze's refusal words are tested against the route's own answers, read through the real transport.
- As drawn: a production build in Chromium against a stand-in API, before and after, at 1366 by 641, 820 by 1180 and 390
  by 844, though not every screen at every size; 76 pictures after, each looked at. Opened as venue staff: a link to a
  phase that is there and to one that is not (on a day of several phases and of one), the tools hidden, Esc and the
  panel's Exit preview, the next day while it is read, a gap in the schedule, a read that fails, is refused, or needs a
  sign-in, a room flip on a day of one phase, the freeze pressed from the keyboard and refused, a freeze whose button has
  gone when it ends, and the ribbon's fold. Opened as a client: a link that staff copied.
- Where the keyboard goes after each way out: the panel's Exit preview on the plain screen, with the tools hidden, with
  the bottom bar folded, and with no timeline left (the left dock folded as well, or not); the bar's own with the bottom
  bar folded, on a phone, and on a phone and a tablet when it takes the timeline away.
- The stage is drawn a moment after its words, on master too, so a phase's layout can still be there under "Nothing is
  shown in its place." In 30 tries at two sizes it went each time, within 2.4 seconds in software drawing (within 3.6 on
  master's code). In one picture the hall is still drawn under a preview's words; two of master's show the same.
- The run is marked failed because of its own test kit: the journey that times the stage took no picture, which the kit
  counts as a fault, and on master's code one journey read a line of the bar that only this change draws. Neither is a
  check that the change failed.

Not checked: a screen reader, a real phone or tablet, the freeze against the real API, and the two browser checks in
`packages/web/scripts` that are run by hand.

## Open

- A day of one phase opened without a link to it hides the timeline, and its day and week controls with it, as the
  timeline's one-phase rule has it; reached by Next day with no preview open, there is then no control to go back.
  This belongs to the timeline being rebuilt (goal 23) and is not changed here.
- While a range is read, and when a linked phase is not there, two other places still say unavailable: the phone's
  top bar ("Room unavailable", "Room preview unavailable") and the desk's room list ("Room preview unavailable" over the
  stage's words, then "Nothing on the floor yet." while nothing is known). They are outside this change. Proposed
  words: keep the room's name, with "Opening the timeline…" while it is read and "Phase not found on this day" when a
  linked phase is not there.
- A phase chosen after opening a link (a chip, or the slider) is not what the timeline settles on when the same range is
  read again during the preview (after a new sign-in, for one): it settles on the link's phase, which choosing a chip
  does not change, and the address follows. Before this change such a read left the stage on the opening words.
- The timeline's own Exit preview button is 28 px tall. On a 390 px phone it is whole and inside the screen, but the
  top row of the bar has not room for all it holds. During a preview the date between the arrows is cut at both ends
  ("t, 13 Feb 2"), or at its last figure when the bar is folded. While the freeze is offered the date is cut or gone, and
  beside a word on the freeze the Day and Week switch and the day's arrows are squeezed or out of sight. After a failed
  read the folded bar cuts the foot of its Retry button. All of this was so before; "Frozen layout saved." now stays
  there, where it went at once, until another phase is chosen or the plan changes.
- A phase preview still takes the When ribbon off the screen (the fold is not drawn during a preview), so a time typed
  in it and not sent is lost when a preview opens.
- The room's timeline is for the venue's own team. A client or a planner who opens a link that staff copied during a
  preview gets the plan as it stands: nothing is previewed, and nothing says that the link named a phase. This was so
  before. Someone on another venue's team who can open the plan is refused the timeline: an empty stage, "The requested
  room timeline could not be loaded.", a Retry that cannot help, and Exit preview, which gives them the plan. Before this
  change the link left them on the live plan.
- On phones and tablets there is no editing-paused panel; the way out is the timeline's Exit preview, and Esc is the
  panel's.
- Places on the timeline where the keyboard or the words fall short, all so before the change and not changed here: the
  timeline bar's Retry, shown after a failed read, and its Jump to event are each taken away by their own press (the
  read runs again; the range then holds the event), and Previous and Next saved layout are switched off at the ends of
  the range, so pressing Next onto the last layout drops the keyboard; in each case keyboard focus falls to the page.
  The expanded timeline's figure details, which a screen reader reads, speak the timeline's reason codes as words, such
  as "Capacity unavailable: no valid frozen keyframe." and "Frozen snapshot capacity from table seat counts."
- Should the API one day mark a frozen layout stale or superseded, the planner would say it has not been frozen; no
  part of the API marks a layout so today.
- A freeze names the plan and not the state of it that is on the screen. If a colleague's save has reached the server
  and not yet this screen, their layout is what is frozen, and "Frozen layout saved." is said of it. Saying which
  revision was frozen needs a change to the freeze route.
- Leaving the planner while a freeze is being answered tells nobody how it ended; the timeline shows it when the plan is
  opened again.
- The planner's other chrome, which is off unless its address asks for it, has a freeze of its own that says "was not
  set" after an answer that was lost, when it may have been.
- A day whose only phase follows a room flip offers no freeze until its phase is opened. This was so before.
- `packages/web/scripts/when-ribbon-visual-check.mjs`, run by hand, waits for the ribbon without opening its fold, and
  so has not worked since the fold was made; it is not changed here.
