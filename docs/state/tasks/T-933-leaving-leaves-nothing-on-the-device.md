# T-933: what leaving a shared device takes with it, and where a request for access is recorded

- Status: built on its branch, in review. Not merged.
- Dependencies: none.
- Source: findings of the December 2026 review of the web app's sign-in and access screens, taken by goal 23
  ([T-924](T-924-the-house-behind-the-room.md)), and two independent reviews of this branch.

## What has changed

Leaving the device:

- Every way out goes through one function, `components/auth/leave-device.ts` (`leaveThisDevice`): the staff header's
  Sign Out, "Use another account" on an access refusal inside and outside the staff pages, "Use another account" on
  the access card, and the client home's own Sign out. In order: the question about what the person would lose;
  then the attempt to remove this device's alerts while their token still works; only then the sign-out.
- The sign-in is noted at the press. If another sign-in takes the tab before the alerts are dealt with or before the
  sign-out (from another tab of the same browser), nothing more is done for the earlier one: none of the new
  person's alerts is touched, the new person is not signed out, the page holds again and the way out is offered
  again.
- The alerts, in `lib/push-alerts.ts`. Within a second and a half, each step tried once and none confirmed: the
  browser drops its subscription, the server is asked to forget the device (it removes only a row saved against the
  person asking), and the alerts this device still shows are closed (an alert about a reply carries its opening
  words). Reading the subscription is inside that limit, so a device whose alert worker never started no longer
  holds the sign-out for good. A subscription found after the limit, or once another person is signed in, is left
  alone: the request to forget it would carry their token, and it may be theirs.
- What each way out asks about. The staff header and a refusal inside the staff pages: an unfinished stock
  correction, proposal words not yet saved, and layout changes kept on the device. A refusal outside the staff
  pages, the access card and the client home: layout changes kept on the device. "Discard and sign out" removes that
  person's kept layouts and the change record's set-aside entries, and nobody else's; Cancel keeps everything. If
  more layouts were kept since the question opened (in another tab of the same person's), Discard asks again with
  the new count and removes nothing until then.
- A refusal shown outside the staff pages used to sign out at once; it now asks as above. That code loads with the
  refusal's button, not with the route guard, so the script every visitor loads carries no more than before.
- The access card asks about the kept layouts of the person the API last confirmed in the same tab for the same
  sign-in (`components/auth/confirmed-here.ts`, memory only), who is put in front of the card when a check made
  behind a later page is refused or cannot be made. Another sign-in is asked nothing and touches nothing of theirs,
  and a question open when another sign-in takes the card goes with it.
- The staff header's Sign Out, like the refusal's and the access card's buttons, reads "Signing out…" once the person
  is going and takes no second press.

A request for access, on the access card:

- Where it is recorded: with the venue the page's own address names (`/v/<venue>/plan`), or, on the sign-in pages,
  the venue whose planner address the person returns to (`/login?returnTo=/v/<venue>/plan`, as an event link sends
  them; the return address is checked as the sign-in page checks it). Both spellings of Trades Hall's address are
  filed with Trades Hall. Anywhere else it is recorded for Trades Hall Glasgow, which the form names first, with
  where to turn for any other venue. It is never sent for another venue in its place.
- What the card says: before sending, "A request sent here is recorded for <venue>, with this email address"; after,
  "Request recorded for <venue>, with <email>". It names no reader and promises no reply: the enquiry route stores the
  request under the venue, then emails that venue's team, or an address the deployment names when the venue has
  nobody to tell, or nobody, and answers the same either way.
- When the enquiry route answers with its own "not found" (its code, not only the status), the venue takes no
  requests here, for Trades Hall as for any other venue: the card says so and what to do next, and "Send request" is
  taken away (each try would spend one of the requests an hour the public route allows a connection). Any other
  refusal stays open to another try. When no answer comes, or the server fails, the card says it could not confirm
  the request arrived and that sending again may record it twice.
- The note, a request on its way and its receipt are kept per sign-in and per venue: through "Check my access", a
  refusal and a connection failure, and through a move between the planner's addresses (browser Back or Forward keep
  the same card). A note typed for one venue is never offered or sent for another; an answer that comes after such a
  move stays with the venue it was sent for; an answer that comes once another sign-in has the card is dropped. The
  next sign-in gets an empty form.

No API change and no migration.

## What leaving does not remove

- Other data the app keeps on the device by design, for example the planner's own markup and work queued while
  offline. A sign-out does not remove it, and this change does not change that.
- After a reload nobody has been confirmed in the tab, so the access card's "Use another account" asks nothing, and
  layout changes the last person kept stay until they expire (thirty days) or that person signs in there again.
- Proposal words not yet saved are asked about only inside the staff pages; elsewhere they are dropped with the page,
  as before. They live only in the page's memory.
- A session ended by the sign-in provider, or a sign-out in another tab: nothing is asked or removed in this tab.
- An alert the browser is sent after its subscription could not be dropped is still shown by the worker; nothing
  confirms that the server or the browser forgot the device.

## Decisions

- One function decides what leaving takes off a device, so a way out added later cannot forget part of it. The steps
  that ask and remove are only called; the one change to them is that Discard counts the kept layouts again. No
  planner store is edited.
- The card promises a record with a named venue, not a reader or a reply, because the route alone decides who is
  told and the card cannot see that.

## Checked

- Failing first, on the code before each fix (logs kept with the branch's working notes): the stuck-worker case (1 of
  9 in `push-alerts.test.ts`), the shared way out (8 of 10 in `LeavingTheDevice.test.tsx`), the refusal outside the
  staff pages (2 cases in `DashboardLayout.test.tsx`), the note and receipt kept through a check (3 of 4 in
  `WorkspaceAccess.test.tsx`), and the destination by address (5 of 28 in `WorkspaceAccess.test.tsx`).
- After the second review, `WorkspaceAccess.test.tsx` was run against the access card as it stood before those
  fixes: 15 of 37 cases failed, each at a new assertion (the new words, the route's own "not found", the unconfirmed
  answer, the sign-in page's return address, the form kept per venue). One per-venue case failed there at the
  receipt's new words before reaching its move, so its per-venue part is not shown failing. The other new cases of
  that round (the late alert lookup, the way out overtaken by another sign-in, Discard asking again, the header's one
  press, shown alerts closed) were not run locally on the code before their fixes; the hosted run below does it.
- On hosted machines before the push, on this change joined with master: the files of new cases on master's own
  code (for each new case, whether it fails there), the same files on the final code, the whole web suite, the web
  package's typecheck, lint of the changed files, the new cases five times over beside busy processes, and planted
  faults (each decision of the change undone in the smallest way, against the cases that must catch it). The pull
  request gives the figures, names the new cases that pass on master too, and lists every fault.
- The hosted runs found four things no local run had, each fixed here before the push. The lint rule that refuses a
  condition it can prove constant read the alert code's second look at the time limit as always false; both looks
  now go through one function, and two cases were added for the second look (the browser's answer about the
  subscription coming after the limit; another sign-in while it is still answering): with that look taken out both
  fail and the file's other twelve pass. An existing test's stand-in for the router lacked what the access card now
  reads from it. The guard that walks the planner's imports (`planner-keyboard-owner.test.ts`) follows a type's
  import like any other, and through the type the shared way out had imported from the staff shell it reached the
  staff pages' layout, which reads Escape; the type is written out in `leave-device.ts` now, and the walk reaches
  no file of the staff pages. And one planted fault was not caught: an answer that is no answer of the API's, said
  as "did not send"; a case was added ("says a request may have arrived when the answer could not be read…"), which
  fails with that fault planted while the file's other 37 pass.
- Not run: the browser suites (the pull request's CI runs them), and a walk through the access card in a browser (it
  shows only under the real sign-in provider; the local stack's sign-in bypass skips it).

## Open

- The API, for a request to reach a venue other than Trades Hall: the public enquiry route takes requests only for
  the venues allowed to publish a walkthrough (Trades Hall by default) and answers "not found" for any other. Before
  another venue is admitted it should also tell only that venue's own team (no deployment-wide fallback address for a
  venue-access request) and say whom it told. Suggested shape: a signed-in route that reads the email from the
  session, files the request with the venue named and notifies only that venue's staff, proved on a disposable
  PostgreSQL database.
- A sign-out that the provider refuses: the local sign-out runs first, so the refusal's retry is gone by then, and the
  staff header ignores the refusal. Keeping a retryable way out until the provider confirms needs the sign-in page
  not to send a still-confirmed person straight back (it does today), and a walk under the real provider.
- The alert worker could stop showing alerts once the device has been left (a marker it reads, cleared when someone
  switches alerts on again).
- The access card's "Use another account" asks the server to forget the device with the token of an identity that was
  never confirmed; any authenticated request accepts an invitation that has just arrived for it. Recommended: skip the
  server request when nobody was confirmed in the tab; the browser's own unsubscribe still runs.
- After a reload: keep the link between the sign-in identity and the person confirmed for it in the tab's session
  storage, removed at sign-out, so the card can still ask.
- Where a request goes when the page names no venue, once a second venue is admitted, is a product decision. Until
  then it is recorded for Trades Hall, named on the form.
- The second spelling of Trades Hall's address in the card is a fixed list in the web; it should be reserved, or
  checked against the venue's own slug, before another venue could take that slug.
- Inside the staff pages, discarding proposal words and then cancelling the next question about kept layouts still
  loses the words (existing order of the shell's questions).
- A refusal whose button's code fails to load offers a link to the sign-in page, which sends a confirmed person back.
