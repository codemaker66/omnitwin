# Planner saving: leaving the page, the layout and the device copy

What keeps a planner's work when they stop, switch or close. Read the code
named here before changing any of it; the tests named beside each rule are the
guarantee.

## The pieces

- **Autosave** (`components/editor/EditorBridge.tsx`): a scene change schedules
  a save 3 s later (`scheduleAutoSave`); a save in flight is waited for, never
  dropped; offline and a pending conflict spend no tick. `flushAutoSave` sends
  at once and reports `true` only when the server holds the latest document.
- **The device copy** (`lib/anonymous-planner-draft.ts`): every write of unsaved
  work is kept in localStorage under the person's own key (a guest's under the
  layout's), with the server revision and objects it was edited from. The
  store's `keptOnDevice` is true only when this device really holds the
  current work (not over 1,000 pieces, storage allowed, not mid-gesture).
- **The batch save** (`stores/editor-store.ts` `saveDocument`): a full sync
  with the revision's compare-and-swap; a save sent as the page goes travels as
  `keepalive` when its body is at most 60,000 bytes (`api/client.ts`;
  browsers refuse more than 64 KiB of pending keepalive bodies). A larger
  layout still goes, as an ordinary request, while the page stays.

## Leaving (QoL D-01, D-X2, D-X3)

| When | What happens | Tests |
| --- | --- | --- |
| The page is hidden | The device copy is written (mid-gesture too) and unsaved work is sent at once, keepalive, once. | `editor-bridge-leave.test.tsx`; e2e `planner-work-survives.spec.ts` |
| The page closes (`pagehide`) | The same, unless the hide already sent it. A closing tab may cancel the request: the device copy is the guarantee, not the request. | the same |
| `beforeunload` | The browser is asked to hold the page only for unsaved work this device does **not** keep. | `editor-bridge-leave.test.tsx` |
| The planner's route unmounts | The waiting autosave is flushed, not cancelled. | `editor-bridge-leave.test.tsx` |
| Another layout opens in this page | `loadConfiguration` runs `saveBeforeLayoutChange` beside its read: the outgoing work gets up to `LAYOUT_CHANGE_SAVE_MS` (2 s), a save already in flight first. What does not arrive stays on this device and `leftBehind` says so on the next layout. | `editor-store-leaving.test.ts` |
| The slate switches room or layout | The slate awaits the same call before navigating (its line says "Saving · N changes"). Work this device cannot keep holds the switch, with Try again and "Open … without them". The room switch names the layout it leaves in the navigation state (`lib/planner-room-switch.ts`) so `EditorPage` closes exactly that one and the bootstrap opens the room. | `slate-leaving.test.tsx`, `EditorPage.room-switch.test.tsx`, e2e |
| The layout opens with a device copy | The copy restores as one undo step ("Restore changes kept on this device") with `restoredFromDevice` for the receipt, unless the server already holds it (`lib/saved-layout-content.ts`, compared at the database's precision, new pieces paired by content) or it changes nothing; then it is forgotten and the layout opens clean, with no conflict. The load's request for a save waits for the bridge (the page shows its loading screen during the load, so the bridge mounts after it): `requestAutosave` hands a request made with no bridge listening to the next one registered. | `editor-store-leaving.test.ts`, `restored-work-autosave.test.tsx` (without StrictMode: in development its remount flushes the work and hides a missing save) |
| A save meets a newer revision | Before raising the conflict, the save reads the newer copy; when it holds exactly this document (an earlier save of it landed unheard: sent as the page hid, or before a switch, then answered to a session that had moved on) the save is taken as done, placed pieces taking the server's ids (`adoptAsSaved`). | `editor-store-leaving.test.ts` |
| The room switch closes the layout | `closeLayout` seals the open gesture and sends the action log's unsent tail, as a load does, then resets. Only the slate's own navigation is approved to close at once (`lib/planner-room-switch.ts`); reaching that history entry another way gives the work its chance first, and work that can be neither saved nor kept keeps the layout open. | `EditorPage.room-switch.test.tsx`, `editor-store-leaving.test.ts` |

The receipt and the left-behind note stay until the person's next change to
the open layout (the undo timeline's newest step moves) or another load; the
words are in `lib/editor-save-status.ts` (`restoreReceipt`, `leftBehindWords`,
`heldLayoutChange`). The new chrome shows them under the slate's plane; today's
chrome docks them where its save-error toast docks.

## A piece's identity in the batch save

Both batch routes (`packages/api/src/routes/placed-objects.ts`,
`public-configs.ts`) accept, for a piece sent without `id`, a `newId`: a uuid
its planner made for it. Both are taken in small letters, and a piece that
carries both is refused (400). Inside the save's transaction
(`lib/placed-object-batch.ts`):

- a `newId` that is already a row of this layout is that row, rewritten with
  what is sent (`ownIdentities`). A row the batch names more than once, by its
  identity among them, is one piece, its last entry, answered and logged once;
- any other is inserted under it, so a stored piece's id is its identity;
- one that is a row of another layout refuses the save whole, with 409
  `PIECE_IDENTITY_TAKEN` and the identities in `details`. Under any other id the
  piece could not be known again if the answer were lost. The planner makes
  those pieces new identities and sends the save again on the same revision.

What a planner whose save's answer was lost can count on:

- Sent again on the revision it was first sent against, the save is refused 409
  `REVISION_CONFLICT` like any stale save, before any identity is read.
- Once the planner has taken the newer revision, a `newId` that is a row here is
  rewritten with what is sent, over any change made since, and one whose row
  was removed since is stored again, as "Keep mine" does. So the planner treats
  a row whose id is one of its unanswered identities as stored, and keeps the
  server's values unless the person changed the piece after sending it.

The floor rule looks a piece up by id or identity. A page that sends no `newId`
is answered as before. An API that does not know it drops it: once pages send
identities, the API is never rolled back past this step
(`docs/operations/deploy-flow-current.md`). The cases are on PostgreSQL in
`packages/api/src/__tests__/placed-object-batch-postgres.test.ts`.
