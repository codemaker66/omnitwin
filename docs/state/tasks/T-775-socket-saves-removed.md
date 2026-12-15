# T-775: the layout socket saves nothing

- Status: in-progress, in review.
- Impact: 2. Effort: half a day. Dependencies: T-759.
- Source: the release lead's review of #507 (T-759), 28 November 2026, which asked for a decision: remove the socket's
  save, or make it work. The fault itself was found by the release audit's socket tests on 27 October 2026.

## The decision

Remove it, 15 December 2026. `/ws/configurations/:configId` took `update_objects`, `delete_object` and `flush`
frames and wrote a layout from them. Two facts settled it:

- **It could not work.** Each save also wrote a `configuration_layout_revisions` row with the source
  `websocket_autosave`, and `configuration_layout_revisions_source_check` (migrations 0025 and 0063) has never
  admitted that source. The insert fails and the whole transaction goes back, so no save by this path can have landed
  since 0025.
- **Nothing sent it.** No commit of the web app or the shared types has ever held the frames' names. The planner saves
  through the batch routes.

Making it work would have cost a migration, a lock shared with the note-retention pass, and a second write path to keep
to the same rules as the batch: venue access, the review lock, the room's floor and a guest plan's notes. #260, #274,
T-759 and T-773 each had to change it for one of those, for saves that could not land.

## What changed

- `packages/api/src/ws/auto-save.ts` is now `ws/layout-socket.ts`, and holds only what the socket does: sign a
  connection in, join it to the layout's live room if its person may, and re-check everyone in those rooms.
- A frame it does not know, the three old ones included, is answered `VALIDATION_ERROR` ("Unknown message type"), and
  the socket stays open.
- `layout.changed` no longer names `websocket_autosave` as a source, and `readCurrentSocketUser` no longer offers the
  row lock that only these writes took.
- No migration: the check still names the three sources that write.

## If a socket save is ever wanted

Send it through the batch's own code, not a second writer, and admit its source in the check first. Its updates must take
the same lock as the signed-in batch, or they can put back a note the retention pass is removing.

## Open

- The release lead's review, the merge, and a read-only check that live co-editing still connects.
- `packages/web/src/lib/layout-live/live-client.ts` and `e2e/planner-submit.spec.ts` still call it "the auto-save
  socket" in comments. Left for the next change there, so that this one stays in the API.
