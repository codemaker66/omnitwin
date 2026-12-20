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
  (`lib/planned-guests.ts`). The simulation keeps its limit of 500 where its input is built, and the Flow lens's
  "Simulated agents" says how many it ran with.
- **A standing reception is said as one.** With poseur tables and no seated layout on the floor, the Guests lens and
  the Evidence lens said "Short 200 seats for 200 guests — add seating or reduce the count." They now say "Standing
  reception for 200 guests, with no seats placed." (or "with 40 seats placed"), the chip reads "Standing", and the seat
  balance is not shown. A seated layout with poseur tables beside it is still read as seated.
- **When the hall's chairs run out, theatre rows say so.** Fill's line under the rows said "Room for 300 at this
  spacing" when it was the hall's own chairs, not the room, that stopped them, and "There is no room for this layout at
  this spacing" when not one row could be set from the chairs the store holds. It now says "The hall's own chairs run
  out before every guest has a seat", or "before the first row is set", with no count of chairs: stock figures are for
  staff.
- **A failure that brings no words of its own is said plainly.** The API client gave every screen "Request failed
  (HTTP 429)." for a bare status and "Server returned an unexpected response shape for POST /public/configurations/…"
  for an answer it could not read. They are now "That did not work (error 429). Try again in a moment." and "Something
  went wrong at our end. Try again in a moment." The request's method and address leave the sentence and stay on the
  error as `request`; its status, code and details are as they were, so every screen that reads them reads the same.
  A failure that brings its own words is shown with them, as before.
- **Asking about a date from a shared plan names the room.** "Ask about a date" on a view-only plan of a Trades Hall
  room opens the front door's form at `/?room=grand-hall#enquire`. The form takes only one of the six rooms the venue
  publishes from the address, never free text; the letter says "We were sent a plan of the Grand Hall." in place of
  a suggested room, and the enquiry is filed under that room. The plan's id and the link's token never go
  into the address. A plan of another venue, or of a room the hall does not publish, and the page for a link that no
  longer works open the form as before.
- The view-only plan page uses the shared private-page head (`lib/guest-list/use-private-page-head.ts`) instead of a
  copy of it.

## Decisions

- One limit for every field that takes the planner's guest count, the enquiry's own (`GUEST_ENQUIRY_LIMITS.guestCount`),
  so nothing the planner takes can be refused when it is sent. Each field keeps its own behaviour within it.
- The two sentences are the ones the plan proposed, with their full stops. The planner's failed-save notice puts its
  own full stop after the message, so it now shows two after "Try again in a moment" when a save's answer cannot be
  read, as it already did after every message the API words itself. That notice is in `EditorPage.tsx`, which this
  change does not touch.
- The method and address stay on the error, out of the sentence, in a field of their own rather than in `details`,
  which screens read as the API's own details.
- The room travels as its published name only, read back through `isPublishedRoomSlug`; the API files an enquiry
  naming a room it does not have under no room, so an older address can never cost an enquiry.

## Checked

On GitHub's hosted Linux runners, on this change as one commit on master `64547b5df`:

- The new and changed cases, finding by finding, with master's own source files put back: they fail, each for its
  finding (the failure words 14 of 53, the guest figure 13 of 36, the standing reception 5 of 48, the chairs 4 of 13,
  the room 8 of 68). With the change: 13 files, 246 cases, none failing.
- Every web test file that imports a changed module or names its words: 158 files, 4,643 cases, none failing.
- Lint of the changed files; the web typecheck of `src` and of `e2e`: clean.
- The guest-figure cases ten times over beside three busy processes: no failure in any run.
- Twenty-five planted faults, one decision each (a field cutting the count to 500 again, the planner's limit one short
  of the enquiry's, the simulation losing its own limit, a standing reception read as seated, the chairs blamed on the
  room and the other way round, a stock figure in the chairs' line, the request's address back in the sentence, its
  number, issues, code or request lost, free text taken as a room, the link's token in the address, another venue's
  room carried, the room not filed or not named, the plan page's private head lost): every one caught.
- As drawn: a production build opened in Chromium against a stand-in API, before and after, at 1366 by 641 and at 390
  by 844. A standing reception of 200 at poseur tables read "Short 200 seats for 200 guests — add seating or reduce the
  count." with a seat balance of "200 short"; it now reads "Standing reception for 200 guests, with no seats placed."
  under a "Standing" chip. "Ask about a date" on a shared plan of the Grand Hall went to `/#enquire` and the letter
  said "The Grand Hall looks the right scale for our numbers."; it now goes to `/?room=grand-hall#enquire` and the
  letter says "We were sent a plan of the Grand Hall."

## Open

- The 2D plan page's guest stepper (`pages/BlueprintPage.tsx`) still cuts the count to 500 when pressed. That file is
  held by another open pull request.
- The planner's failed-save notice and its place on a phone are `EditorPage.tsx`'s, as is the load-failure screen's
  own wording.
- Attaching the shared plan itself to the enquiry needs the public enquiry route and comes with the platform's share
  screen.
