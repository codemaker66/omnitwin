# T-960: start a layout for an event that has none, and a client link only where the venue lets you make one

- Status: built, not merged. Two commits on a branch of their own, proven on hosted runners (below).
- Impact: 3. Effort: 1 day. Dependencies: none.
- Source: findings of the December 2026 review of the planner and of the platform's own list, taken by goal 22:
  an event link for a room with no layout offered staff no way to start one; the Share lens offered the client link
  by the account's venue and not by what the API allows; its button made a proposal and marked it sent without
  saying so; every failed step read the same; and a copy the browser refused failed silently.

## What has changed

- `EventLinkedPlannerBootstrap.tsx`: an event link that names a room with no linked layout (`/plan?eventId=…&space=…`)
  offers "Start a layout for this event" to whom the link route admits (`canWriteEvents` at the event's venue): the
  venue's staff, managers and administrators, and a platform administrator. A hallkeeper, a client and a planner
  are offered none, and neither is a link that names no room. The line above it reads "A layout started here
  belongs to this event and opens in the planner."
- The press reads the event and its venue again, checks the person against the event's venue, makes the layout in
  the link's room under the event's name with the signed-in create route (`POST /configurations`), links it with
  the link route (`POST /events/:id/configuration-links`, idempotent on the server) and opens it with the event
  carried. While it works the button shows "Starting the layout…" with the shared activity mark, says it is busy
  and takes no press (`aria-busy`, `aria-disabled`, never switched off), keeps the keyboard, and keeps the name it
  was pressed by, so the one news a screen reader hears is a polite status beside it saying "Starting the layout…".
  That status is in the page, empty, before it says anything, also on a screen that joins a press under way. Check
  again is marked unavailable the same way, never switched off, so the keyboard can rest on it while the start works.
- One press makes one layout, wherever it is pressed again:
  - In one tab, every screen for the same person, event and room follows the one press under way: a screen left
    and opened again shows the work and opens what it made. The same screen shown under a newer address or after
    Check again follows it too, and the press ends there, opening what it made or saying why it stopped. A press on
    another event's screen is its own.
  - In the browser's other tabs, a press waits for it (Web Locks, one lock per event and room) and then reads what
    it did: the layout now linked is opened. A press kept waiting a minute says a start is under way.
  - What a press asked for is kept on the device (`localStorage`, with a copy in the tab's memory when storage
    refuses), with the time it asked for the layout. That time is cleared when the API refuses the ask or answers it
    with the layout; an ask whose answer was lost, failed or could not be read keeps it, as the API may still be
    making the layout. A press that finds an ask from the last minute with no answer (the page was reloaded, the
    answer was lost, or another tab asked) says "A start from a moment ago is still waiting for its answer. Try again
    in a minute: it will not make a second layout." A minute is past the API's limits on that request (no wait of its
    for the database is queued past 20 s from its arrival, and its socket closes after 30 s of silence), which bound
    its waiting but not its work (see Decisions). After that, an answer that never came is settled from the person's
    own plans (`GET /client-home`, newest first), where a plan that was not there before the press, in this room,
    under the name it was given and linked to no other event, is the one it made. A link whose answer was lost links
    the same layout again.
  - A layout linked to the event since the screen was read, by a colleague or another tab, is opened instead.
- What is kept on the device, and for how long: the event's name, the person's account id, the ids of their plans
  before the press, the time of the ask and the layout made. It is used for a day at most. It is removed when its
  layout is linked, when the create route refuses its ask, or when a press finds a layout linked to the event.
  Otherwise it stays: a layout made but not linked (its link refused, stopped by the limit of requests or by a
  session that ran out, or its answer lost), and an ask whose answer was lost, failed or could not be read, until a
  press settles it. A record past its day is not used; it is removed by the next event link opened in that browser,
  and stays until then, for good if none is opened. Signing out does not remove it.
- When a press stops, the screen says which is true, in its own words from the status the routes answer (401, 403,
  404, 429), never the API's: nothing was made ("No layout was made. Try again.", naming no cause for a server's
  failure or another refusal); nothing was made and no answer came back, so check the connection (only where the
  browser's request got no answer at all); it is not known whether the layout was made, and Try again in a
  minute opens it if it was rather than making a second; Venviewer has had more requests from here in the last
  minute than it takes (the API counts a signed-in person's requests by account once it has seen their sign-in,
  and by address before that, so the words name neither), and nothing will be made twice; the event or its room has
  changed since the page opened; it was made and is not linked yet; a start from a moment ago is still waiting; the
  session has run out ("You have been signed out. Sign in again, then start the layout.", with a Sign in link back
  to the event link); the layout was made but could not be linked (kept on the device, and "ask the events team to
  link it"); or this account cannot start one. The line is in the screen's own ink and a step heavier than the
  description above it, so it reads first, in one region there from the start of the screen. A press whose screen
  shows another event when it stops leaves no work showing there: coming back shows what is true.
- Where a press's end takes away the control that had the keyboard, the start or Check again, the keyboard goes to
  the way on the words name, never the bare page: Try again where the start is offered again (Check again goes away
  then, as Try again checks first), Sign in when signed out, Check again when the event or its room has changed,
  Open event operations when the account is refused or the link was refused, and the first layout when a choice was
  linked meanwhile. It is never taken from a control that has it.
- `ShareLensPanel.tsx`: the client link is offered by the API's own rules. The four requests answer only
  `canManageCommercial` at the proposal's venue (a platform administrator anywhere, or the venue's admin, manager,
  staff or sales at their own venue), and the move to sent also asks the person's own role (`canTransitionProposal`:
  one of those commercial roles, with no pass for a platform administrator). So: a commercial role, at the plan's
  venue unless a platform administrator. It is judged by the plan's venue (the layout as read), not the account's,
  and the proposal is made for the plan's venue.
- Anyone else reads "Client links for this plan are made by its venue's events team." in place of the button, never
  "Sign in as venue staff" when they are signed in, and is not shown the event title and client message fields,
  which would go nowhere; what the layout holds, and the seat shortfall's way forward, stay. An invited planner or
  the client also reads "To have them look at this plan, use Submit for Approval."
- Before the press: "Makes a proposal from this layout and marks it as sent. Nothing is emailed: you send the link."
- A title or message holding a certainty the venue cannot show a client is named, with its phrase, before anything
  is sent ("No link was made: the event title says "fire approved", a certainty the venue cannot show a client.
  Reword it, then make the link."), as the venue's other proposal screens say it, not in the shared check's words.
- A failure names the step it stopped at and what is true after it. When the API refused the step (a 4xx), it did
  nothing: the proposal could not be made, it was made without its layout or could not be marked as sent and waits
  in Proposals as a draft, or it is marked as sent and its link is made from Proposals. Where the proposal itself
  was refused, the words say why from the route's status: signed out, an account that does not make client links,
  or the API's limit of requests a minute; never the API's own words. When the answer was lost, failed or came in a
  shape the app does not know, it is not known whether the step was done, and the words say so: for instance "No
  link was made. It is not known whether the proposal was marked as sent: check it in Proposals before making
  another." When the layout's latest changes did not save, it says so and names no cause: the planner shows why
  where it shows saving.
- Once a proposal waits, or may wait, in Proposals, "Open Proposals" leads (to the proposal itself when its id is
  known) and the button reads "Make a new proposal" in the calm style, so nothing bright invites a second proposal as
  if it were a retry. When nothing was made, the same press is offered again.
- While it works the button shows "Creating link…", says it is busy and takes no press, keeps the keyboard and the
  name it was pressed by, and a polite status beside it says "Creating link…" once. A stop's words are in one region,
  there from the start.
- When the browser refuses a copy, or the page has no clipboard, the link is selected in its box, which takes the
  keyboard, and the panel says "The browser did not allow copying. The link is selected: copy it from the box." in a
  region there from when the link is made. "Copy link" no longer stays as if nothing had failed. The lens's buttons,
  Copy link and Preview as the client among them, are at least 44 px tall.
- No change to the API or the types.

## Decisions

- Today's two routes, not a new one: the create route has no idempotency key, so the browser holds one press per
  event and room (in the tab, and across tabs by Web Locks), keeps what a press asked for, and settles a lost answer
  from the person's own plans before making anything again. A server-side key on the create route would close the
  last gap below.
- A minute is how long an unanswered ask is waited for, here and by another tab. It is past the API's limits on the
  same request: no wait of its for the database is queued past 20 s from its arrival, and its socket closes after
  30 s of silence (`db/connection-wait.ts`, `index.ts`). Those limits bound the waiting, not the work: the API sets
  no limit on how long a request works (its runtime sets no `statement_timeout`), so a minute is chosen as well past
  them for a create of two short statements, not as a point the API guarantees (see Open). Its `requestTimeout` of
  60 s bounds receiving a request, not answering it, so it is not the reason either.
- A kept press is used for a day at most: a lost answer is settled on the next press, which comes within minutes,
  and an older record could take a plan made later under the same name for the one it made. One past its day is
  removed as the next event link opens, the one place this change runs; a sweep that does not wait for one would
  belong to the app's start or its sign-out, outside this change.
- The room is the one the link names. The event itself has no room, and a new event's phases have none until set.
- The new layout is named as the event is shown and laid out as "custom", as a new planner draft is.
- Who may make a client link is written once (`makesClientLinks`) from the web's mirror of `canManageCommercial`
  (`COMMERCIAL_ROLES`), and its tests read the API's source for the role list, the platform administrator's pass, the
  gate on each of the four requests and the role the move to sent asks, so a change on either side fails them. The
  start's tests read `canWriteEvents` the same way.
- The button's label stays "Create client share link"; the line before it names the proposal it makes.
- The refused copy names no key: the same words serve a phone and a keyboard.
- "Open Proposals" opens the dashboard in a new tab, as "Preview as the client" does, so the planner stays where it is.

## Checked

- On hosted runners, at the code of this branch's head: 84 new cases in two files, 74 of which fail on the code
  before the change; after it they all pass, as do the older Share lens file's 29; the 48 other test files
  that import either screen, 934 cases, pass; lint of the changed files and typecheck of the web app and of its
  browser tests pass; the three files run ten times beside three busy processes, with no failure. The refusals the
  cases answer with are the routes' own bodies, read from the API's source and passed through the app's own client.
- 75 planted faults, one decision each, every one failing at least one named case. On the start: a start offered to
  a hallkeeper, without a room, or again after a refusal or a changed room; Check again beside Try again, or switched
  off while the start works; the event's venue unchecked; a layout made in another room or under another name; a
  second press, a screen opened again, a screen shown under a newer address, or another tab not joining or waiting
  for the press under way, or never giving up after a minute; an ask from the last minute not waited for; a lost
  answer's time cleared, or a clock set back holding an ask; work left showing on another event's screen; one press
  holding every event's screen; a layout linked meanwhile made again; a lost answer made again, forgotten or told as
  nothing made; an older plan taken as the one made; a made layout forgotten; a press kept in memory only, or past
  its day, or left on the device; another person's press taken; a session that ran out told it was refused, or given
  no way back to sign in; a refused link told as "cannot start"; a changed room or the limit of requests told as a
  lost connection; a server's failure or another refusal blamed on the connection, or a request with no answer at
  all not said as one; a lost answer told as "no answer came back"; the work not said to a screen reader, or the
  button's name changed while it works; the stop's words, or a joined press's work, put in a region already holding
  them; the keyboard dropped, left on the page, sent where the words do not point, taken from a control that has it,
  or handed back only from the start or only after a stop that withdraws the start. On the lens: the
  account's venue judged or sent; a platform administrator held to their own venue or offered the link whatever
  their role; a copied role list; a refused person told to sign in, shown the fields, or not (or wrongly) given their
  next step; the words before the press; a claim phrase in the shared check's words; one message for every step; a
  lost answer told as a refusal or as "no answer came back"; a refused proposal without its reason; a failed save
  blamed on the connection; a press after a proposal was made still reading as a retry, or a press after nothing was
  made calmed; Proposals not opened at the proposal; "Creating link…" not said, the button not said to be busy, or
  renamed while it works; the stop's words or a refused copy put in regions already holding them; the focus dropped;
  buttons under 44 px; a refused copy silent or not selected.
- As drawn: a production build opened in Chromium against a stand-in API, with where the keyboard is after each step
  as Chromium moves it, pressed with the keyboard. The event link for a room with no layout at 1366 by 641 and 390 by
  844, as staff and as the event's client; starting a layout (the keyboard kept on the working button, under the
  name it was pressed by) and, on the phone, the new layout open in the planner on the event's day; a press whose
  answer failed, the API's limit of requests, the room gone (the keyboard on Check again) and a session that ran out
  (the keyboard on Sign in), on both; with the keyboard tabbed on to Check again while the start works, an answer
  that failed (the keyboard then on Try again) and a session that ran out (on Sign in), on both; a read that got no
  answer at all and a create refused for a reason of its own (the words of each, the keyboard on Try again), on
  both; a layout made whose link was refused (the keyboard on Open event operations),
  and a start from a moment ago still waiting, at 1366. The Share lens at 1366 and 980 by 641 (phones have no Share
  lens): the client link before the press and while it works, a planner on their own plan from the lens's top
  (before the change: the title and message fields and "Sign in as venue staff to create a client share link."), a
  link made with the copy refused (the link selected in its box, which has the keyboard), the link refused at its
  last step and the move to sent with its answer failed (before the change, both: "Couldn't create the share link…"
  under the bright create button), the proposal refused by the limit of requests, and a title holding a claim phrase.
  Every control drawn is at least 44 px tall.

## Open

- A press on another device (a second computer, or a phone beside a desk) while a start is still out can make a
  second layout: nothing on one device can see the other, and the window lasts as long as the first create is out,
  seconds on a slow link. Only a key on the create route closes that.
- Where the browser has no Web Locks (a page not served securely, so not production), the kept time covers a press
  only from its ask: two tabs pressing during the reads before it can both make one.
- A tab frozen in the background while it holds a start's lock (a phone may freeze one) keeps every other tab's
  press at "still waiting for its answer" until it runs again. Nothing is made twice. Not tried in a real browser.
- An ask held up in the API past a minute (a held lock, a stalled link to the database) can still make its layout
  after a later press, finding nothing in the person's plans, has made another: the API's limits bound a request's
  waiting, not its work. Only a key on the create route closes that.
- A press kept past its day stays on the device, through signing out, until an event link is next opened in that
  browser; nothing else removes it.
- Before this change too: Check again and Retry replace the screen with "Opening the event's layouts" while they
  read, so the keyboard on them falls to the page, and stays there when the screen comes back.
- An event link without a room offers no start; the Diary's link names the booking's room.
- While a start is under way Check again is marked unavailable but looks as it does when it is not: the house
  button has no unavailable look. The press is held either way.
- The Share lens's button, while it works, still brightens and presses down under the pointer: `LensPanel.css` keeps
  its hover and press feedback off `:disabled` buttons only. The press is held.
- A session that runs out while a client link is made is told to sign in again, with no link on the lens to do so.
- No screen reader has read these screens. Where a stop takes away the control that had the keyboard, its words and
  the keyboard's move to the way on come together; whether every screen reader reads both is not known.
- A signed-in client or planner on their own saved plan still gets the staff lens, now with the line about who makes
  client links and the way to Submit for Approval, and not the visitor's PDF and view-only link. Which lens a
  customer gets is a separate question.
