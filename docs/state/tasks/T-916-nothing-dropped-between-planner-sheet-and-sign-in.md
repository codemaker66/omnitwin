# T-916: nothing is dropped between the planner, the sheet and sign-in

- Impact: 3. Effort: one day. Dependencies: none. No migration.
- Source: T-798's whole-repository audit, 16 December 2026: five faults where one page hands work to another.

## What a person gets

- **The sheet for the right event.** A layout serves two events; the Diary opens the planner for the later one. Events
  Sheet (and Sheet on a phone) now opens `/hallkeeper/<layout>?eventId=<event>`, so the sheet prints that event's hours
  and its ticks count on that event's day board. Before, it opened the layout alone: the earliest booking's hours, and
  ticks kept for no event. The sheet and its API already ignore an event the layout does not serve.
- **A cancelled event's sheet no longer shows it as planned.** A planner tab left open on an event since cancelled (or
  closed as lost), which the layout still links, opens a sheet that goes by the layout's events still going ahead (not
  cancelled, lost or deleted), as with no event named. With one live event beside it, the sheet shows that event's
  hours and its ticks count on that event's board; a cancelled event's phase never sets "Setup from", whether the
  sheet is opened for it or with no event named, and a layout with one live event never reads as serving two. The room
  is the layout's own: its plan, tasks and running order read as with no event named. To the venue's floor, who read
  the event, Keep in view says "The requested event is no longer going ahead. The setup sheet remains available.",
  with nothing to retry, and with no hours the time card says "No longer going ahead"; a planner on the client's side
  makes no event read and sees neither. Before, the sheet took every event the layout links, cancelled or not, for
  its hours and for how many events it serves, and the floor's sheet showed the cancelled event's own start as
  "Planned start".
- **The Sheet buttons go by the sheet's route.** A signed-in person whose role the sheet's route refuses (a client, a
  sales member, a caterer) is no longer offered Events Sheet or Sheet: pressing it led only to "Access needed". The
  planner reads the route's own role list. A guest is still offered it, since they may be the venue's staff not yet
  signed in. The sheet's API admits by another rule, the venue's floor or the layout's owner (see Open).
- **A pack compiled with its event.** A hallkeeper presses Compile in Run of show on a layout already linked to the
  event: the pack is compiled against the event and the board shows it, and the panel says it is attached. Before, the
  panel asked the events route for the link again, which refuses hallkeepers, compiled without the event and said the
  hallkeeper lacked a permission. While the event is still being read, Compile waits ("Loading event…"), for twenty
  seconds at most; if the read fails or goes unanswered, the panel says the pack will compile without the event, as a
  status a screen reader hears, and offers Try again. The note speaks of the pack on screen: one compiled without the
  event is never said to reach the board, even when the event's answer comes late and the layout is linked. As a
  guard, should the compiler answer that the layout is not linked to the event, the panel reads the event again and
  the next press does what the note then says; no route removes a link today, only deleting the event or the layout.
- **A guest's plan that reaches their account.** After signing in, a claim that fails is said on the planner in the
  sign-in dialog's own words, with Try again, as an alert put on the page once the arrival's curtain has gone, beside
  the planner rather than in it, so a screen reader hears it. A failure in passing (no connection, the server's own
  fault) is asked again by itself when the connection comes back or the page is shown again; a refusal is said and not
  asked again. Try again, and the page's own retries, wait whenever the page would not claim the plan itself: the plan
  not open at its address, being read again, after it failed to load, or a save under way. During a save the notice
  shows that it is working; while the plan is read again or failed to load, the page shows that instead of the
  planner. A plan another account holds says so, with no Try again. Put away, the notice stays away only for the
  problem put away: a later, different one (the plan on another account, or kept by the venue) is said. While Try
  again asks, the notice holds focus; if the claim fails again, focus moves to Try again, and when the notice goes,
  the plan added or the notice put away, focus goes back to where the person was.
- **The brief kept.** When reading briefs is switched off or out of allowance, the person's own words stay on the page
  in a read-only box under the note, to read and copy into the form.

## Decisions and why

- The planner carries `?eventId` as it stands, even for an event the layout does not serve: the sheet then says it is
  not linked, and its times fall back as they would without one. Dropping it hid that.
- The sheet's route keeps admitting the room roles alone. A client reading their own layout's sheet would see the
  crew's live ticks, the venue's setup-from time and who approved it, on a page whose links are staff pages; whether a
  client may is the owner's decision. The planner offers its Sheet buttons by the route's own list instead.
- A planner on the client's side, whom the route admits, reads the sheet with the layout alone: the sheet no longer
  asks the venue's internal event record for a reader not on the venue's floor, which would only fail.
- The sheet's times, and the events its ticks count, are chosen from the layout's events still going ahead (not
  cancelled, lost or deleted), whether an event was named or not. A requested event that is cancelled or lost is read
  as one the layout does not serve, so the sheet goes by the layout's other events and says why; the page keeps the
  layout's own room, as with no event named, rather than failing to read an event that can never go ahead. A layout
  whose only event is no longer going ahead has no hours and keeps its own eventless ticks, so its times and its ticks
  still name the same event. Ticks recorded against that event while it went ahead stay stored with it and are not
  shown on the layout's own sheet.
- The claim notice is put away for the problem put away, not for the plan and person alone: the page's own retries go
  on after a dismissal, and a later, different refusal is still said. While Try again asks, focus stays with the notice
  (its button gives way to the working line), and it goes back to where the person was when the notice goes.
- A link the event already records is the binding, by the compiler's own rule (any link of the layout to the event).
  Nothing is asked of the events route, whose refusal of hallkeepers is kept.
- A failed or unanswered read of the event does not block Compile: the panel says what compiling now would make, and the
  person decides. A read still on its way holds Compile for a bounded time, because it usually answers in a moment.
- The claim is asked again only for the person and layout it was for, while that layout is still their unclaimed
  draft, when the page itself would ask, one request at a time. A claim whose answer was lost may have landed: asked
  again, the server answers that the plan is claimed, and the plan counts as the person's only if it then reads as
  theirs. That is never a second claim, and never someone else's plan.

## Words on screen

New: "This layout is already on another account, so it can’t be added to yours." (the claim notice and the sign-in
dialog, for a plan another account holds), "The requested event is no longer going ahead. The setup sheet remains
available." (the floor's sheet, for a cancelled or lost event), and "No longer going ahead" (the sheet's time card,
where a cancelled or lost event leaves no hours). Composed from two of the product's own phrases:
"Event unavailable. The pack compiles without the event, so it won't reach the event day board." Reused in new
places: "Loading event…", "Try again", "Dismiss", "Describe the event", and the sign-in dialog's claim words.

## What was checked

Run on hosted runners on head e375f931c (this branch merged with the default branch at ec1b59432), nothing on a
developer's machine. Every figure is from those runs' own logs.

- The whole web suite, in two halves: 547 files passed and 1 skipped, 9,541 tests passed and 24 skipped; 548 files
  passed, 9,340 tests passed and 7 skipped. Web typecheck (the app and its browser-test project) and API typecheck:
  no errors. Web lint, whole: no errors and one warning, an unused disable directive in a test this change does not
  touch. API lint, whole: no errors. The web tests that walk the source: 28 files, 440 passed and 12 skipped. The
  API's: 7 files passed and 1 skipped, 49 tests passed and 19 skipped. Tooling tests: 105 passed.
- The new and edited cases: 8 files, 116 tests passed, and again three times over, 116 each time. The suites beside
  them passed: the toolbox 81 tests, the sheet 978, the routes 275, Run of show 1,260, the claim 275, the brief 24.
- The sheet's address on the default branch's router and role list: its 10 per-role cases pass, so the role table is
  the same as now.
- On the default branch's sources the new cases fail, each step exiting 1: the sheet for the event 2 failed; who is
  offered the sheet 6 failed and 10 passed; a planner on the client's side asking for no event 1; Run of show's pack
  and its event 7; the brief's words 3; the claim said and tried again 12 failed and 2 passed; a cancelled event's
  sheet 3. A probe of the claim as it stood before its wait for the page fails two of its three cases: the page's
  gate shut (the claim was asked twice, not once) and a save in flight (no working line).
- One planted fault for each rule of the web: 31 faults in 32 steps, every step exiting 1 on the case it is named
  for. Try again going past the page's gate is planted twice, under the hook's own cases and under the page's. The
  fault that drops the event from the floor's sheet fails an existing case (verified event membership).
- The API on PostgreSQL, on a database of its own, through the real routes: the sheet's reads and ticks 27 passed,
  the hallkeeper's pack against its event 11, the sheet's times 23, the API cases beside them 129. The sheet's API as
  the default branch has it fails the cancelled-event case (its hours are missing). One planted fault for each of
  five API rules, each failing the case named for it: a cancelled event served as planned, the layout's owner
  refused the sheet, a sales member reading a venue's sheets, the compiler taking a layout no event links, and the
  events route letting a hallkeeper link a layout. The API's own rule for who is admitted (the venue's floor, or the
  layout's owner) is unchanged, and is not the rule by which the planner offers its Sheet buttons, which is the
  sheet's route's role list.
- The repository's own browser cases from the Diary or the planner to a sheet, and signing a guest in, in Chromium:
  150 cases, 146 passed, none failed, none passed on a later try, 4 skipped.

Run on hosted runners at 1f3876757, the head with these changes: the whole web suite (9,548 and 9,340 passed, 24 and
7 skipped as in CI), the web and API typechecks and lint; the new and edited cases (123, and three times more); the
suites beside them (81, 980, 275, 1,261, 279 and 24); the sheet's address on the default branch's router (10 passed,
the same role table); on PostgreSQL the sheet's reads and ticks (29), the pack against its event (11), the sheet's
times (23), the API beside them (129), and the sheet's admission as the default branch's API has it (8 passed: who
the sheet admits is unchanged); the new cases on the default branch's sources and on e375f931c's each failing for
their own reason (among them the cancelled-event cases on the default branch's API and on e375f931c's); 46 planted
faults in 47 steps, each failing the case named for it; and the repository's browser cases from the Diary or the
planner to a sheet and a guest signing in: 146 passed, 0 failed, 4 skipped.

The change is in the graphics check's scope: GrandHallRoom.test.tsx, which imports the 3D library, was edited (its
router stand-in gained useSearchParams). The pull request's own run carries the check.

## Open

- A client is still refused their own layout's sheet; the planner no longer offers them the button. Whether a client
  may read it is the owner's decision. A sales member or a caterer who owns a layout is refused in the same way, though
  the API would serve them.
- A guest who signs in from the sheet's own tab and whose role the route refuses lands on "Access needed" there.
- For a hallkeeper, Run of show's note before a first compile says compiling attaches the pack to the event, which a
  hallkeeper cannot do unless the event already links the layout.
- The note on a layout left on the way in (PlannerLeavingNotes), an alert about work that may be lost, arrives under
  the arrival's curtain and is most likely never heard by a screen-reader user; a failed save's notice
  (SaveErrorToast) can meet the same, less often.
- The Sheet buttons go by the route's role list, and the API admits by another rule, the venue's floor or the layout's
  owner. A planner who does not own the layout, or a member of another venue's staff, is still offered the buttons and
  refused the sheet.
- With the requested event cancelled and another event of the layout still going ahead but holding no hours, the time
  card says "No longer going ahead", which is true of the event asked for and not of the other.
- The PDF and print of a layout whose only event is cancelled carry no line saying so, only that the Diary holds no
  hours.
- The planner's start-up claims a brand-new plan before it has an address (`claimOwnDraft` in `EditorPage.tsx`); a lost
  answer there is not yet recognised as a landed claim.
- A brief is kept only while the page stays open; the reader keeps no copy across a reload.
