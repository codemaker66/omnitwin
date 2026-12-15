# Live co-editing (v1)

T-664. Two or more of a venue's team open the same layout and see each other
and each other's changes as they happen. Built 17 October 2026 from the 22 August
design (phases 2 and 3 of it; the design itself is private, rescued outside the repo).

## What v1 does

- **Presence.** A quiet row of initials beside the Inspector names the other
  people in this layout and, in the tooltip and accessible name, the room each is
  viewing. Presence is per connection: one person in two tabs is two entries.
- **Live changes.** Every placement, move and delete appears in the other people's
  scenes within one frame of reaching them. Measured on a local stack after warm-up:
  1–3 ms from one browser's action to the other browser's scene; production adds the
  round trip to the API. The durable commit follows: 436 ms from a gesture's end to a
  clean editor locally (the 400 ms co-editing debounce plus the save), 1.4–2.8 s while
  a headless browser was rendering the hall on the CPU.
- **Conflicts.** The last write to an object wins, in the server's order. When a
  later write lands on an object this person changed or has selected, they see
  "Alex moved this table" for about three seconds.
- **Access.** The layout's owner and the venue floor (admin, manager, staff,
  hallkeeper at that venue), plus Venviewer platform admins. A client (or the legacy
  planner role) is never admitted, even on a layout they own; they see nothing new.
- **Persistence.** The batch save and its `configurations.revision`
  compare-and-swap stay the only way the layout changes. Reconnecting refetches.

Out of scope for v1, with seams left for them: concurrent merging of the same
object (rebase is object-level; a field-level merge would slot into
`rebaseOntoServer`), shared undo (undo stays per person and per object id), and
offline edits (the overlay is dropped on disconnect; a queue would replace that).

## The two channels

| | Ephemeral (live) | Durable (the layout) |
| --- | --- | --- |
| Carries | Presence, the room viewed, live ops (whole-object state, real metres) | `placed_objects` via the batch save |
| Order | Per-room sequence stamped by the hub; the sender gets its own frame back | `configurations.revision` compare-and-swap |
| Stored | Nowhere. `ws/layout-live.ts` takes no database handle (a test asserts it) | Postgres, with a `configuration_layout_revisions` row per commit |
| Crosses over | `layout.changed { revision }` after every commit, no geometry | |

Every writer that advances the revision emits `layout.changed` on the event bus
after its transaction resolves: the authenticated batch, the public batch and the
websocket autosave. The single-object REST routes (`POST/PATCH/DELETE
/configurations/:id/objects/…`) do not advance the revision and so announce nothing;
the planner does not use them.

The websocket autosave (`update_objects`, `delete_object`, `flush`) has no
first-party sender, and its commit cannot land on a migrated database:
`configuration_layout_revisions_source_check` (migrations 0025, 0063) has never
admitted its `websocket_autosave` source, so every flush that reaches the insert
answers `AUTOSAVE_FAILED`. Found 27 Oct 2026 by the release audit's socket tests;
admitting the source (a migration) or retiring the socket's writes is an open
decision. Either way, each flush first reads its person again (below).

## Client rules

Code: `packages/web/src/lib/layout-live/` (pure core and the socket client),
`stores/editor-store.ts` (base snapshot, adopt, rebase, yield),
`components/editor/EditorBridge.tsx` (compose and decompose),
`components/editor/LayoutLiveLayer.tsx` (mount and presence row).

1. **Three documents.** BASE is the last document the server confirmed (load, save
   echo, adopted refetch). LOCAL is this person's editor: base plus their edits, and
   the only thing a save sends. The REMOTE OVERLAY holds other people's latest live
   op per object; the scene draws it on top of local, and it never enters local.
2. **Compose and decompose.** EditorBridge pushes `composeWithOverlay(local,
   overlay)` into the placement store. When the scene changes, `decomposeSceneItems`
   takes back only this person's edits: an item still showing a peer's state keeps
   the local object, a peer's unsaved placement (`remote:<connection>:<local-id>`) is
   skipped, and an object a peer deleted stays in the local document.
3. **Last write wins.** An op this client has sent but not yet seen echoed is the
   later write, so a peer's op on that object is ignored until the echo. Once
   echoed, a peer's higher sequence wins.
4. **Yield.** When a later peer write lands on an object this person changed, that
   object returns to the server copy and stays tied to it (also after a save's echo)
   until this person edits it again, so no save resends the older value.
5. **Adopt or rebase.** On `layout.changed` with a newer revision the client
   refetches: a clean editor adopts the server document wholesale; a dirty one keeps
   its changed objects and takes everything else from the server
   (`rebaseOntoServer`). An object this person changed that someone else deleted is
   dropped with a notice, not resurrected (the batch cannot update a deleted row).
   While live, a 409 does the same and saves again, and nobody is asked to choose a
   version (below).
6. **Pace.** A gesture's first change is sent at once; the frames after it are
   coalesced to one per 50 ms. While someone else is in the layout the autosave
   debounce drops from 3 s to 400 ms, so the room converges on the server's truth
   quickly and two people rarely race one revision.
7. **Reconnect.** A lost socket clears the overlay and pending state, shows
   "Reconnecting to the room…", backs off like the Diary, and resyncs from the server
   on the next `live.hello`. An overlay entry nobody commits expires after 15 s.

## A save refused in the room

Code: `stores/editor-store.ts` (`saveDocument`, its 409 branch) and
`lib/layout-live/refused-save.ts`. Two planners each save against the revision they
hold, so the second save to arrive is refused (409 `REVISION_CONFLICT`). In the room
the merge rules above always give a result, so the question "keep mine, or show their
version?" is never asked there; it stays for whoever is not merged (a layout open
without the room, a guest's plan, "Keep mine" meeting a third version, and work kept
on the device from an older revision, opened later).

- The refused save reads the newest copy and offers it to `adoptServerConfiguration`,
  the one place any copy is taken in, while it still holds the save (`isSaving`), so the
  live client's own read waits. Taken in, the work is saved again on it at once: three
  saves in a row at most, counting the first.
- If a drag or a press owns the document, the copy is not taken in and not kept: the
  gesture's end asks for the autosave, which goes on whatever is held by then (the live
  client takes its own copy in once the document is free; a refusal reads again).
- After the third refusal in a row, or when the read of the newer copy fails, the work
  stays unsaved and the save waits: 1, 2, 4, then 8 s each time, each a random length
  between half and all of that, so two planners refused together do not try again in
  step. The autosave's ticks send nothing meanwhile; a save sent another way (Save, Send,
  the page hiding, another layout opening) is the next try, brought forward. A save
  that lands, or fails any other way, starts the waits again from the shortest.
- The slate says "Saving" with the changes waiting (the older bars "Unsaved
  changes"), never "Saved", until a save lands. A refusal of another kind (offline, a
  layout sent for review, a held note) is said as it always was, and ends the waits.
- Cost at most: each refused save one read; three saves and three reads a run; waits
  alone start at most 18 runs in a minute (54 saves and 54 reads), against allowances of
  120 saves and 180 reads. Any other run starts from the person's own work, and only
  while no wait runs. Each refusal also needs a colleague's commit, which their own
  allowance bounds.

## Operating limits

- **One API replica.** The hub is an in-process map, like the Diary's. A second
  Railway replica would split a room in half with no error anywhere. A backplane
  (Redis, or a verified Postgres LISTEN/NOTIFY) is the precondition for a second
  replica.
- **Access is checked at join and every 20 s.** The heartbeat re-reads each member's
  role and venue, whether their Clerk account is still linked, and the layout's
  owner, venue and deletion; anyone no longer admitted gets `live.revoked` and is
  removed (the socket stays for autosave). A database error skips that pass rather
  than revoking all.
- **Every flush acts with the person's current role** (release audit configs-4):
  `persistAutoSaveSnapshot` reads the users row `FOR SHARE` inside its transaction
  (`ws/socket-identity.ts`) and judges the write with that role and venue
  (`canManageConfiguration`). A missing row or an unlinked or relinked Clerk
  account refuses the flush with `FORBIDDEN` and closes the socket, as does a move
  or a demotion that leaves the person unable to manage the layout (its owner who
  moves venue still can); a venue admin demoted to staff meets the review lock.
  A test-mode token names no Clerk account, so the seeded people (no `clerk_id`)
  are held to their row's role and venue alone. A Clerk account deleted by the
  `user.deleted` webhook is recorded in `general_audit_log` and never links a row
  again, so a screen reconnecting with a token issued before the deletion is
  refused. The row also keeps only a customer's access (`client`, no venue,
  platform role `none`). If it held a venue or platform role, every layout and
  enquiry it owned loses its owner and so becomes its venue's: a new account with
  the same email joins no live room as their owner, holds no event link and
  opens none of those enquiries. The email's pending invitations are revoked,
  and the row's active and invited workspace memberships removed, with the
  email's invited ones that never connected. So only an email invitation sent
  after the deletion brings a venue role back (a pending domain-wide invitation
  for the email's domain would too; nothing writes one today). The deletion
  record lists every id taken.
- **Removing someone from a venue's Team tab** (T-802, `DELETE
  /venues/:venueId/team/members/:userId`, `services/venue-team-removal.ts`)
  offboards them the same way at that venue, with the same steps
  (`services/offboarding.ts`), but keeps their account: the row becomes
  `client` with no venue and keeps its `clerk_id`, email and platform role, so
  the same Clerk account signs in again as a customer, and no deleted-account
  record is written. Every layout and enquiry it owned at that venue loses its
  owner and becomes the venue's; what it owns at any other venue stays its
  own, with the customer access that brings (its own plans there, and the
  events they admit it to). Only that venue's pending invitations for the
  email are revoked, and only memberships in that venue's workspaces removed.
  One `venue_team.member_removed` record names the remover and lists every id
  taken. The remover is judged again from the database, never themselves, and
  a platform role holder only by a platform administrator; a removal never
  takes the venue's last administrator. Removals at one venue take that
  venue's lock first, then the email's and the row (`FOR NO KEY UPDATE`, so
  the person's own layout save, which needs the row only to exist, is not
  held up), so two administrators removing each other cannot leave the venue
  without one. Only removals are held to that: deleting a Clerk account can
  still take a venue's last administrator, as before. Someone not on the
  venue's team is refused before any lock of theirs is taken. Notices
  addressed to the person about the venue (hold moves, rota changes,
  escalated requests) stop reaching them once they no longer belong to it.
  When access ends: HTTP reads the row on every request (no cache), so the
  next request is refused; one already past sign-in finishes with what it
  read. On an open socket, a Diary command and a layout flush re-read the row
  first and are refused at once (a command already past that read finishes);
  the heartbeat revokes the Diary connection and the live room normally
  within one 20 s beat, longer if a re-check is slow or fails, and until then
  the person can still receive the board's broadcasts and peers' live ops.
  The removed person is not emailed. Two residuals, neither made by a
  removal: an earlier invitation from this venue to another address of the
  person stays open (it shows under Waiting to join, where it can be
  cancelled), and someone who was once another venue's staff may still own
  layouts they made there.
- **Public-preview guests** keep single-person planning; the client never opens
  the live room for a public draft.
- The hub drops a client frame silently when it is malformed, over 128 KB or over
  30 frames a second (burst 40); it never closes a session over one. Object metadata
  is flat primitives only (a nested blob once crashed `JSON.stringify` on the relay).
  The websocket `maxPayload` is 1 MiB. A member more than 4 MiB behind skips frames.
  A sent op not echoed within 2 s stops counting as in flight.

## Verify

- Unit and socket tests: `pnpm --filter @omnitwin/api exec vitest run
  src/__tests__/ws/layout-live.test.ts` (two real sockets on the real route against a
  database stub that fails on any write) and `pnpm --filter @omnitwin/web exec vitest
  run src/lib/layout-live src/stores/__tests__/editor-store-live.test.ts`.
- Two browsers, live local stack (`e2e/layout-live-coediting.spec.ts`, self-gated):
  a disposable Postgres migrated and seeded, the API with `NODE_ENV=test` (it accepts
  the seeded JSON identity as a token), Vite in dev mode, then
  `E2E_LAYOUT_LIVE=1 E2E_START_SERVER=false E2E_BASE_URL=… E2E_API_URL=…` with
  `E2E_VENUE_ID`, `E2E_SPACE_ID` (Grand Hall) and the seeded `E2E_FIONA_ID`,
  `E2E_GRAHAM_ID` and `E2E_CLIENT_ID`. The spec edits through the planner's stores
  (one gesture per edit, as a drag makes it) and reads the other browser's placement
  store, which is what its scene draws. Use `expect.poll` over `page.evaluate` for
  async in-page checks: measured on Playwright 1.59, `waitForFunction` with an async
  predicate that always resolves `false` timed out once and then returned in 3–4 ms,
  so it cannot be trusted to wait. Restart Vite after editing a store: HMR then
  serves the app's copy under a `?t=` URL, and the spec's bare import gets a second,
  empty instance (the planner "never loads").
