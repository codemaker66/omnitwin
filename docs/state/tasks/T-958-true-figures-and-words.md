# T-958: guest figures and failure words that are true

- Status: built, joined with master `dc8757ad2` and checked on hosted runners; in review.
- Impact: 3. Effort: 1 day. Dependencies: T-963, which words the front door's failures too and is on master. Web only:
  no API change, no migration.
- Source: findings of the December 2026 review of the planner and the platform, taken by goal 22 (T-923) as one batch:
  a number, a sentence or a link that said something untrue or unhelpful to the person reading it.

## What has changed

- **A guest count above 500 stays as typed.** The planner's guest count feeds the questions drafted to the venue, the
  quote request, the staff cost scenario and Fill. Three fields that take it (the Guests and Flow lenses and Fill's "How
  many guests?") cut it to 500, the guest-flow simulation's own limit, so a wedding of 600 asked the venue about 500.
  They now take as many guests as an enquiry may name, 10,000 (`lib/planned-guests.ts`). Two more still cut it, in files
  held by other open pull requests (see Open). The simulation keeps its limit of 500 where its input is built, and its
  assumptions record the event's own count beside the 500 it walks ("600 (500 simulated, the simulation's limit)")
  instead of giving 500 as the event's count. The Flow lens draws its figures and assumptions only for a room whose
  doors are recorded, and no room's are yet, so nobody reads that line today.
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
- **A failure that brings no words of its own is said plainly, and asks for another go only where one can help and can
  do no harm.** The API client gave every screen "Request failed (HTTP 429)." for a bare status, "Server returned an
  unexpected response shape for POST /public/configurations/…" for an answer it could not read, and the browser's own
  "Unexpected end of JSON input" for an answer cut short. Now:
  - a bare 425 or 429, or a bare 408 or 5xx to a read: "That did not work (error 429). Try again in a moment.";
  - a bare 408 or 5xx to a change (POST, PUT, PATCH, DELETE), which can follow one that was made: "No clear answer came
    back (error 502). It may or may not have gone through.";
  - any other bare status, a refusal that another go would meet again: "That did not work (error 403).";
  - a read whose answer the page cannot read, was cut short or is no JSON: "Something went wrong at our end. Try again
    in a moment.";
  - a change whose answer the page cannot read: the API answered 2xx, so it has the change, and the words never ask for
    it blind: "It reached us, but the answer could not be read. Reload to see where it stands before you try again.";
  - a change whose answer was cut short, or is a page from something in front of the API: "No clear answer came back.
    It may or may not have gone through."

  A 5xx that carries no code is not the API's (it gives each of its failures one), so its words ("Application failed to
  respond") are not shown. The request's method and address leave the sentence and stay on the error as `request`,
  which no screen shows; its status, code and details are as they were. A failure that brings its own words is shown
  with them, as before, except on the screens guests read (the remembered notes page, and the allergy note of Event
  details): there the API's catch-alls, its own failure ("Internal server error.") and its limit on requests ("Too many
  requests — please slow down."), are said in the plain words above, from their codes (`plainFailureWords`).
- **The front door says "Enquiry sent" over an enquiry the API stored, and asks for another Send only where one can
  help.** An answer it cannot read to an enquiry the API took (it answers 201 only once it is stored) was told as "No
  answer came back … Please call before you send it again."; it is "Enquiry sent". A refusal another Send would meet
  again (what it was sent, or the venue it names) was told "Enquiry not sent. Try again, or call the hall."; it is
  "Enquiry not sent. Please call the hall." The rest of its words are T-963's: which limit was met and when to send
  again, "No answer came back …" for everything that can follow a stored enquiry, and "An earlier one you sent may have
  arrived."

  Send was switched off while the enquiry went, and a switched-off button that has the keyboard drops it to the page.
  It now says it is busy (`aria-busy`) and takes no press (`aria-disabled`), as the planner's Send has since T-950, and
  the form takes one Send at a time whatever is pressed. It no longer wears the browser's own two-tone border: the
  page's other green buttons are links and never had one. The page's focus outline squares the corners of what it is
  drawn round, so Send, which now keeps the keyboard after a failure, would have stayed a square block beside a round
  one: it keeps its shape under the outline, and so does "Copy the enquiry" beside it.
- **The staff's desks say whether a change was made, may have been made or was refused.** Only a refusal (a 4xx but not
  a timeout) is told as "could not" or "Nothing was changed". Where no clear answer came the desk looks for the change
  where it can be read, and makes a second press safe or says that it is:
  - Enquiries, "Record a reply": "No clear answer came, so this reply may or may not be recorded. You can record it
    again: only the earliest is kept." It said "The reply could not be recorded. Nothing was changed; try again." The
    status changes and "Create opportunity" on the same desk are T-1003's, and are as it left them.
  - Reference loadouts: a loadout that no answer came to is looked for on the room's list; found, it is "on the list";
    not found, "No clear answer came, so “…” may or may not have been made. Try again: it is made only if the list
    does not show it.", and the next press looks again before it makes one. A second press made a second loadout
    before, whatever the list showed. "New loadout" also works while the list loads and after it failed: what stood on
    it is not known then, so a loadout of that name is not taken for the new one. The page says that it may be an
    older one, and only a further press makes another. When an earlier press turns out to have made it and the
    description has been changed since, the form stays open with it and says that it is not saved. Neither field takes
    typing while a create works: what was typed then was in neither the loadout nor the form. The look for a create
    gives up after fifteen seconds, as the form cannot be closed meanwhile. A name, order, removal or deletion is
    looked for in the loadout read again, and is told in doubt only when it is not there; captions and added photos
    are T-1022's, and are as it left them. A removal the API answers "not there" to is taken as done, but for a photo
    only once the loadout has been read: the API answers the same when it is the loadout that is gone, and a deleted
    loadout keeps its photos. Back works while a change is saving: once the page is left, a change still in doubt is
    said in a notice instead, by name, to the person who made it alone, and it stays until it is dismissed ("No clear
    answer came to say whether “Dinner reset reference” was renamed “Wedding reset”"). The notice about a reply whose
    recorder has moved on stays in the same way.
  - Stock: "The result is not confirmed. Retry this save before making another change.", which sends the same command
    the API answers once, is followed by the reason and no second next step.
  - The hallkeeper's board: a Got it the API took is counted, though its answer could not be read, and the change after
    it is sent; one that no clear answer came to is told "No clear answer came back (error 502). It may or may not have
    gone through. Try again.", never "Couldn’t send that". The building checks and the supplier arrivals say the same
    in place of "Couldn’t tick that".
- **The remembered notes page tells a removal truly.** "The note may not have been removed. No clear answer came back
  (error 502). Try again, or ask the venue's events team to remove it."; a refusal says "The note was not removed.",
  why, and that one next step; an expired sign-in only "please sign in again". The route's own answer that the note is
  not on the account (404 NOT_FOUND) is taken as the note gone: "No longer remembered with your account. Your next
  layout at … will not be filled in." It said "The note was not removed." of a removal that had gone through
  unanswered. When a removed note's card leaves, the keyboard goes to the page's heading.
- **Event details says of its allergy note that it "may not have been" remembered or removed** where no clear answer
  came, with "Save again to try once more." once; and of one the API took: "Your layout is saved. The note reached us,
  but the answer could not be read. Reload to see whether it is remembered before you save again." A note the API
  answers is no longer on the account (404 NOT_FOUND) is taken as removed, as on the notes page: a second Save after a
  lost answer, or a note taken off elsewhere meanwhile, was told "The remembered note was not removed."
- **Controls that worked switched off now keep the keyboard.** The notes page's Remove; the stock editor's Save, its
  close button and the button beside Save; the stock review's Check recorded result and Close and check later; and the
  enquiries desk's Record reply and Cancel were switched off while they worked, so the keyboard fell to the page when
  one of them had it. Each now stays a control that says it takes no press (`aria-disabled`), the one at work saying it
  is busy (`aria-busy`), and its handler takes none. The stock editor's counts and storage place turn read-only while a
  save works (Enter in one sends the form).
- **Asking about a date from a shared plan names the room, and answers for it.** "Ask about a date" on a view-only plan
  of a Trades Hall room opens the front door's form at `/?room=grand-hall#enquire`. The form takes only one of the six
  rooms the venue publishes from the address, never free text, and the enquiry is filed under that room. The line
  above the letter says what that room is published for ("The Robert Adam Room is published for 60 seated for the
  wedding breakfast.") until the guest has given their number: the 100 the form opens with is the form's own. Then it
  answers for that room ("For 90 seated for the wedding breakfast, the Robert Adam Room is published for 60, fewer
  than your number." then "The Grand Hall (180) would hold you."), not for a room the form would have suggested. The
  letter says "We've been looking at a plan of the Robert Adam Room.", true for whoever drew the plan as much as for
  whoever was sent it, and adds "We know we're beyond its published capacity and would value your advice." when the
  room is too small. The plan's id and the link's token never go into the address. A plan of another venue, or of a
  room the hall does not publish, and the page for a link that no longer works open the form as before.
- The view-only plan page uses the shared private-page head (`lib/guest-list/use-private-page-head.ts`) instead of a
  copy of it, so leaving it gives the browser back the page's earlier title and the site's own referrer policy.

## What master did meanwhile

This was built on master `35aaf10c1` (21 December) and joined with `7346bfcf8` two days later. What master now does as
well or better is out of this change:

- the front door's words for a limit, for no answer and for an earlier Send, and the wait in the API's refusal, which
  T-963's enquiry route gives itself. This change's own line in the API's error normaliser is out with them: no screen
  would read it;
- the enquiries desk's status changes and "Create opportunity" (#773, T-1003): it reads the enquiry again after a lost
  answer, says where it stands, and says that a second press is safe;
- venue settings: its save has its own words, looks again after a lost answer and shows a choice between two people's
  changes (#765);
- Event details' own save and how long it waits (#742, #758, #766).

Master's generated sessions of two people on one layout (`piece-identity-sessions.test.ts`, 22 December) tell a
gateway's answer from an unplanned failure by the client's sentence, and now read the new one.

The heads-up chrome's event sheet is out too: another open pull request holds its file. The screens of this
change judge a lost answer by `lib/may-have-landed.ts`, which was on master already, and the front door by T-963's rule
(`api/enquiry-limit-words.ts`).

## Decisions

- One limit for every field that takes the planner's guest count, the enquiry's own (`GUEST_ENQUIRY_LIMITS.guestCount`),
  so nothing the planner takes can be refused when it is sent. Each field keeps its own behaviour within it.
- The client knows the request's method, so the words for an answer it cannot read, or did not get whole, follow it: a
  read can safely be asked again, a change cannot. An answer cut short stays an error that is not an `ApiError`, as it
  was, because callers go by that; only its words are the client's own.
- A screen that frames the client's words keeps its own next step and drops the client's, rather than the other way
  round: its own step says how (Save again, Retry this save, ask the events team). A change the API took is said in the
  client's sentence alone, with the screen's own facts before it and nothing after it.
- The API's catch-all words are said plainly on the screens guests read; the staff desks keep showing the API's words.
- A control that is working says so and takes no press, and is never switched off then. The stock editor's Save beside a
  record that changed under it, a state its own press leads to, is treated the same.
- The room travels as its published name only, read back through `isPublishedRoomSlug`; the API files an enquiry
  naming a room it does not have under no room, so an older address can never cost an enquiry. The shared plan page
  carries no venue id, so whether a plan is of Trades Hall is read from the venue's name ("Trades Hall…"): right while
  Trades Hall Glasgow is the only venue, and to be read from the venue's id once a second venue publishes rooms.
- Poseur tables with loose chairs stay theatre, as the planner reads every floor against the venue's figures: reading
  them as a standing reception would also move the published figure the floor is read against, from theatre to
  reception, which is the venue's decision.
- Three browser specs answered 500 with words and no code, which the API never does, and pinned those words. Their
  stand-ins now give the API's code; one loadout case reads the words a lost answer now gets.

## Checked

On GitHub's hosted Linux runners, on `1370b071f`, joined with master `dc8757ad2` (run 51484626117). After it come one line in
one test, told below, and the task records.

- The new and changed cases with master's own source files put back, screen by screen. They fail, each part for its own
  finding. Failed of asked: the client's words 62 of 107; the guest figure 10 of 33; the Flow lens's assumption 3 of 10;
  the standing reception 4 of 48; the chairs 4 of 14; the plan's room 10 of 57; the front door 12 of 63; the notes page
  11 of 15; Event details' allergy note 11 of 40; the hallkeeper's board 15 of 46; the desks 74 of 167. Of these 216,
  32 fail only because the function they ask for is new (25 of them the client's).
- With the change: 28 files, 963 cases, none failing; and ten times over beside three busy processes, where one case
  failed once.
- That case is the stock request "begun as a hire is not sent once nothing is short" (`InventoryKeptWords.test.tsx`,
  T-1003's, on master too). It pressed on as soon as the refusal was on the page. On a slow machine that falls between the
  ask for fresh figures and the old ones coming down, so the request went out over the old ones. With that step slowed it
  fails with the same message, 1 time in 20 here and 15 in 15 for the reviewer; waiting for the fresh figures, as its
  neighbours do, never (0 of 20, 0 of 15). The run was marked failed for it, and was not repeated after that line. The
  server refuses a request made over old figures.
- Every web test file that loads a changed module: 574 files, 13,001 cases, none failing; 14 more are left out by their
  own files.
- The cases of the enquiry route and its limits, whose answers the front door reads: 45, none failing.
- Lint of the changed files, the web typechecks of `src` and `e2e`: clean. The whole browser suite in eight shares: 413
  passed, none failed, 54 skipped, most of them for want of a live API and database.
- 175 planted faults, one decision each: every one caught.
- A first run (51412862498, on `5ac8a2fb8`) showed three things, put right since: a case of the stock panel still read
  the old second next step; two planted faults were caught by no case (a loadout looked for in another room's list, a
  deletion taken as done from any failed read); and a PostgreSQL step gave its file the wrong port.

On our own computer, on `d7671e6a3`: lint of the changed files, both web typechecks and the scope tool's own test pass
(the last on `14e1ff176` too). `scripts/check.sh` did not pass there. Its own checks, lint, types and 10,244 web cases
did, but one case ran out of time (45 seconds to load the sign-in library from a cold disk; under one and a half seconds
once it is in memory) and twelve test files never started on the busy machine. Those 13 files pass when they are run on
their own, the slow one at the second try, and all 13 passed in the hosted runs. It was not run on the last commits.

As drawn (run 51434514563, on `0aea54f3e`; the changes since then draw nothing on these screens): a
production build opened in Chromium against a stand-in API, before and after, at 1366 by 641, 390 by 844 and 320 by 568.

- From a plan of the Robert Adam Room the form said "The Grand Hall is the right scale"; it now says "the Robert Adam
  Room is published for 60, fewer than your number." and "The Grand Hall (180) would hold you.", and its letter names
  the room.
- After a limit, no answer and a refusal, nothing on the form had the keyboard; Send keeps it now, and its round shape
  under the outline. The words for a limit and for no answer are the same before and after (T-963's). A refusal another
  Send would meet again said "Try again, or call the hall."; it says "Please call the hall."
- A stored enquiry whose answer the page cannot read said "No answer came back to say whether this enquiry reached the
  hall. Please call before you send it again."; it says "Enquiry sent".
- The notes page after the API's own 500 said "The note was not removed. Internal server error."; it says "The note may
  not have been removed. No clear answer came back (error 500)." and one next step. A note already gone is said to be
  gone. After a removal the keyboard is on the page's heading, where nothing had it.
- The stock editor's unconfirmed save no longer shows the request's address, and the keyboard is on "Retry this save".
- Venue settings, whose save is master's own (#765), says "Saved" before and after.
- In the Guests lens 600 stays 600 ("Short 420 seats for 600 guests"), where it became 500; and a standing reception of
  200 reads "Standing", with no seat balance, where it read "Short 200".

Seen in the same pictures, older than this change or small, and left as they are: the outline round the notes page's
heading is a hard rectangle as wide as the column; "or call 0141 …" begins its own line in lower case; the crest is
drawn over the corner of the "Enquiry sent" panel; the settings notice covers part of the header; and in the stock
editor the labels "Stock details" and "Recent adjustments" do not stand on one line.

Not checked: a screen reader, a real phone, the change against the real API, or the live site. The enquiries desk, the
loadouts, the hallkeeper's board, Event details' allergy note, Fill's line about the chairs, the Flow lens and the stock
review were not photographed; their words are checked by cases.

## Open

- `pages/BlueprintPage.tsx` and `components/planner-hud/HudSheets.tsx` still cut the guest count to 500. The
  first is held by #586 and the second by #485; each needs `MAX_PLANNED_GUESTS` in place of `MAX_GUEST_FLOW_AGENTS`.
- `pages/EditorPage.tsx` (held by #586) puts "Couldn't save —" before the words for a change that may have
  gone through. Its own next step (the changes are held, press Retry) is right.
- The Slate (`?chrome=v2` and `hud`, `lib/slate-facts.ts`) still reads a standing reception as a dinner short of seats.
- Poseur tables with a few loose chairs are read as theatre, against the theatre figure. Which published figure such a
  floor is read against is the venue's to say.
- Some buttons are still switched off while they work, so the keyboard can fall to the page: the enquiries desk's
  status buttons and the note that confirms one (`enquiries/EnquiryPanel.tsx`), and the reference loadouts' own.
- Two staff desks outside this change still tell a change with no clear answer as one that was not made: the reviews
  desk ("The review could not be started. Nothing was changed; try again.", `ReviewsView.tsx`), and an invitation whose
  answer was cut short ("The invitation could not be sent. Nothing was recorded.", `TeamView.tsx`).
- The planner's enquiry window, the tour's and the pricing page say of an enquiry the API stored, whose answer they
  cannot read, that it may have arrived. That is true and less than is known; only the front door says it is sent.
- The front door's confirmation is a status region that also takes the keyboard, so a screen reader may say it twice.
- The question drafted to the venue writes 10000 where the quote request writes 10,000.
- Sending the shared plan itself with "Ask about a date", and not only its room, needs the public enquiry route to take
  it.
- Event details reads the wait of the API's general limit where the API does not put it, so it says "in a minute", the
  most that wait can be (`lib/event-details-save-failure.ts`).
- In the timeline dock "Exit preview" already shows while the phase is still opening, and leaving then puts the bar on the
  first phase (`RoomLayoutTimelineDock.tsx`). One of master's tests was now and then red for it (`CockpitBottom.test.tsx`,
  2 of 20 runs on master's code and 1 of 20 here); it now waits until the phase has opened. Where the next freeze goes
  after such a press is the dock's owner to decide.
- Hallkeeper's board: after a save whose answer was lost, the second one can still say that somebody else changed the list
  meanwhile, where it was the person's own save; and a supplier's removal that went through, pressed again, still reads
  "Couldn't remove that" (`use-building-checks.ts`, `use-supplier-arrivals.ts`, `DayBoardBuilding.tsx`).
- After a lost answer and one reading that still shows the old caption, a caption is said to be "not saved", though it may
  land a moment later. The words stay in the field, and saving them again is harmless (`LoadoutDetail.tsx`, T-1022's).
- The look for a create drops the reason when the list cannot be read, so an expired sign-in reads "try again"; and only
  the last create in doubt is remembered, so of two in doubt the first is made again without a look (`LoadoutsView.tsx`).
- Event details, after a lost answer about the allergy note: ticking the box again says "Remembered with your account
  since …" and sends nothing, though the note may be gone; and unticking it after a lost first save sends nothing, though
  the note may be kept. The alert above still says "may not have been". A note taken off and remembered again in another
  tab meanwhile is told as removed. All three are older than this change.
- The front door's form opens on 100 guests, and its letter says 100, until the guest changes it. An empty field for a
  visit from a shared plan would settle it.
- A loadout or a photo that could not be removed is said twice, on the page and in the window over it
  (`LoadoutDetail.tsx`). It was said three times.
- The stock review's own close button (X) is still switched off while it works. The window's heading takes the keyboard.
