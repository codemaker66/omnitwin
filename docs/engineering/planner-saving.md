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
  A page never writes over another page's copy: it uses the layout's key when
  that is free, its own, or holds a copy it brought back; otherwise a key of
  its own (`<key>:<page id>`). Pages from before this read the layout's key
  alone, so the first page with unsaved work keeps its copy where they look.
  A page that hears another write over its copy writes its work to its own key
  at once. A copy goes only when its work is stored, when the person discards
  it, or when another page's copy that carries its work has been written.
  A copy also keeps the state an unanswered save of its page sent of each
  piece the person has changed or taken away since, for that save may have
  been stored with its answer lost: opening the layout changes back, or takes
  away, a row the server holds exactly so (a dressing taken off again, a move
  put back, a new table taken away). A row someone has changed since goes into
  the copy's base as the page last sent it: the copy keeps the person's change,
  and the question its version is behind on names the other person's, never
  settling it unsaid either way. A row still as the copy's own base holds it
  (no save of it landed, and nobody touched it) is no change of anyone's, and
  is left as it is. Not repaired: a guest's put-back of a piece whose row holds
  a note their browser is not shown is still dropped without a word, as before.
  Old and new pages during a release: a new page restores an old page's copy
  under the layout's key; an old page restores the first new page's copy there,
  and leaves a second page's own key alone until a new page opens the layout.
- **The batch save** (`stores/editor-store.ts` `saveDocument`): a full sync
  with the revision's compare-and-swap; a save sent as the page goes travels as
  `keepalive` when its body is at most 60,000 bytes (`api/client.ts`;
  browsers refuse more than 64 KiB of pending keepalive bodies). A larger
  layout still goes, as an ordinary request, while the page stays. Each piece
  not yet answered carries its identity (`newId`, about 47 bytes more), so a
  layout with many new pieces passes that budget sooner.

## Leaving (QoL D-01, D-X2, D-X3)

| When | What happens | Tests |
| --- | --- | --- |
| The page is hidden | The device copy is written (mid-gesture too) and unsaved work is sent at once, keepalive, once. | `editor-bridge-leave.test.tsx`; e2e `planner-work-survives.spec.ts` |
| The page closes (`pagehide`) | The same, unless the hide already sent it. A closing tab may cancel the request: the device copy is the guarantee, not the request. | the same |
| `beforeunload` | The browser is asked to hold the page only for unsaved work this device does **not** keep. | `editor-bridge-leave.test.tsx` |
| The planner's route unmounts | The waiting autosave is flushed, not cancelled. | `editor-bridge-leave.test.tsx` |
| Another layout opens in this page | `loadConfiguration` runs `saveBeforeLayoutChange` beside its read: the outgoing work gets up to `LAYOUT_CHANGE_SAVE_MS` (2 s), a save already in flight first. What does not arrive stays on this device and `leftBehind` says so on the next layout. Work that can be neither saved nor kept holds the load, as the slate holds its switch (`lib/planner-held-leaving.ts`): the layout stays, the page puts its address back in the same history entry, and the slate (today's chrome: where its save notices dock) gives the slate's words with the other layout's name ("that layout" when its read failed: a read that fails holds too, rather than put the plan's failure screen over the work). Try again that saves, or "Open … without them" (which alone lets a load go on over the work), goes where the person was going, replacing that entry again, so Back and Forward keep their shape. That choice belongs to the load that follows it: the load takes it as it begins, before its read, however slow the read; the editor's reset forgets it, and the slate's room switch, which closes the layout with no load, never leaves one standing. | `editor-store-leaving.test.ts`, `EditorPage.address-hold.test.tsx`, `slate-leaving.test.tsx`, `PlannerLeavingNotes.test.tsx` |
| The slate switches room or layout | The slate awaits the same call before navigating (its line says "Saving · N changes"). Work this device cannot keep holds the switch, with Try again and "Open … without them". The room switch names the layout it leaves in the navigation state (`lib/planner-room-switch.ts`) so `EditorPage` closes exactly that one and the bootstrap opens the room. | `slate-leaving.test.tsx`, `EditorPage.room-switch.test.tsx`, e2e |
| The layout opens with copies from several pages | Every copy of this person's (or, with none, a guest's) whose page has gone comes back (`copiesToRestore`; an open page's stays that page's, a copy another carries comes with it). Those that change nothing or the server holds are forgotten; the rest restore oldest first, one undo step each with the same words, each applying only what its page changed over what is there by then (`lib/kept-copies.ts`); where two changed one piece the later stands and Undo goes back to the other. Together they restore unless the server holds what they hold, even where they come back to where the oldest started; the receipt counts each piece any of them changed. A copy kept without a guest plan's notes, opened where they are read, takes the notes it never read on its own, before the copies are put together, so a note another page cleared stays cleared. They are put together on the newest version any of them was edited from, or the server's own when that is newer, so what a save changed between two versions stays as it left it. Copies from older versions overwrite nothing newer unless they changed a piece the server has changed since and does not already hold as the copy left it: with none, the whole restores with no question; with one, the whole is the question, from the oldest such version, and it names exactly those pieces (each as the copy had it before changing it is the question's base). "Show the newer version" then still gives up all the work brought back, not only the pieces named; a single copy from an older version still asks, whatever it changed. The page's own copy then carries them, and they go once it is written or the work saved. | `kept-copies.test.ts`, `editor-store-kept-copies.test.ts`, `kept-copies-sessions.test.ts` |
| The layout opens with a device copy | The copy restores as one undo step ("Restore changes kept on this device") with `restoredFromDevice` for the receipt, unless the server already holds it (`lib/saved-layout-content.ts`: every piece there under its own id or the identity it was sent under, as kept, compared at the database's precision, and nothing else) or it changes nothing; then it is forgotten and the layout opens clean, with no conflict. The load's request for a save waits for the bridge (the page shows its loading screen during the load, so the bridge mounts after it): `requestAutosave` hands a request made with no bridge listening to the next one registered. | `editor-store-leaving.test.ts`, `restored-work-autosave.test.tsx` (without StrictMode: in development its remount flushes the work and hides a missing save) |
| A save meets a newer revision | Before raising the conflict, the save reads the newer copy; when it is nothing but a save of this page's whose answer never came (every piece that save sent there under its id or identity, as sent, and nothing else) it is taken as that save's answer, and nobody is asked (`answerUnheardSave`). | `editor-store-leaving.test.ts`, `piece-identity.test.ts` |
| The person chooses the other version ("Show the other version", the Reload of today's chrome) | With nothing unsaved and no question standing nothing is given up, so it reads the layout again as any reload of it does, and a read that fails shows the plan's own screen for a reload that failed (`failedReload`). Otherwise `reloadAfterConflict` reads that version first; while the read is out the question, the work and its device copy all stay, and nothing saves. A read that fails (or is older than the version asked about; with no question left by then, older than the page's own revision) leaves the question with the sentence "Keep mine" has for it; the slate says such a failure first under the question's own heading, and never a server's own message. Only once the version is there, and only if the work on screen is still what it was at the press (the room stays open meanwhile: a change made then, or one under the pointer, keeps everything and the question stands), do this page's copy and the copies it carried go, and the version opens in the same step, without the loading screen, so the planner never unmounts holding the work given up. Today's chrome's Reload shows the house working state until then. | `editor-store-conflict-choice.test.ts`, `slate-save-state.test.ts`, `slate-leaving.test.tsx`, `save-error-toast-timeline.test.tsx`, `piece-identity-sessions.test.ts` |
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

## A save whose answer is lost

The batch save is stored whole or not at all, against the revision it names;
its answer can still be lost (a connection that drops as it comes back, a
gateway that gives up after the commit, the browser sending it twice, a page
frozen as it hides). Nothing then guesses which stored piece is whose:

- Every piece not yet answered is sent with an identity the planner made for
  it the first time it went (`newId`), the same every time after, through a
  failed save, "Keep mine", a held note's second try, an undo, a redo and a
  reload (the device copy keeps it). The API stores the piece under it, and a
  piece sent again under an identity that is already a row of the layout is
  that row (`packages/api/src/lib/placed-object-batch.ts` `ownIdentities`).
- A newer copy that holds a row under a piece's identity holds that piece: it
  takes the row's id wherever an answer would give it (document, confirmed
  copy, undo, selection, a held drag, words being typed, the live room; the
  change record's tail goes with the next save). One that does not hold it does
  not, and the piece goes again.
  When the copy proves which unanswered save landed (it holds a piece minted on
  this page that only that save carried), it is read as that save's answer.
- A row an unanswered save left out may be gone by it: brought back with Undo,
  it goes as new under its own id. So does a piece their version deleted that
  "Keep mine" brings back: two people who each bring the same piece back store
  it once. A newer copy taken in that no longer holds such a row keeps the step
  that took it away, as an answer does: it is the person's own change, not
  someone else's (`adoptServerConfiguration`), so Undo still brings it back.
  While it stands under its local id, a colleague's live change to the
  row never puts a second one beside it (`yieldObjectsToRemote`); the piece
  takes the row's id at once only when no save of the person's is out and none
  that may have landed removed the row, and otherwise keeps its identity, to be
  stored again if the row is gone and to be the row if a copy holds it; a
  change the person makes to it meanwhile is theirs, over the colleague's. A
  row the copy holds exactly as an unanswered save sent it is the person's own
  state, so a move put back stays.
- A copy is always read before anything is sent on its revision, so no piece
  goes by its row's id and by its identity both, and a colleague's change to a
  piece the person has not touched since it was sent stays.
- A save refused because an identity is another layout's row
  (`PIECE_IDENTITY_TAKEN`: a piece put back by Undo or "Keep mine" whose id
  has been taken since) stored nothing. Those pieces take new identities and
  the save goes again at once, and nobody is told. Each new identity is made
  from the refused one and the layout (`lib/unheard-save.ts`
  `replacementIdentity`, a name-based UUID, the same in every release), so
  two people who bring one removed piece back store it once, unless both its
  replacements are taken as well (someone who can read the layout, a guest
  plan's link included, can store them in a layout of their own: the pages
  then take random identities and the piece is stored twice); a copy holding a
  piece's replacement and not its identity holds that piece, and an Undo
  that brings the piece back while its replacement stands moves that row. A
  replacement refused in turn has its own, twice at most in one save; then
  the pieces take random identities, and one more refusal fails the save.

The rules and what cannot be told apart are in `lib/unheard-save.ts`; the
cases in `lib/layout-live/__tests__/piece-identity.test.ts` and
`piece-identity-sessions.test.ts`, and on PostgreSQL in
`packages/api/src/__tests__/placed-object-batch-postgres.test.ts`.
