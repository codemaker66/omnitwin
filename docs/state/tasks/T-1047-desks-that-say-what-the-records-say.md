# T-1047: prices, deals, stock and notifications say what the records say, and a cancelled event's sheet says so on paper

- Status: In progress.
- Impact: 3. Effort: small repairs, one area each. Dependencies: T-1045 (the setup sheet's page), T-1043 (the pipeline and the
  prices). No database change, no new route.
- Source: faults already on the project's own list, each read again on the current code before it was taken up. Built in cloud
  sessions as [T-1041](T-1041-small-fixes-from-cloud-sessions.md) describes, read whole here, and by a second reader.

## What changed

**On the setup sheet of an event that is no longer going ahead** (`pages/HallkeeperPage.tsx`, `services/hallkeeper-pdf-v2.ts`)
- The PDF and the browser's print say it, where the page on screen already did. A sheet printed before the cancellation cannot.
- Any sheet says when it could not check its room, and speaks of furniture only where the event's layout is on screen.

**On the event day's own page** (`pages/EventDayOpsPage.tsx`)
- A press stays on screen until it is answered, and one that was not taken says why: "It is Done already: it was changed elsewhere
  first." A colleague's later change stands over a press still on its way.
- Every press ends at what the server last told: one that waits for a signal, one whose answer could not be read and one that was
  not saved are each drawn as they stand. The keyboard keeps its place after an answer that could not be read.
- What waits is sent again every 30 seconds while the page is open. It waited until the page was opened again, the connection was
  reported back, or somebody pressed Sync. A device that says it is offline waits for its connection, as before.

**On the Day Board** (`requests/RequestsProvider.tsx`, `hallkeeper/lib/use-opened-place.ts`), two things left open by T-1054
- On a phone, closing what a request had opened brings its line back into the window, below the staff header. The keyboard went to
  a line that could stand above it. Closed by a colleague's act, the page stays where it is.
- Where every answer takes longer than the 30 seconds between two questions, the list of requests still arrives. Each new question
  set the one before it aside, so nothing ever landed.

**On the prices desk** (`dashboard/pricing`)
- A rate by guest numbers shows the bands it charges, and no base price that nobody pays. Its form says so and leaves the price
  and the minimum as they are stored.
- A dated rate says every rate it replaces, and the dates on which another one is charged in its place. Two rates for the same dates
  are charged together, so each says what it replaces.

**On the pipeline**
- A save, a refusal or a new deal that answers late reads the stage that is pressed now. It drew the deals of the stage left
  behind under the one still pressed.
- A deal's timeline has one entry for its start: who opened it, and whether it came from an enquiry. The server's own record of
  it was drawn as a move to New and as a note nobody wrote.
- An opportunity is made only from an enquiry that was sent and that asks to book. Its first step is due tomorrow at noon by the
  venue's own clock.

**On the stock desk**
- A reservation can be approved or revoked only from a period that the server records a decision from. Elsewhere the desk says
  why, and from which period it can be revoked, before anybody writes a reason.

**In the notifications list**
- Marked as read, a full list goes on to the next ones. "Nothing is waiting" is said only when the server has said so.

**On the enquiries desk** (`dashboard/enquiries`)
- A request to join the venue's workspace tells the venue's own administrators to invite the person from Team, with a link there. A
  colleague reads who can. It sent everybody to Venviewer's administrators.
- With no room chosen, a free room whose capacity nobody has recorded is named as that. It was counted as too small.

**While a photograph uploads**
- A screen reader hears once that a photograph is uploading, and not every percent.

**In the tool that builds a surveyed room**
- A survey file name that is too long, two walls with one survey name and an edit on a wall that is never drawn are refused before
  the room is built, with what is wrong.

**About an enquiry somebody signed in has written** (`routes/enquiries.ts`)
- Once it is sent, a late edit no longer changes it. A day that does not exist, and more guests than the public form takes, are
  refused with the field and the reason.

**On the server**
- A processing job that the database refuses is closed at once. It stayed claimed until its time ran out.
- The email that says nobody has picked up a request links to the venue's own site.
- A setting that would close the enquiry form or stop mail without a word is named in the log when the server starts.
- The demo data is loaded whole or not at all, for any week that is named, on the venue's own clock; a second run says that it
  is there already.

**Notes put right**: the runbook says who hears about an enquiry and where a reply goes.

## New sentences on a screen

- Event day: "It is Done already: it was changed elsewhere first."; "Task not updated: it was changed elsewhere first, and is now
  Done. If Blocked is still right, choose it once more."; "… your session has ended. Sign in again, then choose it once more.";
  "… your account cannot change this event's tasks. Ask a colleague who can."; "… it is no longer on this event's list. Ask whoever
  manages this event's plan."; "… the server did not accept it. Choose it once more to try again."; "Task saved on this device. It
  is sent once the change before it has been answered."
- Setup sheet: "The requested event is no longer going ahead." (on paper too); "The room could not be checked. Retry context in
  Keep in view above to see its drawing."
- Prices: "This rate charges by its guest bands. Up to 50 guests: £500; … More guests pay the last band." (with one band: "More
  guests pay the same."); "The bands, and how it is charged, cannot be changed here. To charge something else, add a new rate and
  retire this one."; "This rate is set to charge by guest bands. It has no guest bands, so quotes and estimates do not use it.";
  "Its guest bands could not be read."; "… takes the place of this rate, because it is for fewer dates."; "…, except on the dates
  below."
- Pipeline: "… opened the deal from an enquiry."; "This enquiry has not been sent yet, so it cannot become an opportunity."; "This
  request asks to book nothing, so no opportunity is made from it."
- Stock: "This period starts in the past, or before the stock records for it begin, so no reservation can be approved or revoked
  from it. Any decision already made is in the history below.", and where one is approved: "To revoke this reservation, assess a
  period that starts after now and overlaps its approved times."
- Enquiries: "If they work for this venue, invite them from Team with their email address. Nothing is emailed from here."; "The
  venue's administrators invite people to its team, from Team. Nothing is emailed from here."; "Free, capacity not recorded: …";
  "No room was chosen. By the published figures, no room that seats 300 for dinner is free that day. Free, with no capacity
  recorded: …. The email does not mention it."

## Left as it is, and known

- A venue misspelt in the list of open enquiry forms is not named in the log: its form is closed and nothing says so.
- No page of the site edits a signed-in person's enquiry today. The two routes are open to any account, so they are held.
- The desk no longer offers an opportunity on a draft. Where the server still refuses one, because the enquiry asks to book nothing,
  the desk says that nothing was changed and does not show the server's reason.
- A notification that could not be marked as read, on a list that is otherwise a full page of read ones, has no case of its own.
- If the clock passes the start of a period while a reservation is open, the server still refuses it, as before; the desk says
  so and keeps the reason.

## Checked

On hosted runners. The first four on this change joined with T-1043, the change it stands on, before master's last three landings at that
time; the rest on the join with all of them. The room captures page was built and checked with it and has moved to T-1048, which needs
the graphics card as that page does: the figures are from before that move.

- The whole web suite (24,335 tests), the types (4,879), the 20 changed server test files (717) and the surveyed rooms' own tests (262, 3 of
  them skipped).
- 214 browser cases on the pages it changes, the stored pictures among them.
- 22 states of the changed screens drawn before and after, on a phone and at a desk, and the changed ones looked at.
- Mistakes planted one at a time in the changed code, 165 over three rounds as it was built. Ten got away at first: one changes nothing
  that anybody sees, three were asked of the wrong test, and for the other six a test was added or made sharper. Those nine were planted
  again, and all were caught.
- Every database gate (2,667), event access (72) and integration (49).
- Types and lint of every package, the guard tests (671), and the 23 changed web test files, 1,373 tests, three runs at once.
- The changed web test files on a pretended busy machine, where every step of a page takes longer. The first time two tests looked too
  early, and one gap was the page's own: an answer that landed right after a deal was opened asked for one row too few. Both tests
  wait now, and the page counts its rows as it draws them. Then on master with part 3 of T-1055 on it: 22 files, 1,348 tests,
  twice, all green; the old way put back once was caught. Types and lint of every package and the 671 guard tests there too.
- Each of the five everyday journeys against the real API; the Day Board's phone case three times in a row; and where the request's line
  stops, measured with the rule and without it.

Not done: no email was sent and no live setting was read or changed. The demo data was loaded into throwaway databases only.
