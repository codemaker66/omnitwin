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
  carried. While it works the button reads "Starting the layout…" with the shared activity mark and keeps the focus
  (it is marked unavailable rather than disabled), a polite status says the same once to a screen reader, and Check
  again waits.
- One press makes one layout, wherever it is pressed again:
  - In one tab, every screen for the same person, event and room follows the one press under way: a screen left
    and opened again shows the work and opens what it made. A press on another event's screen is its own.
  - In the browser's other tabs, a press waits for it (Web Locks, one lock per event and room) and then reads what
    it did: the layout now linked is opened.
  - What a press asked for is kept on the device (`localStorage`, with a copy in the tab's memory when storage
    refuses) until its layout is linked, with the time it asked for the layout until that answer comes back. A press
    that finds a recent ask with no answer (the page was reloaded, or the browser has no Web Locks) says "A start
    from a moment ago is still waiting for its answer. Try again in a minute: it will not make a second layout."
    After a minute (the API ends a request by then), or once the asking press has heard back, an answer that never
    came is settled from the person's own plans (`GET /client-home`, newest first), where a plan that was not there
    before the press, in this room, under the name it was given and linked to no other event, is the one it made. A
    link whose answer was lost links the same layout again.
  - A layout linked to the event since the screen was read, by a colleague or another tab, is opened instead.
- When a press stops, the screen says which is true: nothing was made; the layout may have been made and Try again
  opens it rather than making a second; it was made and is not linked yet; a start from a moment ago is still
  waiting; the session has run out ("You have been signed out. Sign in again, then start the layout.", with a Sign
  in link back to the event link); the layout was made but this account may not link it (kept on the device, and
  "ask the events team to link it"); or this account cannot start one. The line is in the screen's own ink and a
  step heavier than the description above it, so it reads first. A press whose screen shows another event when it
  stops leaves no work showing there: coming back shows what is true.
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
- A failure names the step it stopped at and what is true after it. When the API refused the step, it did nothing:
  the layout's changes did not save, the proposal could not be made, it was made without its layout or could not be
  marked as sent and waits in Proposals as a draft, or it is marked as sent and its link is made from Proposals.
  When no answer came back (or the server failed partway), the step may have been done, and the words say "may":
  for instance "No answer came back, so the proposal may already be marked as sent: check it in Proposals before
  making another."
- Once a proposal waits, or may wait, in Proposals, "Open Proposals" leads (to the proposal itself when its id is
  known) and the button reads "Make a new proposal" in the calm style, so nothing bright invites a second proposal as
  if it were a retry. When nothing was made, the same press is offered again.
- "Creating link…" is heard once by a screen reader, and the button keeps the focus while it works.
- When the browser refuses a copy, or the page has no clipboard, the link is selected in its box and the panel says
  "The browser did not allow copying. The link is selected: copy it from the box." "Copy link" no longer stays as if
  nothing had failed. The lens's buttons, Copy link and Preview as the client among them, are at least 44 px tall.
- No change to the API or the types.

## Decisions

- Today's two routes, not a new one: the create route has no idempotency key, so the browser holds one press per
  event and room (in the tab, and across tabs by Web Locks), keeps what a press asked for, and settles a lost answer
  from the person's own plans before making anything again. A server-side key on the create route would close the
  last gap below.
- A minute is how long an unanswered ask is waited for: the API ends a request after a minute.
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

- On hosted runners, at the code of this branch's head: the 62 new cases fail on the code before the change (53 of
  them) and all pass after; the 49 test files that import either screen, 963 cases, pass; lint of the changed files
  and typecheck of the web app and of its browser tests pass; the new cases run ten times beside three busy
  processes, with no failure.
- 50 planted faults, one decision each, every one failing at least one named case. On the start: a start offered to
  a hallkeeper, without a room, or again after a refusal; Check again beside Try again; the event's venue unchecked;
  a layout made in another room or under another name; a second press, a screen opened again, or another tab not
  joining or waiting for the press under way; a recent ask not waited for, or an answered one still waited for; work
  left showing on another event's screen; one press holding every event's screen; a layout linked meanwhile made
  again; a lost answer made again, forgotten or told as nothing made; an older plan taken as the one made; a made
  layout forgotten; a press kept in memory only; another person's press taken; a session that ran out told it was
  refused, or given no way back to sign in; a refused link told as "cannot start"; the work not said to a screen
  reader; the focus dropped. On the lens: the account's venue judged or sent; a platform administrator held to their
  own venue or offered the link whatever their role; a copied role list; a refused person told to sign in, shown the
  fields, or not (or wrongly) given their next step; the words before the press; one message for every step; "no
  answer" told as a refusal; a press after a proposal was made still reading as a retry, or a press after nothing was
  made calmed; Proposals not opened at the proposal; "Creating link…" not said; the focus dropped; buttons under
  44 px; a refused copy silent or not selected.
- As drawn: a production build opened in Chromium against a stand-in API, before and after. The event link for a room
  with no layout at 1366 by 641 and 390 by 844, as staff and as the event's client; starting a layout (the focus
  kept on the working button) and, on the phone, the new layout open in the planner on the event's day; a press whose
  answer was lost and a session that ran out, on both; a layout made whose link was refused, and a start from a moment
  ago still waiting, at 1366. The Share lens at 1366 and 980 by 641 (phones have no Share lens): the client link
  before the press, a planner on their own plan from the lens's top (before: the title and message fields and "Sign
  in as venue staff to create a client share link."), a link made with the copy refused, the link refused at its last
  step and the move to sent with no answer (before, both: "Couldn't create the share link…" under the bright create
  button). Every control drawn is at least 44 px tall.

## Open

- Two people pressing Start at the same moment on two computers can still make two layouts: nothing on one device
  can see the other. Only a key on the create route closes that.
- An event link without a room offers no start; the Diary's link names the booking's room.
- While a start is under way Check again is disabled but looks as it does when it is not: the house button has no
  disabled look. The press is held either way.
- A signed-in client or planner on their own saved plan still gets the staff lens, now with the line about who makes
  client links and the way to Submit for Approval, and not the visitor's PDF and view-only link. Which lens a
  customer gets is a separate question.
