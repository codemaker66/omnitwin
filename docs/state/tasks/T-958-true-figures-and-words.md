# T-958: guest figures and failure words that are true

- Status: built and checked on hosted runners; not yet in a pull request.
- Impact: 3. Effort: 1 day. Dependencies: none.
- Source: findings of the December 2026 review of the planner and the platform, taken by goal 22 (T-923) as one batch:
  a number, a sentence or a link that said something untrue or unhelpful to the person reading it.

## What has changed

- **A guest count above 500 stays as typed.** The planner's guest count feeds the questions drafted to the venue, the
  quote request, the staff cost scenario and Fill. Four fields that take it (the Guests and Flow lenses, the event sheet
  of the heads-up chrome and Fill's "How many guests?") cut it to 500, the guest-flow simulation's own limit, so a
  wedding of 600 asked the venue about 500. They now take as many guests as an enquiry may name, 10,000
  (`lib/planned-guests.ts`). The simulation keeps its limit of 500 where its input is built, the Flow lens's
  "Simulated agents" says how many it ran with, and its assumptions record the event's own count beside the 500 it
  walks ("600 (500 simulated, the simulation's limit)") instead of giving 500 as the event's count.
- **A standing reception is said as one.** With poseur tables and no seat on the floor, the Guests lens and the
  Evidence lens said "Short 200 seats for 200 guests — add seating or reduce the count." They now say "Standing
  reception for 200 guests, with no seats placed.", the chip reads "Standing", and the seat balance is not shown. A
  seated layout with poseur tables beside it is still read as seated. So are poseur tables with loose chairs among
  them: one chair makes the floor theatre, read against the theatre figure (see Open).
- **When the hall's chairs run out, theatre rows say so.** Fill's line under the rows said "Room for 300 at this
  spacing" when it was the hall's own chairs, not the room, that stopped them, and "There is no room for this layout at
  this spacing" when not one row could be set from the chairs the store holds. When the room has space for every guest
  it now says "The hall's own chairs run out before every guest has a seat", or "before the first row is set", with no
  count of chairs: stock figures are for staff. When the room falls short as well, it still says what the room takes
  ("Room for … at this spacing"), since more chairs would not seat everyone; the line beside it says the chairs ran
  out.
- **A failure that brings no words of its own is said plainly, and asks for another go only where one can help.** The
  API client gave every screen "Request failed (HTTP 429)." for a bare status and "Server returned an unexpected
  response shape for POST /public/configurations/…" for an answer it could not read. Now:
  - a bare 408, 425, 429 or 5xx: "That did not work (error 429). Try again in a moment.";
  - any other bare status, a refusal that another go would meet again: "That did not work (error 403).";
  - an answer to a read that the page cannot read: "Something went wrong at our end. Try again in a moment.";
  - an answer to a change (POST, PUT, PATCH, DELETE) that the page cannot read: the API answered 2xx, so it has the
    change, and the words never ask for it blind: "It reached us, but the answer could not be read. Reload to see where
    it stands before you try again." An enquiry form whose Send went through is no longer told to send it again.

  The request's method and address leave the sentence and stay on the error as `request`, which no screen shows; its
  status, code and details are as they were, so every screen that reads them reads the same. A failure that brings its
  own words is shown with them, as before. The hallkeeper board's "Couldn’t send that: …" adds its own "Try again."
  only when those words do not already ask for one, so it no longer says it twice after "Try again in a moment".
- **Asking about a date from a shared plan names the room, and answers for it.** "Ask about a date" on a view-only plan
  of a Trades Hall room opens the front door's form at `/?room=grand-hall#enquire`. The form takes only one of the six
  rooms the venue publishes from the address, never free text, and the enquiry is filed under that room. The line
  above the letter answers for that room ("For 100 seated for the wedding breakfast, the Robert Adam Room is published
  for 60, fewer than your number." then "The Grand Hall (180) would hold you."), not for a room the form would have
  suggested. The letter says "We've been looking at a plan of the Robert Adam Room.", true for whoever drew the plan as
  much as for whoever was sent it, and adds "We know we're beyond its published capacity and would value your
  advice." when the room is too small. The plan's id and the link's token never go into the address. A plan of another
  venue, or of a room the hall does not publish, and the page for a link that no longer works open the form as before.
- The view-only plan page uses the shared private-page head (`lib/guest-list/use-private-page-head.ts`) instead of a
  copy of it.

## Decisions

- One limit for every field that takes the planner's guest count, the enquiry's own (`GUEST_ENQUIRY_LIMITS.guestCount`),
  so nothing the planner takes can be refused when it is sent. Each field keeps its own behaviour within it.
- The client knows the request's method, so the words for an answer it cannot read follow it: a read can safely be
  asked again, a change cannot. The status, code and details are unchanged, so the screens that already treat
  `RESPONSE_VALIDATION_ERROR` as recorded (the requests desk, the slot observations) behave as before.
- "Try again in a moment" only where waiting can mend the failure (408, 425, 429, 5xx), never after a refusal.
- The method and address stay on the error, out of the sentence, in a field of their own rather than in `details`,
  which screens read as the API's own details.
- The room travels as its published name only, read back through `isPublishedRoomSlug`; the API files an enquiry
  naming a room it does not have under no room, so an older address can never cost an enquiry. The shared plan page
  carries no venue id, so whether a plan is of Trades Hall is read from the venue's name ("Trades Hall…"): right while
  Trades Hall Glasgow is the only venue, and to be read from the venue's id once a second venue publishes rooms.
- Poseur tables with loose chairs stay theatre, as the planner reads every floor against the venue's figures: reading
  them as a standing reception would also move the published figure the floor is read against, from theatre to
  reception, which is the venue's decision.

## Checked

On GitHub's hosted Linux runners, on this change as one commit on master `35aaf10c1`:

- The new and changed cases, finding by finding, with master's own source files put back: they fail, each for its
  finding (the failure words, the client's and the hallkeeper board's, 25 of 75; the guest figure 13 of 36; the Flow
  lens's assumption 3 of 10; the standing reception 4 of 48; the chairs 4 of 14; the room and the front door's answer
  12 of 74). With the change: 14 files, 281 cases, none failing.
- Every web test file that imports a changed module or names its words: 161 files, 4,742 cases, none failing.
- Lint of the changed files; the web typecheck of `src` and of `e2e`: clean.
- The guest-figure cases ten times over beside three busy processes: no failure in any run.
- Forty planted faults, one decision each: a field cutting the count to 500 again, the planner's limit one short of
  the enquiry's, the simulation losing its own limit or its assumption giving the 500 as the event's count, a
  standing reception read as seated, the chairs blamed on the room and the other way round, the chairs blamed where the
  room is short as well, a stock figure in the chairs' line, the request's address back in the sentence, its number,
  issues, code or request lost, a change told to try again blind, a read told it reached us, a refusal told to try
  again, a timeout not told to wait, the board asking twice, free text taken as a room, the link's token in the
  address, another venue's room carried, the room not filed or not named, the front door answering for another room
  or calling the plan's room big enough, the letter dropping or misplacing the size sentence, the plan page's private
  head lost: every one caught.
- As drawn: a production build opened in Chromium against a stand-in API, before and after, at 1366 by 641 and at 390
  by 844 (on master `c025c6ef1`, which differs from `35aaf10c1` only in the sales desks). From a plan of the Robert
  Adam Room the form said "The Grand Hall is the right scale" and wrote "The Grand Hall looks the right scale for our
  numbers."; it now says "the Robert Adam Room is published for 60, fewer than your number.", "The Grand Hall (180)
  would hold you." and writes "We've been looking at a plan of the Robert Adam Room. We know we're beyond its published
  capacity and would value your advice." A wedding of 600 typed in the Guests lens became 500 and asked the venue about
  500; it now stays 600. A standing reception of 200 at poseur tables read "Short 200 seats for 200 guests — add seating
  or reduce the count."; it now reads "Standing reception for 200 guests, with no seats placed." under a "Standing" chip.

## Open

- Whether poseur tables with a few loose chairs are a standing reception (read against the reception figure, with "with
  40 seats placed") or theatre, as today. Default until the venue decides: theatre.
- The 2D plan page's guest stepper (`pages/BlueprintPage.tsx`) still cuts the count to 500 when pressed, so with 600
  set elsewhere a press of "more guests" lowers it to 500. That file is held by another open pull request.
- The planner's failed-save notice (`pages/EditorPage.tsx`, held by other open pull requests) builds "Couldn't save —
  {message}. Your changes are held in this tab until they save: press Retry, …", so a message that ends in a full stop
  shows two, as every message the API words itself already did, and for a save whose answer could not be read it says
  "Couldn't save" though the API has the save. Its holder can drop the second stop as the Ops lens does (`/[.!?]$/`).
- The question drafted to the venue writes a large count without a thousands separator ("10000 guests") where the
  quote beside it writes "10,000".
- Attaching the shared plan itself to the enquiry needs the public enquiry route and comes with the platform's share
  screen.
