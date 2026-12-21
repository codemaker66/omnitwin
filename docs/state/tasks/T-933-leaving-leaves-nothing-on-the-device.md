# T-933: leaving a shared device leaves nothing of the last person, and a request for access goes to the venue it is for

- Status: built on its branch, in review. Not merged.
- Dependencies: none.
- Source: findings of the December 2026 review of the web app's sign-in and access screens, taken by goal 23
  ([T-924](T-924-the-house-behind-the-room.md)).

## What has changed

- Signing out forgets this device's alerts first, within a second and a half: the browser drops its subscription,
  and the server forgets the device when it is saved against the person leaving (the server deletes only the
  requester's own row). Reading the browser's subscription sat outside that limit, and the browser's
  `serviceWorker.ready` never settles where no worker could be registered (site data blocked, the worker file
  refused). On such a device the staff header's Sign Out did nothing at all. The read is now inside the limit, so the
  sign-out goes ahead.
- Every way out of the staff pages, the access screens and the client home now goes through one function,
  `components/auth/leave-device.ts` (`leaveThisDevice`): first the question about what the person would lose, then
  this device's alerts forgotten while their token still works, and only then the sign-out. It serves the staff
  header's Sign Out (moved onto it, behaviour unchanged), "Use another account" on an access refusal inside the staff
  pages and outside them, "Use another account" on the access card, and the client home's own Sign out. Before, the
  last four signed out with the desk still subscribed, and the next person at the same screen went on receiving
  alerts meant for the last one (a request landed for them, a reply to their request). The refusal's button and the
  access card's say "Signing out…" and take one press.
- What each way out asks about. The staff header: an unfinished stock correction, proposal words not yet saved, and
  layout changes kept on the device. A refusal inside the staff pages: the same. A refusal outside them (a hallkeeper
  sheet, the client's home, a proposal preview), the access card and the client home: layout changes kept on the
  device. "Discard and sign out" removes that person's kept layouts and the change record's set-aside entries, and
  nobody else's; Cancel keeps everything; expired leftovers of theirs go without a question.
- A refusal shown outside the staff pages signed the person out at once and left their kept layout changes in the
  browser for up to thirty days. It now asks, as above. That code loads with the refusal's button (a lazy chunk), not
  with the route guard, so the script every visitor loads carries no more than before.
- The access card's "Use another account" did the same for a person confirmed earlier in the tab, who is put in front
  of the card when the check made behind a later page is refused or cannot be made. The card now remembers, in memory
  and per sign-in identity, who the API last confirmed in the tab (`components/auth/confirmed-here.ts`), and asks
  about that person's kept layouts. Another sign-in on the same card is asked nothing and touches nothing of theirs;
  if another sign-in reaches the tab while the question is open, the question goes with the sign-in it was asked for,
  so nobody else can discard that person's layouts.
- On the access card, "Check my access" took the request form off the page while the answer was awaited, and it came
  back closed and empty; after a request had been sent, the "Request sent" line went the same way and the request
  could be sent twice. The form now stays in the page, out of sight, while access is checked again or cannot be
  confirmed. The note, a request still on its way and the receipt are there when the answer comes back. A different
  sign-in gets a new, empty form.
- A request for access was filed with Trades Hall whatever venue the page was for, and the receipt said "The venue
  will reply". A request made on a venue's own planner address (`/v/<venue>/plan`) is now sent to that venue and to
  no other. The form promises no delivery: it says the request is for that venue's team alone, with this email
  address, and that if the venue does not take requests here the person is told when they send. The enquiry route
  takes requests only for the venues it publishes (`TWIN_PUBLIC_VENUE_SLUGS`, Trades Hall by default), so on other
  venues' pages that is what happens today: the card says so and what to do next, the details go nowhere else, and
  "Send request" is taken away, since trying again cannot help and each try spends one of the ten requests an hour
  the public route allows one connection. Both spellings of Trades Hall's address are filed with Trades Hall.
  Anywhere else the request goes to Trades Hall as before, and the form says so by name before anything is sent, with
  where to turn for any other venue. The receipt keeps the words of where the request went, also after a move
  between the planner's addresses, which keep the same card (a Trades Hall receipt stays one).
- No API change and no migration.

## Decisions

- One function decides what leaving takes off a device, so a way out added later cannot forget part of it. The steps
  that ask and remove (`useSignOutLayouts`, the shell's own asker) are only called, not changed; no planner store is
  edited.
- The access card knows whose layouts to ask about only from a confirmation made in the same tab, kept in memory per
  sign-in identity and forgotten at sign-out. It never asks about, or removes, layouts kept under anyone else.

## Checked

- Failing first: each new test was run on the code before its fix and failed there: the stuck-worker case (1 of 9 in
  `push-alerts.test.ts`), the leaving cases (8 of 10 in `LeavingTheDevice.test.tsx`; the header's case and the
  no-push case held already), the two outside-the-shell cases in `DashboardLayout.test.tsx`, three of the four note
  and receipt cases in `WorkspaceAccess.test.tsx` (the fresh-form case passes before the fix too, which drops every
  form), and five of the destination cases (the two that keep an ordinary failure retryable pass before the fix too).
  The later cases (the access card's question for a person confirmed earlier, the client home's way out, the venue
  page's wording, Send taken away once the venue takes no requests, the receipt after a move, and the question going
  with its sign-in) were not run on the code before their fixes; each asserts what the previous code did not do,
  by reading its diff.
- Green after the last merge of master, before the final commit: `LeavingTheDevice.test.tsx` 14 of 14. The final
  commit's new case, and `push-alerts`, `DashboardLayout` and `WorkspaceAccess` after the last two merges, are left
  to the pull request's CI (earlier on this branch they passed 9, 78 and 28 cases).
- Planted faults (each fix undone in the smallest way, its test run, the fix restored): five run, five caught. The
  sign-out reading the subscription before its time limit starts; a refusal outside the staff pages signing out
  without asking; the question about kept layout changes never drawn; the request form leaving the page while access
  is checked; the kept form not tied to the sign-in. The faults for the shared way out and for the request's
  destination were prepared and have not run.
- Not run locally: the web package's typecheck and lint, the whole suites and the browser suites, which this change's
  pull request runs in CI, and a walk through the access card in a browser (it shows only under the real sign-in
  provider; the local stack's sign-in bypass skips it).

## Open

- After a reload, nobody has been confirmed in the tab, so the access card's "Use another account" asks nothing, and
  layout changes the last person kept on the device stay until they expire (thirty days) or that person signs in
  there again. Recommended next step: keep the link between the sign-in identity and the person confirmed for it in
  the tab's session storage (gone when the tab closes, removed at sign-out), so a reload keeps it.
- Proposal words not yet saved are asked about only inside the staff pages. On the access card they are dropped
  without a question, as before this change; they live only in the page's memory, so nothing of them stays on the
  device.
- A session ended by the sign-in provider, or a sign-out in another tab, is not one of these ways out: nothing is
  asked or removed in this tab.
- For a request to reach a venue other than Trades Hall, the API must accept a venue-access request for that venue.
  Today the public enquiry route takes only the venues allowed to publish a walkthrough and answers "not found" for
  any other, which the card reports plainly. A signed-in route for access requests, which reads the email from the
  session and files the request with the venue named, is the suggested shape; it needs a disposable-PostgreSQL test
  for the venue it files with and the staff it notifies.
- Where a request goes when the page names no venue, once a second venue is admitted, is a product decision. Until
  then it goes to Trades Hall, named on the form.
- The request form is kept across a move between the planner's addresses without a reload (browser back or forward;
  the card itself links nowhere inside the app). After such a move, a venue found to take no requests still has
  Send taken away at the next address, and a receipt for another venue still reads "the venue this page is for".
  Recommended: tie the "takes no requests" state to the venue it was found for, and name the venue in the receipt
  once the card can show a venue's name.
- Still to run before merging: the planted faults for the shared way out (the header, a refusal and the access card
  each skipping it, and signing out before forgetting) and for the request's destination (the fixed venue back, the
  unreachable venue reported as an ordinary failure, the recipient not named, Trades Hall's second spelling sent as
  it stands).
