# T-916: nothing is dropped between the planner, the sheet and sign-in

- Impact: 3. Effort: one day. Dependencies: none. No migration.
- Source: T-798's whole-repository audit, 16 December 2026: five faults where one page hands work to another.

## What a person gets

- **The sheet for the right event.** A layout serves two events; the Diary opens the planner for the later one. Events
  Sheet (and Sheet on a phone) now opens `/hallkeeper/<layout>?eventId=<event>`, so the sheet prints that event's hours
  and its ticks count on that event's day board. Before, it opened the layout alone: the earliest booking's hours, and
  ticks kept for no event. The sheet and its API already ignore an event the layout does not serve.
- **Sheet offered only where it opens.** A signed-in person whose role the sheet's route refuses (a client, a sales
  member, a caterer) is no longer offered Events Sheet or Sheet: pressing it led only to "Access needed". The planner
  reads the route's own list. A guest is still offered it, since they may be the venue's staff not yet signed in.
- **A pack compiled with its event.** A hallkeeper presses Compile in Run of show on a layout already linked to the
  event: the pack is compiled against the event and the board shows it, and the panel says it is attached. Before, the
  panel asked the events route for the link again, which refuses hallkeepers, compiled without the event and said the
  hallkeeper lacked a permission. While the event is still being read, Compile waits ("Loading event…"), for twenty
  seconds at most; if the read fails or goes unanswered, the panel says the pack will compile without the event and
  offers Try again. A link taken away while the planner is open sends the panel to read the event again, and the next
  press does what the note then says.
- **A guest's plan that reaches their account.** After signing in, a claim that fails is said on the planner, as an
  alert, in the sign-in dialog's own words, with Try again. A failure in passing (no connection, the server's own
  fault) is asked again by itself when the connection comes back or the page is shown again; a refusal is said and not
  asked again. Try again waits whenever the page would not ask (the plan not open at its address, or a save under way),
  shows that it is working, and goes as soon as it may. A plan another account holds says so, with no Try again.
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
dialog, for a plan another account holds). Composed from the product's own: "Event unavailable. The pack compiles
without the event, so it won't reach the event day board." Reused in new places: "Loading event…", "Try again",
"Dismiss", "Describe the event", and the sign-in dialog's claim words.

## What was checked

To be checked on hosted runners, and recorded here from the run's logs: the new and changed cases, each on the default
branch's sources, a planted fault for each rule, the suites beside, the API's PostgreSQL suites through the real
routes, typechecks, lints, the tests that walk the source, and the repository's browser cases that go from the Diary
or the planner to a sheet, or sign a guest in.

## Open

- A client is still refused their own layout's sheet; the planner no longer offers them the button. Whether a client
  may read it is the owner's decision. A sales member or a caterer who owns a layout is refused in the same way, though
  the API would serve them.
- A planner tab left open naming an event since cancelled, which the layout still links, now opens that event's sheet
  ("Not in the Diary yet") where it used to fall back to the live booking.
- The planner's start-up claims a brand-new plan before it has an address (`claimOwnDraft` in `EditorPage.tsx`); a lost
  answer there is not yet recognised as a landed claim.
- A brief is kept only while the page stays open; the reader keeps no copy across a reload.
