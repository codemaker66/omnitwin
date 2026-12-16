# T-775: the layout socket saves no layout

- Status: done. Merged on 16 December 2026 as dd8a45d29 (#622), and live.
- Impact: 2. Effort: 2 days estimated. Dependencies: T-759.
- Source: the release lead's review of #507 (T-759), 28 November 2026, which asked for a decision: remove the socket's
  save, or make it work. The fault itself was found by the release audit's socket tests on 27 October 2026.

## The decision

Remove it, 15 December 2026. `/ws/configurations/:configId` took `update_objects`, `delete_object` and `flush`
frames and wrote a layout from them. Two facts settled it:

- **It could not work.** Since 10 July 2026 (020fdb829) each save has also written a `configuration_layout_revisions`
  row with the source `websocket_autosave`, and `configuration_layout_revisions_source_check` (migrations 0025 and
  0063) has never admitted that source. The insert fails and the whole transaction goes back, so no save by this path
  can have landed since.
- **Nothing sent it.** No commit of the web app or the shared types has ever held the frames' names. The planner saves
  through the batch routes.

Making it work would have cost a migration, a lock shared with the note-retention pass, and a second write path to keep
to the same rules as the batch: venue access, the review lock, the room's floor and a guest plan's notes. #260, #274,
T-759 and T-773 each had to change it for one of those, for saves that could not land.

## What changed

- `packages/api/src/ws/auto-save.ts` is now `ws/layout-socket.ts`, and holds only what the socket does: sign a
  connection in, join it to the layout's live room if its person may, and re-check everyone in those rooms.
- Once signed in, a frame that is neither a ping nor a `live.` frame, the three old ones included, is answered
  `VALIDATION_ERROR` ("Unknown message type"), and the socket stays open.
- `layout.changed` no longer names `websocket_autosave` as a source, and `readCurrentSocketUser` no longer offers the
  row lock that only these writes took.
- No migration: the check still names the three sources that write.
- The release lead's first review found that the removed socket tests were the only ones to meet a locked layout as the
  venue's ordinary staff or as a platform admin. Those two halves of the review lock are now held on the routes that
  save (`placed-object-batch-postgres.test.ts`), and a test on the real route holds that the 20-second beat runs the
  access re-check (`ws/layout-live.test.ts`).

## After the merge

- 16 December 2026: a read-only check of the live socket passed. The API reported the merge's commit. Without signing
  in, a frame that is not JSON was answered `INVALID_JSON` and the socket stayed open, and a ping before sign-in was
  answered `UNAUTHORIZED` and the socket was closed. Nothing was read or written. Both answers are the same before and
  after this change, so the commit the API reports is what shows the new module is the one running. The evidence is in
  the lane's private notes.

## If a socket save is ever wanted

Send it through the batch's own code, not a second writer, and admit its source in the check first. Its updates must take
the same lock as the signed-in batch, or they can put back a note the retention pass is removing.

## Open

- Four comments in the web app still speak of its save: two in `lib/layout-live/live-client.ts`, one in
  `e2e/planner-submit.spec.ts` and one in `pages/diary/hooks/useDiaryLive.ts`. Left for the next change there, so that
  this one stays in the API.
- T-773's row in the older task list still names the socket's `update_objects` among the paths its rule covers. The
  correction is in T-773's close-out, #628.
