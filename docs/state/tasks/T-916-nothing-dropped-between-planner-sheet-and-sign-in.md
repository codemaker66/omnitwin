# T-916: nothing is dropped between the planner, the sheet and sign-in

- Status: built locally; checks run on hosted runners; not pushed.
- Impact: 3. Effort: one day. Dependencies: none. No migration.
- Source: T-798's whole-repository audit, 16 December 2026: five faults where one page hands work to another.

## What a person gets

- **The sheet for the right event.** A layout serves two events; the Diary opens the planner for the later one. Events
  Sheet (and Sheet on a phone) now opens `/hallkeeper/<layout>?eventId=<event>`, so the sheet prints that event's hours
  and its ticks count on that event's day board. Before, it opened the layout alone: the earliest booking's hours, and
  ticks kept for no event. The sheet and its API already ignore an event the layout does not serve.
- **A pack compiled with its event.** A hallkeeper presses Compile in Run of show on a layout already linked to the
  event: the pack is compiled against the event and the board shows it, and the panel says it is attached. Before, the
  panel asked the events route for the link again, which refuses hallkeepers, compiled without the event and said the
  hallkeeper lacked a permission. While the event is still being read, Compile waits ("Loading event…"); if the read
  fails, the panel says the pack will compile without the event and offers Try again.
- **A guest's plan that reaches their account.** After signing in, a claim that fails is said on the planner in the
  sign-in dialog's own words, with Try again. A failure in passing (no connection, the server's own fault) is asked
  again by itself when the connection comes back or the page is shown again. A refusal is said and not asked again.
- **The brief kept.** When reading briefs is switched off or out of allowance, the person's own words stay on the page
  in a read-only box under the note, to read and copy into the form.
- **A client reads the sheet of their own layout.** `/hallkeeper/:configId` admits the client as well as the room
  roles; every other role is admitted or refused as before. The API still decides each sheet: its floor, or the
  layout's owner, and only the floor ticks. With the planner's event carried to it, a client's sheet shows the layout
  alone instead of a failed read of the venue's event record.

## Decisions and why

- The planner carries `?eventId` as it stands, even for an event the layout does not serve: the sheet then says it is
  not linked, and its times fall back as they would without one. Dropping it hid that.
- A link the event already records is the binding, by the compiler's own rule (any link of the layout to the event).
  Nothing is asked of the events route, whose refusal of hallkeepers is kept.
- A failed read of the event does not block Compile: the panel says what compiling now would make, and the person
  decides. A read still on its way does block it, because it will answer in a moment.
- The claim is asked again only for the person and layout it was for, while that layout is still their unclaimed
  draft, one request at a time. A claim whose answer was lost may have landed: asked again, the server answers that
  the plan is claimed, and the plan counts as the person's only if it now reads as theirs. That is never a second
  claim, and never someone else's plan.
- The sheet's route admits the client and nobody else new. A layout can be owned by any signed-in role, and the API
  would serve a sales member or a caterer the sheet of a layout they own; widening the route to every signed-in role
  was not taken here (see Open).
- No new sentence on screen. "Loading event…", "Event unavailable", "Try again", "Dismiss" and the claim and brief
  notes are the product's own words; the one composed note is "Event unavailable. The pack compiles without the event,
  so it won't reach the event day board.", both halves of which the product already says.

## What was checked

On hosted runners: the new and changed cases, each failing on the default branch's sources for its own reason; a
planted fault for each rule; the suites beside; both API PostgreSQL suites through the real routes; the web and API
typechecks; eslint on each touched package; the tests that walk the source; and the repository's own browser cases
that go from the Diary or the planner to a sheet, or sign a guest in.

## Open

- A sales member or a caterer who owns a layout is still turned away by the sheet's route, though the API would serve
  them; so is a platform administrator whose venue role is not a room role. Events Sheet is offered to everyone.
- The planner's start-up claims a brand-new plan before it has an address (`claimOwnDraft` in `EditorPage.tsx`); a lost
  answer there is not yet recognised as a landed claim.
- A brief is kept only while the page stays open; the reader keeps no copy across a reload.
