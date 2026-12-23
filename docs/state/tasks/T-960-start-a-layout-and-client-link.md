# T-960: start a layout for an event that has none, and a client link only where the venue lets you make one

- Status: built, not merged.
- Impact: 3. Effort: 1 day, and a day to bring it onto the sign-out, the saves and the sends that reached master since.
  Dependencies: none open. A batch of goal 22 ([T-923](T-923-the-platform-on-studio.md)).
- Source: findings of the December 2026 review of the planner and of the platform's own list, taken by goal 22: an
  event link for a room with no layout gave staff no way to start one; the Share lens offered the client link by the
  account's venue and not by what the API allows; its button made a proposal and marked it sent without saying so; every
  failed step read the same; and a copy the browser refused failed silently.

## What has changed

The event link (`/plan?eventId=…&space=…`, `components/editor/EventLinkedPlannerBootstrap.tsx`):

- Where the room has no linked layout, the venue's staff, managers and administrators, and a platform administrator,
  are offered "Start a layout for this event". That is whom the link route admits (`canWriteEvents` at the event's
  venue). A hallkeeper, a client, a planner and a link that names no room are offered none.
- The press reads the event and its venue again, makes the layout in the link's room under the event's name
  (`POST /configurations`), links it (`POST /events/:id/configuration-links`) and opens it.
- One press makes one layout. The create route takes no key that would let it recognise a repeat, so the browser
  settles a press before it makes another:
  - In one tab, every screen for the same person, event and room follows the one press under way.
  - In the browser's other tabs a press waits for it (Web Locks, one lock per event and room), then reads what it did.
  - What a press asked for is kept on the device with the time of the ask. A press that finds an ask from the last
    minute with no answer waits for it. After that it looks in the person's own plans (`GET /client-home`) for a plan
    that was not there before the first press, in this room, under the name it was given and linked to no other event:
    that is the one it made, and it is linked and opened.
  - A layout linked to the event meanwhile, by a colleague or another tab, is opened instead: of making another, and of
    linking one this person made earlier beside it. Where several are linked, the choice is offered. The screen does not
    say that the one it opens is a colleague's.
- When a press stops, the screen says in its own words what is true and what to do: nothing was made; it is not known
  whether it was made; it was made, and it is not known whether it is linked; it was made and could not be linked; the
  event or its room has changed; the account may not; the session has run out. The words come from the status the routes
  answer, never the API's text (`STOP_WORDS`, `refusalOf`).
- What an earlier press left is part of that. A press reads what is kept on the device before its first request, so one
  that stops early never says that no layout was made when an earlier one made it or may have (`AFTER_EARLIER`). It says
  that the layout was made, or that this is not known, and says beside it where the event or its room has changed. The
  same holds after the page was loaded again, once another tab has settled the press this screen spoke of, and for a press
  that waited for another tab's. A press kept for another room or event, or by another person, changes nothing. It holds
  for the same person in the same browser within the day; where it does not is under Open.
- If the stop takes away the control that had the keyboard, the keyboard goes to the way on, which is the control the
  words name.

What is kept on the device, and when it goes (`lib/event-layout-starts.ts`):

- One entry in `localStorage` for each event and room, under `venviewer.eventLayoutStart.`: the event's name, the
  account id, the ids of the person's plans before the press, two times and the id of the layout made. Where the browser
  refuses to store it, the tab holds it in memory.
- It goes when the layout is linked, when the create route refuses the ask, and when a press finds a layout linked.
- It goes when its person signs out, whether or not they are first asked about unsaved layouts (`forgetKeptWorkOf` in
  `components/auth/sign-out-layouts.tsx`). Another person's entry stays. A press still under way in that tab ends there:
  it puts nothing back, links nothing and promises nothing. One way out leaves it, as it leaves unsaved layouts: "Use another
  account" on the access card after a reload, when the app has not confirmed in that tab who the person is.
- Past a day it is not used, and it is removed at the app's next start, whoever's it is (`main.tsx`, with the sweep of
  the planner's drafts, 30 seconds after the page loads).
- A session that only runs out leaves it, as it leaves unsaved layouts, so that the person who signs in again does not
  get a second layout.

The Share lens (`components/editor/cockpit/ShareLensPanel.tsx`):

- The client link is offered by the API's own rule (`makesClientLinks`): a commercial role at the plan's venue, or a
  platform administrator who also holds one. The plan's venue is what counts, and the proposal is made for it.
- Anyone else reads "Client links for this plan are made by its venue's events team." and is not shown the title and
  message fields. A client or an invited planner is also told the step that is theirs, by where the plan's review
  stands: "use Submit for Approval" while the plan is theirs to send (`isPlannerEditable`) and holds furniture, "This
  plan is with them now." while it is submitted or under review, and otherwise nothing.
- Before the press it says: "Makes a proposal from this layout and marks it as sent. Nothing is emailed: you send the
  link."
- The layout is saved until nothing on screen is unsaved before anything is made (`savedAsDrawn`, as for the PDF and a
  visitor's link), and the proposal's words are read from the layout that saved. If the save is not confirmed: "No link
  was made: the layout is not confirmed as saved yet. Once it has saved, try again."
- A title or message with a certainty the venue cannot show a client is named, with its phrase, before anything is sent.
- A failure names the step it stopped at and what is true after it (`SHARE_STEP_ERRORS`). Where a proposal waits, or
  may wait, in Proposals, "Open Proposals" leads and the button reads "Make a new proposal". A further press that stops
  before it makes a proposal of its own leaves both as they were, and "Open Proposals" still opens the one left before.
- The link being made, and why the last one stopped, are kept with the layout (`stores/share-store.ts`), beside the last
  link made. Someone who opens another lens meanwhile and comes back finds the button still at work, or what the press
  came to. Another layout opened in the tab clears both. A press that ends after its layout was opened again changes
  nothing while a newer one is being made; with none being made, the lens says how it ended.
- When the browser refuses a copy, the link is selected in its box and the panel says so.

There is no change to the API or the shared types, and no migration.

## Decisions

- Refused means any 4xx but a 408, the planner's rule for its own saves (`lib/unheard-save.ts`). After a 408, a 5xx or
  no answer, the request may have been carried out, and the words say it is not known.
- Signing out takes the kept press although it may not be settled: at a shared desk it is a colleague's event name.
  The price is under Open.
- A minute is how long an unanswered ask is waited for. It is past the API's limits on the same request: no wait for the
  database is queued past 20 seconds from its arrival, and its socket closes after 30 seconds of silence
  (`db/connection-wait.ts`, `index.ts`). Those bound its waiting, not its work.
- A day is how long a kept press is used: an older one could take a plan made later under the same name for its own.
- `lib/event-layout-starts.ts` imports nothing, so that the sign-out and the app's entry can call it without bringing
  the planner or the schemas with them. The entry calls it late and by a dynamic import, which a case holds.
- Who may do what is judged on the web from its own copy of the API's rules, and the cases read the API's source for
  those rules, so a change on either side fails them. The API files they read are listed in
  `.github/scripts/package-scope.mjs` and `package-scope.known-reads.json`.
- The room is the one the link names: an event has no room of its own. The layout is named after the event and laid out
  as "custom", as a new planner draft is.
- "Open Proposals" opens in a new tab, as "Preview as the client" does, so the planner stays where it is.

## Checked

The hosted tests ran on `b46f091ca`, which stands on master `da3cb9d89`; the commits after it change this record and
one entry of the erasure's hand list, and no code.
Hosted run 51258689419 holds the tests and twelve pictures. The other pictures are from before the last round of fixes:
51216926861, on `a641f8879`, and 51223048009, on `c196e4886`.

- **The faults on master first.** The seven test files that hold this change's cases have 238. On master's code 169 of them
  fail. The 69 that pass are 50 of master's own and 19 new ones that hold there too: who is not offered a start, the API's
  rules read from its source, the venue's own sales and managers, a plan with no step left for its client, a press offered
  again, and the new module's own six, as a new file is not taken away for this. On this branch as it stood before the last
  round of fixes, 42 of the 238 fail.
- **On this change** all 238 pass, and pass again in each of ten runs beside three busy processes.
- **Every web test file that reaches a changed module**, 340 of them: 7,618 cases pass, none fail, 14 are skipped by
  their own file. The other web tests that read source files, 136: 2,861 pass, none fail, 31 are skipped.
- **142 planted faults**, one changed decision each. Every one is caught by a case.
- **Browser cases, as CI runs them**: nine spec files, chosen from those that open these screens or hold their words. 122
  cases pass, and three of `public-config-flow` skip themselves. No browser case is new.
- Lint of the changed files, both web typechecks and the scope rule's own test are clean.
- On our own computer: the files again with React's scheduler held back by 15 ms, so that a case that looks too early fails.
  And `scripts/check.sh` on the code of `b46f091ca`: its lint and typechecks pass, and its related tests ran out of the time
  it gives them and are left to CI (the hosted run above has them).
- Pictures from a production build in Chromium, against a stand-in API held in memory, by made-up people: the event link
  at 1366 by 641 and on a phone of 390 by 844, with every way a start can stop (a start still waiting for its answer at 1366
  only), and the Share lens at 1366 and 980 wide. On the event link's screens the keyboard is where the words say to go on.
  A browser signed out of stores nothing that names the event, and a link left at work and come back to asked for one
  proposal. Run
  51216926861 ended as failed, for faults of the pictures' own script: the stand-in did not know the review panel's history
  route, so the planner's screens were counted as not in order, and three of its steps were wrong. Its pictures show nothing
  wrong, and a save that fails and the lens left and come back to were taken again in 51223048009, in order.
- Not tried: two real tabs pressing at once. The cases give two copies of the screen one stand-in for the browser's locks.

## Open

- A second layout can still be made, because only the browser that pressed knows of a press. Only a key for the event and
  room on the create route would close these.
  - Someone, the same person or a colleague, presses on another device before the first start is settled. That can be long
    after it stopped, if its answer was lost: a browser that kept no press has nothing to compare the person's plans with.
    If both layouts are linked, the event's link offers the choice; if the first was not, it stays saved under the event's
    name, linked to no event.
  - Its person signs out before a start is settled, then presses again. The first layout stays as above.
  - The browser refused to store the press and the page was loaded again, or more than a day has passed.
  - The API is still working on the first ask more than a minute later.
  - The page is not served securely, so the browser has no Web Locks, and two tabs press in the same moment.
- A layout that was made here and never linked is missed by two other parts of the platform. The nightly join of
  [the spine](../../engineering/the-spine.md) puts a sent proposal under the live event its layout is linked to and makes
  a new event where there is none, and every client link is a sent proposal: one made from such a layout, opened through
  Find, would get a second event beside the right one. No case holds it. And an erasure finds a layout by its enquiry,
  proposal or event, so not this one, though it carries the event's name; the hand list in
  [erasure requests](../../operations/erasure-requests.md) names it. One request that makes and links the layout together
  would end both.
- "No layout was made" can still be said too soon in a second tab opened before the first tab's press had finished, since
  nothing is kept of that press by then, and on another device. The next press there opens the layout once it is linked.
- After a link whose answer was lost, the line above the news still says that no layout is linked to the event in this
  room, although that is what is not known.
- Each tab counts its own sign-outs. If its person signs out in another tab in the second or so in which a start here
  reads their plans, this tab can write the entry after the sign-out cleared it. No case holds it.
- In the Share lens the keyboard stays on the button that was pressed, also where the words send the person to "Open
  Proposals" above it. After a further press that stops early, nothing says that an earlier proposal is the reason "Open
  Proposals" is there.
- A lost answer is settled by name, so it can take the wrong layout of the same person's. Two events of one name in one
  room, both starts failed: the second can take the first one's layout, and that one's next press links it to its own event
  too. A plan its person made by hand since the press, in that room and under that name, is taken for the one it made.
- A start whose person's sign-in changed while it was under way says nothing when it ends. If it had made the layout, the
  next press by that person links it, unless they signed out.
- A start whose request gets no answer at all reads "Starting the layout…" until the browser gives the request up. The app
  sets no limit of its own on a request.
- A layout deleted after its link failed would leave that start stuck for a day, as its link then answers "not found". No
  screen deletes a layout today.
- The privacy page says of local storage that it holds view preferences which do not identify anyone. A kept start holds an
  account id and the event's name, and the planner's drafts were there before it. Its wording is for the page's owner.
- At a shared desk, a start that was never settled can still be on the device for up to a day, and until the app next
  starts after that, when its person did not sign out (their session ran out, or they walked away) or left by the
  access card after a reload. It names the event. The next person's screen does not use it or show it.
- A tab the browser has frozen while it holds a start's lock keeps the other tabs waiting until it runs again. Nothing is
  made twice. Not tried in a real browser.
- Check again and Retry replace the screen while they read, so the keyboard on them falls to the page. That was so
  before this change.
- While a start is under way, Check again is marked unavailable but looks as it did, and the Share lens's button still
  brightens under the pointer. Both presses are held.
- Another layout opened in the tab while a client link is being made still hides it. Back on the first layout, the button
  is offered afresh, and another press makes a second proposal. A link that ends while the other layout is open is said
  nowhere; its proposal, if one was made, is in Proposals. Both were so before this change.
- A client link whose request gets no answer at all reads "Creating link…" until the browser gives the request up, also
  after the lens was left. Reloading the page clears it; the proposal, if one was made, is in Proposals.
- A session that has run out is told to sign in again only when the first request for a client link meets it, and the lens
  has no link to do it. At a later step, or at the save before it, the words say what was left and not why.
- No screen reader has read these screens.
- A signed-in client or planner on their own saved plan gets the staff lens, without the visitor's PDF and view-only
  link. Which lens a customer gets is a question of its own.
