# T-933: leaving a shared device leaves nothing of the last person, and a request for access goes to the venue it is for

- Status: built on its branch, in review. Not merged.
- Dependencies: none.
- Source: findings of the December 2026 review of the web app's sign-in and access screens, taken by goal 23
  ([T-924](T-924-the-house-behind-the-room.md)).

## What has changed

- Signing out forgets this device's alerts first, on the server and in the browser, within a second and a half.
  Reading the browser's subscription sat outside that limit, and the browser's `serviceWorker.ready` never settles
  where no worker could be registered (site data blocked, the worker file refused). On such a device the staff
  header's Sign Out did nothing at all. The read is now inside the limit, so the sign-out goes ahead.
- Every way out of the staff pages and the access screens now goes through one function,
  `components/auth/leave-device.ts` (`leaveThisDevice`): asked first about anything the person would lose, then this
  device's alerts forgotten while their token still works, and only then signed out. It serves the staff header's
  Sign Out (moved onto it, behaviour unchanged), "Use another account" on an access refusal inside the staff pages
  and outside them, and "Use another account" on the access card. Before, the last three signed out with the desk
  still subscribed, and the next person at the same screen went on receiving alerts meant for the last one (a request
  landed for them, a reply to their request). The refusal's button and the access card's say "Signing out…" and take
  one press.
- A refusal shown outside the staff pages (a hallkeeper sheet, the client's home, a proposal preview) signed the person
  out at once and left their kept layout changes in the browser for up to thirty days. Its "Use another account" now
  asks the question the staff header and the client home ask: Cancel keeps everything; "Discard and sign out" removes
  this person's kept layouts and the change record's set-aside entries, and nobody else's. Expired leftovers of theirs
  go without a question. That code loads with the refusal's button (a lazy chunk), not with the route guard, so the
  script every visitor loads carries no more than before.
- On the access card, "Check my access" took the request form off the page while the answer was awaited, and it came
  back closed and empty; after a request had been sent, the "Request sent" line went the same way and the request
  could be sent twice. The form now stays in the page, out of sight, while access is checked again or cannot be
  confirmed. The note, a request still on its way and the receipt are there when the answer comes back. A different
  sign-in gets a new, empty form.
- A request for access was filed with Trades Hall whatever venue the page was for, and the receipt said "The venue
  will reply". A request made on a venue's own planner address (`/v/<venue>/plan`) now goes to that venue and to no
  other. If that venue takes no requests (the enquiry route answers "not found" for it), the card says so and what to
  do next, and the details go nowhere else. Both spellings of Trades Hall's address are filed with Trades Hall.
  Anywhere else the request goes to Trades Hall as before, and the form says so by name before anything is sent, with
  where to turn for any other venue; the receipt names who will reply.
- No API change and no migration.

## Decisions

- One function decides what leaving takes off a device, so a way out added later cannot forget part of it. The steps
  that ask and remove (`useSignOutLayouts`, the shell's own asker) are only called, not changed; no planner store is
  edited.
- The access card asks nothing before signing out: no person has been confirmed while it shows, so nothing is kept
  under a name to ask about.
- Where a request for access goes when the page names no venue stays Trades Hall, now said on the form. Sending it to
  a venue that the enquiry route does not publish needs an API change, recorded under Open.

## Checked

- Failing first: each new test was run on the code before its fix and failed there: the stuck-worker case (1 of 9
  in `push-alerts.test.ts`), the leaving cases (8 of 10 in `LeavingTheDevice.test.tsx`; the header's case and the
  no-push case held already), the two outside-the-shell cases in `DashboardLayout.test.tsx`, three of the four note
  and receipt cases in `WorkspaceAccess.test.tsx` (the fresh-form case passes before the fix too, which drops every
  form), and five of the destination cases (the two that keep an ordinary failure retryable pass before the fix too).
- After merging master at e8c6dd003, the four test files this change touches pass: `push-alerts.test.ts` 9 of 9,
  `LeavingTheDevice.test.tsx` 10 of 10, `DashboardLayout.test.tsx` 78 of 78, `WorkspaceAccess.test.tsx` 28 of 28.
- Planted faults (each fix undone in the smallest way, its test run, the fix restored): five run, five caught. The
  sign-out reading the subscription before its time limit starts; a refusal outside the staff pages signing out
  without asking; the question about kept layout changes never drawn; the request form leaving the page while access
  is checked; the kept form not tied to the sign-in. The faults for the shared way out and for the request's
  destination were prepared and did not run, for want of time on the shared test machine.
- Not run locally: the web package's typecheck and lint, the whole suites and the browser suites, which this change's
  pull request runs in CI, and a walk through the access card in a browser (it shows only under the real sign-in
  provider; the local stack's sign-in bypass skips it).

## Open

- For a request to reach a venue other than Trades Hall, the API must accept a venue-access request for that venue.
  Today the public enquiry route takes only the venues allowed to publish a walkthrough (`TWIN_PUBLIC_VENUE_SLUGS`,
  Trades Hall by default) and answers "not found" for any other, which the card now reports plainly. A signed-in
  route for access requests, which reads the email from the session and files the request with the venue named, is
  the suggested shape; it needs a disposable-PostgreSQL test for the venue it files with and the staff it notifies.
- Where a request goes when the page names no venue, once a second venue is admitted: platform support, the venue of
  a pending invitation for that email, or a venue the person picks. Until then it goes to Trades Hall, named on the
  form.
- The client home's own Sign out asks about kept layout changes and removes them, but does not forget this device's
  alerts. Clients cannot turn alerts on; the switch is only on staff pages.
- Still to run before merging: the planted faults for the shared way out (the header, a refusal and the access card
  each skipping it, and signing out before forgetting) and for the request's destination (the fixed venue back, the
  unreachable venue reported as an ordinary failure, the recipient not named, Trades Hall's second spelling sent as
  it stands), and the web package's typecheck and lint on this branch.
