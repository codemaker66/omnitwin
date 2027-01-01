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
after its transaction resolves: the authenticated batch and the public batch. The
single-object REST routes (`POST/PATCH/DELETE
/configurations/:id/objects/…`) do not advance the revision and so announce nothing;
the planner does not use them.

The socket (`ws/layout-socket.ts`) saves no layout. Its first frame must be the
sign-in: any other is answered `UNAUTHORIZED` and the socket is closed. Signed in, it
takes pings and the frames whose type starts with `live.` (one the hub does not know
is dropped); any other is answered `VALIDATION_ERROR` and the socket stays open. Text
that is not JSON is answered `INVALID_JSON` at any time. Until T-775 it also took a
save of its own (`update_objects`, `delete_object`, `flush`), which no planner sent
and which, from 10 July 2026, the database refused.
[T-775's record](../state/tasks/T-775-socket-saves-removed.md) says why it went, and
what a new one would need.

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
   until this person edits it again, so no save resends the older value. An edit
   made over a peer's live change (ending a yield, or replacing their entry on
   screen) is the later write wherever it ends, back at the server copy included,
   so the merge keeps it (`changedOverColleague`); the peer's next live change, or
   a server copy that holds the object as this person has it, ends that.
5. **Read when behind, then adopt or rebase.** Reading the layout costs a request
   from the person's allowance. Each `layout.changed` only raises the latest revision
   announced; joining or rejoining the room owes one read. One read goes when the
   latest revision announced is above the one held (or a join is owed), no read is
   out, and neither this person's own save nor a pointer gesture of theirs owns the
   document (`isSaving`, `isEditorGestureActive()`): one read for every announcement
   so far. While a save or a gesture owns the document nothing is sent; the question
   is asked again on every change to the editor's store and on the overlay's
   one-second sweep, never by a timer of its own. A read that answers while a save or
   a gesture has taken the document is kept, through a dropped room too, and adopted
   once the document is free if it is newer than the revision then held; one more
   read follows for anything announced since. A clean editor adopts the server
   document wholesale; a dirty one keeps its changed objects and takes everything
   else from the server (`rebaseOntoServer`). An object this person changed that
   someone else deleted is dropped with a notice, not resurrected (the batch cannot
   update a deleted row). A read that fails stays owed: none goes out until a wait is
   over (2 s, then 4, 8, 16 and 30 s each time). News (an announcement or a join) ends
   a wait once 2 s have passed since the failure; a dead link brings none. A wait
   longer than the longest (a clock set back) is over, and an answer starts the waits
   again. Joining the room starts them again too, and its read goes at once: a read
   still out no longer counts, though its answer is a copy like any other. One at
   most is left out so: in a room that keeps dropping over a slow link the next join
   waits for the newest read, and there are never more than two out. A refusal
   time does not cure (401, 403, 404, or an answer the page cannot read) is not tried
   again by itself, and holds back only what was known when its read was sent: news
   since then asks once. While live, a 409 rebases and retries once instead of
   asking which version goes on (planner-saving.md). The layout's save
   (`POST /configurations/:configId/objects/batch`, 120 a minute) and its whole read
   (`GET /configurations/:id`, 180 a minute, no HEAD) each have an allowance of
   their own per person, apart from the 100 a minute (200 for a venue's own people)
   that most requests share. The change history sent beside a save
   (`POST /configurations/:configId/actions`) has 100 of its own.
6. **Pace.** A gesture's first change is sent at once; the frames after it are
   coalesced to one per 50 ms. While someone else is in the layout the autosave
   debounce drops from 3 s to 400 ms, so the room converges on the server's truth
   quickly and two people rarely race one revision.
7. **Reconnect.** A lost socket clears the overlay and pending state, shows
   "Reconnecting to the room…", backs off like the Diary, and resyncs from the server
   on the next `live.hello`. One that has brought nothing for 45 s, a ping's answer
   included, is lost too, though the browser still calls it open
   ([how](diary.md#who-may-listen-on-the-live-channel)).
   An overlay entry nobody commits expires after 15 s.

## Operating limits

- **One API replica.** The hub is an in-process map, like the Diary's. A second
  Railway replica would split a room in half with no error anywhere. A backplane
  (Redis, or a verified Postgres LISTEN/NOTIFY) is the precondition for a second
  replica.
- **Access is checked at join and every 20 s.** The heartbeat re-reads each member's
  role and venue, whether their Clerk account is still linked, and the layout's
  owner, venue and deletion; anyone no longer admitted gets `live.revoked` and is
  removed (the socket stays open and hears nothing more). A database error skips
  that pass rather than revoking all.
- **That re-check judges the person's current role**, never the one they signed in
  with (release audit configs-4; `revalidateLayoutLiveRooms` and
  `ws/socket-identity.ts`). A missing row or an unlinked or relinked Clerk account
  ends the membership, as does a move or a demotion that leaves the person outside
  the rule for joining (a staff member who owns the layout and moves venue keeps it).
  A test-mode token names no Clerk account, so the seeded people (no `clerk_id`)
  are held to their row's role and venue alone. A Clerk account deleted by the
  `user.deleted` webhook is recorded in `general_audit_log` and never links a row
  again, so a screen reconnecting with a token issued before the deletion is
  refused. The row also keeps only a customer's access (`client`, no venue,
  platform role `none`). If it held a venue or platform role, every layout and
  enquiry it owned loses its owner and so becomes its venue's: a new account with
  the same email joins no live room as their owner and opens none of those
  enquiries. What let any deleted account in to an event ends too, and what let
  its email in that nobody had taken up. The email's pending invitations are revoked,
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
  own, with the customer access that brings, and so does what it is let in to
  there. What let it in to an event at this venue ends. Only that venue's pending invitations for the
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
  read. On an open socket, a Diary command re-reads the row first and is
  refused at once (a command already past that read finishes);
  the heartbeat revokes the Diary connection and the live room normally
  within one 20 s beat, longer if a re-check is slow or fails, and until then
  the person can still receive the board's broadcasts, and send and receive live
  ops.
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
