# T-958: guest figures and failure words that are true

- Status: built and checked on hosted runners; not yet in a pull request.
- Impact: 3. Effort: 1 day. Dependencies: none.
- Source: findings of the December 2026 review of the planner and the platform, taken by goal 22 (T-923) as one batch:
  a number, a sentence or a link that said something untrue or unhelpful to the person reading it.

## What has changed

- **A guest count above 500 stays as typed.** The planner's guest count feeds the questions drafted to the venue, the
  quote request, the staff cost scenario and Fill. Three fields that take it (the Guests and Flow lenses and Fill's "How
  many guests?") cut it to 500, the guest-flow simulation's own limit, so a wedding of 600 asked the venue about 500.
  They now take as many guests as an enquiry may name, 10,000 (`lib/planned-guests.ts`). Two more still cut it, in files
  held by other open pull requests (see Open). The simulation keeps its limit of 500 where its input is built, the Flow lens's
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
    it stands before you try again."

  The request's method and address leave the sentence and stay on the error as `request`, which no screen shows; its
  status, code and details are as they were, so every screen that reads them reads the same. A failure that brings its
  own words is shown with them, as before, except on the screens guests read (the remembered notes page, and the
  allergy note and save of Event details): there the API's catch-alls, its own failure ("Internal server error.") and
  its limit on requests ("Too many requests — please slow down."), are said in the plain words above, from their codes
  (`plainFailureWords`).
- **Screens that put those words inside their own sentence agree with them.** The client says whether the API took a
  change whose answer could not be read (`reachedButUnread`), and gives its words without their own "Try again in a
  moment." (`withoutAnotherGo`) to a screen that says its own next step after them.
  - On these screens a change the API answered 2xx, in a shape the page cannot read, is never told as failed. Such an
    answer comes only when a page meets an answer of a shape newer than it knows: the live API sends what the pages
    read. The front door says "Enquiry sent" over an enquiry the API stored (it answers 201 only once it has), where it
    said "Enquiry not sent. Try again, or call the hall.", so a guest who did as told would have sent it twice. The
    hallkeeper board counts such a Got it as taken and goes on to send the change after it, where it stopped at it and
    said "Couldn’t send that: …" of the change it had not sent. The building checks, the supplier arrivals, the allergy
    note ("Your layout is saved." before it) and venue settings say the client's sentence in place of their own
    "Couldn’t tick that:", "the note was not remembered … Save again to try once more" and "Failed to save venue
    settings". The stock desks keep their own step, a retry of the same command, and add nothing after it. The
    enquiries desk reads the enquiry again after such a status change and shows where it stands (the client's sentence
    if that read fails too), where it said "The status could not be changed. Try again."; a reply recorded so, and an
    opportunity made so, say the client's sentence, where they said "… could not be recorded" or "… could not be
    created. Nothing was changed; try again.", and nobody is toasted that the reply was not. A reference loadout made,
    renamed, captioned, given a photo or reordered goes on as done and is read again, where it said "Failed to create
    loadout" (over a form still filled in) and the like. The planner's failed-save notice still says "Couldn't save",
    and desks this change does not touch may say the same (see Open).
  - Where these screens say their own next step after a failure, they say one: "The note was not removed. That did not
    work (error 502). Try again, or ask the venue's events team to remove it.", "…the note was not remembered. That did
    not work (error 429). Save again to try once more.", "The result is not confirmed. Retry this save before making
    another change. That did not work (error 502).", and on the hallkeeper board "Couldn’t send that: That did not work
    (error 502). Try again in a moment." On the notes page, words that came without a full stop are given one, and an
    expired sign-in is told "The note was not removed. Session expired — please sign in again." alone.
  - The notes page takes the removal route's own answer that the note is not remembered with the account (404
    NOT_FOUND) as the note gone: "No longer remembered with your account. Your next layout at … will not be filled in."
    It said "The note was not removed. That note is not remembered with your account. It may already have been
    removed; reload to see what is kept. Try again, or ask the venue's events team to remove it.", which a guest met by
    doing as the page said after a removal that went through unanswered.
- **The front door's Send keeps the keyboard while it works, and a refusal says what will help.** Send was switched off
  while the enquiry went, and a switched-off button that has the keyboard drops it to the page. It now says it is busy
  (`aria-busy`) and takes no press (`aria-disabled`), as the planner's Send has since T-950, and the form takes one Send
  at a time whatever is pressed; a busy Send draws neither a press nor a hover. A refusal another Send would meet again
  (what it was sent, or the venue it names) says "Enquiry not sent. Please call the hall." with the telephone beside
  it, instead of "Try again". The hourly limit says when the next will be taken, from the wait the API now gives in its
  refusal: "Enquiry not sent: too many enquiries have come from here in the last hour. Send it again in 12 minutes, or
  call the hall." ("in an hour", never too soon, from an API that gives none). When no answer came from the API itself
  (the connection dropped, a bare 5xx from what stands in front of it, or a 2xx that is not its answer), the enquiry may
  have been stored, so it says "No answer came back to say whether this enquiry reached the hall. Please call before
  you send it again." The API's own failure (its 500, or its 503 when no database connection came in time; either comes
  before the enquiry is stored) and a timeout still say "Enquiry not sent. Try again, or call the hall."
- **The API gives the limiter's wait in the body.** A request refused by the rate limiter is answered `{ error, code:
  "RATE_LIMITED", details: { retryAfterSeconds } }`, the same wait as its `Retry-After` header, which a page on another
  origin is not shown. The error normaliser carries the limiter's own `retryAfterSeconds` into the envelope's
  `details`, where the envelope keeps retry facts, only for RATE_LIMITED and only as whole seconds above nothing.
- **Controls that worked switched off now keep the keyboard.** On the screens this change touches, these were switched
  off while they worked, so the keyboard fell to the page when one of them had it: the notes page's Remove, Event
  details' Save, venue settings' Save and Undo changes, the stock editor's Save, its close button and the button beside
  Save, the stock review's Check recorded result and Close and check later, and the enquiries desk's Record reply and
  Cancel. Each now stays a control that says it takes no press (`aria-disabled`), the one at work saying it is busy
  (`aria-busy`), and its handler takes none. Venue settings' Save also kept
  being switched off once its save had gone through and nothing was left to save, so it dropped the keyboard then too;
  it now says it takes no press. The stock editor's counts and storage place turn read-only while a save works (Enter
  in one sends the form), not switched off. When a removed note's card leaves the notes page, the keyboard goes to the
  page's heading, and the line that says it was removed says so once. Venue settings says a refused save once, in its
  alert, not again in a toast, and toasts only someone who has left the desk.
- **Event details waits for the API.** It gave up on a save after 15 seconds and said "The server did not answer in
  time. This may not be saved", while the API may wait up to 20 seconds for a database connection and then store the
  save and answer, until its socket's 30. It now waits 32 seconds.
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
- A screen that frames the client's words keeps its own next step and drops the client's, rather than the other way
  round: its own step says how (Save again, Retry this save, ask the events team), and the stock desks' retry of the
  same command is the safe one. A change the API took is said in the client's sentence alone, with the screen's own
  facts before it ("Your layout is saved.") and nothing after it.
- The front door says its own words for every failure and never the API's. Which failure it is comes from the status
  and whether the API itself answered (its answers carry a code): no answer, a bare 5xx and a 2xx that is not the API's
  may have stored the enquiry and are told so; the API's own 5xx and a timeout are offered another go; 429 says when;
  any other 4xx points to the telephone.
- The limiter's wait travels in the envelope's `details`, where the envelope keeps retry facts (`lib/errors.ts`), not
  as a field of its own beside `error` and `code`, so the envelope keeps its one shape. The normaliser carries it, as
  the limiter's own builder (in the API's `index.ts`) already gives it and that file is held by other open pull
  requests.
- The API's catch-all words are said plainly on the screens guests read; the staff desks keep showing the API's words
  as before.
- A control that is working says so (`aria-busy`) and takes no press (`aria-disabled`, and its handler refuses), as
  T-950 did for the planner's Send, and is never switched off then: a switched-off control that has the keyboard drops
  it. A control with nothing to do in a state that a press of its own leads to (venue settings' Save once saved, the
  stock editor's Save beside a changed record) is treated the same. Fields whose Enter starts the work turn read-only.
- Event details waits past the API's socket limit (30 s), not only past the 20 s deadline for a connection: after its
  last connection a request may still work and write its answer until the socket closes.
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
  finding (the failure words, the client's and the hallkeeper board's, 42 of 92; the guest figure 13 of 36; the Flow
  lens's assumption 3 of 10; the standing reception 4 of 48; the chairs 4 of 14; the room, the front door's answer and
  its Send 20 of 86).
- The cases for the screens that frame the client's words and for the front door's Send, with the source files of this
  change's earlier version put back: the client's two new readings of an error and the hallkeeper board's Got it 18 of
  92, the front door's Send and its words 9 of 53, the desks that frame the client's words 13 of 122. Cases that held
  already (a bare 502 or a timeout on the front door is offered another go) pass on both.
- With the change: 21 files, 432 cases, none failing.
- Every web test file that imports a changed module or names its words: 202 files, 5,549 cases, none failing.
- Lint of the changed files; the web typecheck of `src` and of `e2e`: clean.
- The lane's cases (12 files, 289 cases) ten times over beside three busy processes: no failure in any run.
- Sixty-two planted faults, one decision each: a field cutting the count to 500 again, the planner's limit one short
  of the enquiry's, the simulation losing its own limit or its assumption giving the 500 as the event's count, a
  standing reception read as seated, the chairs blamed on the room and the other way round, the chairs blamed where
  the room is short as well, a stock figure in the chairs' line, the request's address back in the sentence, its
  number, issues, code or request lost, a change told to try again blind, a read told it reached us or taken for a
  change the API took, the client's own ask left on, a refusal told to try again, a timeout not told to wait, the
  board asking twice, stopping at a Got it the API took or leaving it waiting, the front door telling a stored enquiry
  it was not sent, a refusal or the hour told to try again, the hour without its time or rounded down, Send switched
  off, taking a second press or staying busy after a refusal, a busy Send drawn pressed, the notes page, the dietary
  note or the stock desks asking twice, the notes page's words left without their full stop, the dietary note, a tick
  or an arrival said to have failed when the API took it, the stock desks giving two steps, venue settings toasting a
  failure, free text taken as a room, the link's token in the address, another venue's room carried, the room not
  filed or not named, the front door answering for another room or calling the plan's room big enough, the letter
  dropping or misplacing the size sentence, the plan page's private head lost: every one caught.
- As drawn: a production build opened in Chromium against a stand-in API, before (master `35aaf10c1`) and after, at
  1366 by 641 and at 390 by 844. From a plan of the Robert Adam Room the form said "The Grand Hall is the right scale"
  and wrote "The Grand Hall looks the right scale for our numbers."; it now says "the Robert Adam Room is published
  for 60, fewer than your number.", "The Grand Hall (180) would hold you." and writes "We've been looking at a plan of
  the Robert Adam Room. We know we're beyond its published capacity and would value your advice." A wedding of 600
  typed in the Guests lens became 500 and asked the venue about 500; it now stays 600. A standing reception of 200 at
  poseur tables read "Short 200 seats for 200 guests — add seating or reduce the count."; it now reads "Standing
  reception for 200 guests, with no seats placed." under a "Standing" chip.
- The front door's Send, pressed from the keyboard, in the same browser at both sizes. While the API took five seconds
  and then failed with a bare 503, the keyboard was on the bare page at every reading before the change, and after the
  refusal too; it now stays on Send ("Sending…", busy, not switched off) and is still there beside "Enquiry not sent.
  Try again, or call the hall.". Answered 201 in a shape the page could not read, the guest was told "Enquiry not sent.
  Try again, or call the hall."; now "Enquiry sent", with the keyboard on the confirmation. Refused for the hour, the
  guest was told to try again; now "…Send it again in 12 minutes, or call the hall."
- A client's remembered allergy notes, in the same browser at both sizes, whose removal met a bare 502: "The note was
  not removed. Request failed (HTTP 502). Try again, or ask the venue's events team to remove it." is now "The note was
  not removed. That did not work (error 502). Try again, or ask the venue's events team to remove it." The other
  screens that frame the client's words are proved by their cases, not drawn.

## Open

- Whether poseur tables with a few loose chairs are a standing reception (read against the reception figure, with "with
  40 seats placed") or theatre, as today. Default until the venue decides: theatre.
- The 2D plan page's guest stepper (`pages/BlueprintPage.tsx`) and the heads-up chrome's event sheet
  (`components/planner-hud/HudSheets.tsx`) still cut the count to 500, so with 600 set elsewhere a press of "more
  guests" there, or a count typed there, comes out as 500. Their files are held by other open pull requests; each needs
  the same one-line change as the lenses (`MAX_PLANNED_GUESTS`).
- The planner's failed-save notice (`pages/EditorPage.tsx`, held by another open pull request) builds "Couldn't save —
  {message}. Your changes are held in this tab until they save: press Retry, …", so a message that ends in a full stop
  shows two, as every message the API words itself already did. For a save whose answer could not be read it reads
  "Couldn't save — It reached us, but the answer could not be read. Reload to see where it stands before you try
  again.. Your changes are held in this tab until they save: press Retry, …": "Couldn't save" though the API has the
  save, and "Reload" beside "press Retry". Its holder can say the client's sentence alone when `reachedButUnread`, as
  the screens above do, and drop the second stop as the Ops lens does (`/[.!?]$/`).
- A 2xx answer that is not JSON at all (a page of HTML from a proxy) is not caught by the client, so a screen that shows
  an error's message shows the browser's own "Unexpected token '<' …". It was so before this change. The front door no
  longer shows it: it says the enquiry may have reached the hall.
- The comment beside the limiter's builder in the API's `index.ts` still says its body "stays `{ error, code }`"; the
  normaliser now adds `details`. That file is held by other open pull requests.
- The Slate (the planner's second and heads-up chromes, behind `?chrome=`; not the default) still reads 20 poseur tables
  for 200 guests as a dinner 200 short of seats: `slate-facts.ts` does not read poseurs as the Guests lens now does.
- Controls on screens this change touches that are still switched off while they work, so the keyboard falls to the
  page from the one pressed: the enquiries desk's status buttons ("Start review", "Approve…" and the rest, in
  `enquiries/EnquiryPanel.tsx`, which this change does not touch), and the reference loadouts' buttons (Create and
  Cancel on the new-loadout form; the name's and a caption's Save, a photo's move and remove, and delete). Each was so
  before this change; their words for a change the API took are fixed here, their buttons are not.
- The front door's confirmation is a status region inserted with its words and then given the keyboard, which some
  screen readers may say twice. It was so before this change.
- Desks this change does not touch may still tell a change the API took, whose answer could not be read, that it
  failed. The reviews desk's start of a review is one: "The review could not be started. Nothing was changed; try
  again." (`components/dashboard/ReviewsView.tsx`).
- The question drafted to the venue writes a large count without a thousands separator ("10000 guests") where the
  quote beside it writes "10,000".
- Attaching the shared plan itself to the enquiry needs the public enquiry route and comes with the platform's share
  screen.
