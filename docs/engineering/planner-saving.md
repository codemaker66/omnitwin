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
  current work (not over 1,000 pieces, storage allowed, not mid-gesture). A copy
  is forgotten 30 days after it was last written (`keptAtMs`), and each opening
  of its layout writes it again. When the person changed the work is its own
  time (`updatedAtMs`), which only the receipt says.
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
| Another layout opens in this page | `loadConfiguration` runs `saveBeforeLayoutChange` beside its read: the outgoing work gets up to `LAYOUT_CHANGE_SAVE_MS` (2 s), a save already in flight first. What does not arrive stays on this device and `leftBehind` says so on the next layout. | `editor-store-leaving.test.ts` |
| The slate switches room or layout | The slate awaits the same call before navigating (its line says "Saving · N changes"). Work this device cannot keep holds the switch, with Try again and "Open … without them". What the held notice says is read from the store as it stands and goes once leaving would lose nothing; a Try again that saved asks the same question once more before it goes. Where only a version set aside waits, no save can send it: the notice says the way back to it instead. The room switch names the layout it leaves in the navigation state (`lib/planner-room-switch.ts`) so `EditorPage` closes exactly that one and the bootstrap opens the room. | `slate-leaving.test.tsx`, `EditorPage.room-switch.test.tsx`, e2e |
| The layout opens with a device copy | The copy restores as one undo step ("Restore changes kept on this device") with `restoredFromDevice` for the receipt, unless the server already holds it (`lib/saved-layout-content.ts`: every piece there under its own id or the identity it was sent under, as kept, compared at the database's precision, and nothing else) or it changes nothing; then it is forgotten and the layout opens clean, with no conflict. The load's request for a save waits for the bridge (the page shows its loading screen during the load, so the bridge mounts after it): `requestAutosave` hands a request made with no bridge listening to the next one registered. | `editor-store-leaving.test.ts`, `restored-work-autosave.test.tsx` (without StrictMode: in development its remount flushes the work and hides a missing save) |
| A save meets a newer revision | Before raising the conflict, the save reads the newer copy; when it is nothing but a save of this page's whose answer never came (every piece that save sent there under its id or identity, as sent, and nothing else) it is taken as that save's answer, and nobody is asked (`answerUnheardSave`). | `editor-store-leaving.test.ts`, `piece-identity.test.ts` |
| The room switch closes the layout | `closeLayout` seals the open gesture and sends the action log's unsent tail, as a load does, then resets. Only the slate's own navigation is approved to close at once (`lib/planner-room-switch.ts`); reaching that history entry another way gives the work its chance first, and work that can be neither saved nor kept keeps the layout open. | `EditorPage.room-switch.test.tsx`, `editor-store-leaving.test.ts` |

The receipt and the left-behind note stay until the person's next change to
the open layout (the undo timeline's newest step moves) or another load; the
words are in `lib/editor-save-status.ts` (`restoreReceipt`, `leftBehindWords`,
`heldLayoutChange`). The new chrome shows them under the slate's plane; today's
chrome docks them where its save-error toast docks.

## Event details, when the sign-in ends

What is typed in the Event details sheet is saved by its own Save, not by the
autosave, and never goes into the device copy: an allergy note may be in it.
Closing the sheet or leaving the planner asks first (T-881, T-886). A sign-in
that ends asks nobody: it ends by itself, or in another tab, and the planner's
boundary (`router.tsx`) or the access card then puts the page up afresh, or the
sheet reads its layout again.

- **Kept** (`lib/event-details-kept.ts`): the sheet as it stands, under its
  person and its layout, on the shelf of the house's unsent words
  (`lib/unsent-words.ts`) and by its rules. It is in this page's memory only, is
  given to that person only, and is named at Sign Out on the staff pages and the
  client's. It goes once it is saved, discarded or put back as it was.
- **With nobody signed in** the sheet says that something typed is not saved (or
  may not be, where a save had no answer), and how to have it back; never what
  it is, nor whose. The browser asks before a reload or a close for as long as
  the words wait, with the sheet closed too (`signedOutToo` in
  `lib/unsent-words.ts`; the other kinds of unsent words ask nobody then).
- **Signed in again**, the person finds the sheet open with their words and the
  line that they are not saved. It goes on from the copy the words were typed
  over, so a colleague's save made meanwhile is kept, or asked about (T-935).
  Anybody else finds the layout as it is saved.
- **Signing in again is done in another tab** (`lib/sign-in-elsewhere.ts`). The
  sign-in service loads the page whole once somebody has signed in on it, and
  the page's memory goes. It tells other tabs of a sign-out and never of a
  sign-in, so the page asks it: each time it is come back to, and once as the
  waiting begins, for a tab that slept or was out of sight while the person
  signed in again. It takes up only the sign-in the words were typed under, and
  asks nothing where this browser holds no sign-in.
- **While it looks** the sheet says so. Until the first look has its answer it
  does not say that they are signed out, for they may not be. A look that takes
  long, or that the service did not answer, is said to, with Try again. With no
  connection the service's script gives up without an error, so the look asks the
  browser too, and is made again once there is a connection.
- **A save that was answered after all**, once the sign-in had ended and more
  had been typed, is no longer said to have had no answer: what was typed since
  stands on it, as on the open sheet (`settleKeptDetails`).
- **The sheet has a component of its own** (`EventDetailsSheet.tsx`), so that the
  first letter typed and each save draw the sheet again and not the planner.

A page that is closed or reloaded, or that a phone drops while it is out of
sight, loses them. The tests: `EventDetailsPanel.sign-in-ends.test.tsx` (the
sheet), `EditorPage.event-details-kept.test.tsx` (the page put up afresh, and
what is drawn again), `SignInElsewhere.test.tsx` (the other tab) and
`unsent-words.test.ts` (what the browser asks about).

## The choice between two versions

A save that meets a newer revision which is not this page's own raises
`saveConflict`. Nothing more is saved until the person chooses, and no press
of a save control lets go of anything: each asks for the choice
(`lib/save-clash.ts` `goToSaveClash`). Today's chrome asks in
`components/editor/SaveClashNotice.tsx`, the heads-up chromes on their slate,
both in the words of `conflictNotice` (`lib/editor-save-status.ts`). The
phone's bar says its heading in a line that is always on the page, because a
notice that arrives with its words is not reliably announced.
`reloadAfterConflict`, which drops the unsaved work, is called by no screen.

- **Keep mine** (`keepMine`) saves the open document over exactly the revision
  the person was asked about. If the server has moved on since, they are asked
  again about that version, and nothing is saved. Work that never read a guest
  plan's notes takes that revision's as held (`asThisDocumentReads`), so its
  save never names one as taken off.
- **Show the newer version** (`showTheirVersion`) reads the server's copy, for
  at most `SERVER_COPY_READ_MS` (10 s); the copy the choice was put from serves
  when no newer one comes. The person's own version is then set aside whole
  (`SetAsideVersion`): its document, its undo timeline, and all the page keeps
  about it (`DocumentBooks`). None of that holds of the newer version, which
  starts with empty books: left standing, it would write older values over a
  colleague's next change, or take their rows off the plan.
- **Undo** at the foot of the newer version's timeline brings the person's
  version back as they left it (`bringBackOwnVersion`), and the choice with it,
  now against whatever the newer version has become. It saves nothing and tells
  the live room nothing: only Keep mine replaces a colleague's version. While a
  save is on its way, or a change stands that no step takes back any more, it
  waits and says so.
- **The device copy** stays the person's own version for as long as the newer
  one is only looked at, so a page closed meanwhile opens with their work and
  the choice. Once they change the newer version, that work is what the device
  keeps, and their earlier version lasts until they leave the layout: the notice
  says so before the press.
- **Which version waits** (`ownVersionWaiting`) is the one the person last
  changed, beneath any number of newer ones they opened and left as they were:
  saving such a one unchanged, or keeping it over a newer one still, is no
  change to it. The mark is made where a change is recorded, or a step taken
  back or forward (`noteWorkedOn`), not wherever the document is unsaved, and
  goes again when that work comes to nothing (`standsAsOpened`): every step on
  the newer version is undone, or it is what was opened again. A table lifted
  and returned as a second finger lands does that, so a mark once made cannot
  be left to stand. The version beneath is then written to the device again. A
  version that had nothing unsaved in it counts as no unsaved work once a newer
  one is opened.
- **What was opened moves on** (`SetAsideVersion.opened`, `withTheirSave`): each
  save of a colleague's taken into the open document is taken into it too, or
  the person's work could not be told from the colleague's after it. What the
  colleague changed is not simply what differs between the confirmed document
  and the copy: a removal of the person's given up for it (`takeOwnPieces`) is
  the colleague's doing though the confirmed document holds the row again, and
  a row that an unheard save of the person's own took away is not
  (`adoptServerConfiguration`).
- **Two versions with unsaved work**: a change on the newer version that a save
  has taken and Undo has taken back is work, though that version stands as it
  was opened. The device has room for one copy and keeps the person's own, so
  `keptOnDevice` is false (`inOneCopy`) and the page says so and asks before it
  closes. Before another layout opens the newer version's work is saved first.
  A copy that stands is not written again for a change (`waitingCopyStands`). As
  the page goes it is, for its thirty days (`keptAtMs`) count from when the
  layout was last open here; with no room for that it stands as it was. Where one is written and
  finds none, an earlier copy of the same version stays
  (`plannerDraftKeptFrom`), and one of the newer version goes. Any copy says
  when its pieces came to stand as they do (`openKept`, `editedAtMs`), not when
  it was written again. Left with only the newer version's work not kept, the
  slate's held switch and the next layout's note say which version is safe
  (`ownVersionKept`, `noteOwnVersionStays`), also where the last save landed
  while the next layout was being read; while a choice between versions
  stands, that notice says to choose first (`switchWaits`). Another tab's copy
  in its place is told to every reader of the store, though `keptOnDevice` was
  false already. Where all that is unsaved lies beneath the open version, the
  notice brings it back in one press (`bringOwnVersionBack`): each Undo on the
  way is a change that would save by itself. More than one can lie there
  (`newerOnesWaiting`): the one changed last comes back first, for it stands
  over the others, and the notice names them all and says so. Where nothing can
  be saved, it says why (`CannotSave`) and offers neither.
- **A Keep mine that did not go through** has chosen nothing. The page has put
  the work over the newer version by then, but while the choice stands the
  device copy names the version the choice is asked from
  (`keepWorkOnDevice`), so the next opening asks again and saves nothing first.
  It cannot say again what the newer version changed: the copy's base is that
  version already, so the notice leaves that line out, or names only what
  somebody has changed since. A save that landed
  unheard is recognised on opening (`serverHoldsKept`), and nothing is asked.
- **Not now** puts the notice away (`putAwayConflict`). A newer version still,
  a save control, or a send the clash stops brings it back.

The cases: `editor-store-conflict-choice.test.ts`,
`editor-store-look-at-theirs.test.ts` (what is put by, one by one),
`save-clash-presses.test.tsx` (each control that used to let go of the work),
`save-clash-walk.test.ts` (made-up sessions against a judge that keeps its own
record of what the person did), `save-clash-live-walk.test.ts` (the same in the
live room, where the colleague goes on saving, the connection goes, and another
room is opened; once more with answers lost after the save was stored), and e2e `planner-work-survives.spec.ts`.

A save the review lock refuses (409 `CONFIG_LOCKED`) is not a clash: the
planner says that the layout has gone to the venue and is locked, and where the
changes are (`lockedLayoutLine`), and offers no Retry, which would be refused
again. When the page learns that the layout has come back to its planner
(withdrawn, or sent back for changes), those words go (`lockLifted`) and the work
held back is saved, unless a choice between two versions still stands.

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
- An identity speaks for the person only while its piece is in their document,
  or the page made it, or an unanswered save sent it. A row brought back and
  taken away again before any save keeps its identity, but a copy holding that
  row holds a colleague's (they kept their version with it): it arrives as
  theirs, and no save of the person's takes it away. A later step back that
  returns the piece lands on that row: never a second one beside it, nor the
  person's older place and note over it. The row stays as it stands, marked as
  put back by them too (below), and every step forgets its part in the piece.
  So does any step back or forward that returns a piece where one already
  stands on the screen: under the row it was healed from, where a copy has put
  that row there since, under its identity, or under its own id, as the row
  itself beside one a copy has put there since. No id stands twice on the
  screen, and no save names a row twice. A step takes pieces off by the ids
  its record names before it heals any: a step that names one row on both
  sides (work kept on this device, restored as one step and stored by "Keep
  mine") takes the row off and brings its copy back, with the work, as new
  under the row's id.
- A removal whose save's answer was lost goes again, however many saves came
  since, where a copy still holds the table under the mark the page knew, or
  with none as before: whoever puts a table back stores it under a new mark
  (below), so nobody has, and that save never landed. Under a mark the page
  does not know, somebody put the table back after the removal landed: it
  stays, and the person gives the removal up. So it does, mark or none, where
  the copy is two or more revisions on from every save that carried the
  removal and holds the table otherwise than the page last confirmed or sent
  it: somebody has changed it since. Someone who is being asked which version
  to keep gives nothing up until they choose.
- A table put back keeps its id, so each put-back is marked: the save that
  stores it writes a short random `putBackAs` in the piece's details, new each
  time, wherever a planner that gives returned pieces new ids would have given
  one (Undo and Redo, where the row may be gone; "Keep mine", for a piece
  their version lacks or holds only because somebody put it back; a new piece
  sent again after an unanswered save, once a copy two or more revisions on
  lacks it). A piece put back goes under a new mark too where an unanswered
  save, one from before a reload among them, may have stored the old one and
  somebody who read it taken the piece away. It is made at the press, waits with the piece until a save that
  carries it is accepted (through a refusal, a newer copy, a live change and a
  reload: the device copy keeps it), and is unsaved work until then. Taken
  away again, the piece takes it along, but not onto a row a copy says it
  stands for while it is off the screen: that row stands by someone else's
  doing, and a mark the person no longer stands by would make a removal of
  it give way. Unless the row holds that very mark: it is the person's own,
  stored by a save whose answer was lost, so it stays known until a copy is
  taken in, and a removal of theirs made since is not taken for one made
  without knowing it. Every other save hands back the mark its confirmed copy has,
  so every page knows which put-back a table stands by.
- When a page takes a copy in with nobody asked, a removal still waiting there
  of a table the copy holds under a mark the page neither confirmed nor made
  is given up: the table stands as the copy has it, as it would have stood
  under a new id, and the steps that took it away are forgotten. With the mark
  it knows, or none, the removal goes as any does. Someone who is asked and
  keeps their version without the table takes it away: that is their choice.
- A removal given up is never undone in silence. As the table stands again the
  person is told, once, on the placement channel (`postPlacementNotice`, the
  line every chrome shows as a status that a screen reader announces:
  `PlacementNotice`, the new chrome's receipt and the HUD's notices), by the
  name the table has on their screen as the planner names a piece anywhere
  (`describePieces`): "Table 2 was not removed: a colleague changed it
  meanwhile, so it stands again." Several at once: "Tables 3 and 5 were not
  removed: a colleague changed them meanwhile, so they stand again." A table
  with no name of its own is "A table". The line (`removalGaveWayLine`) is
  raised where a copy is taken in with nobody asked (`takeOwnPieces`, from
  `adoptServerConfiguration`), in the live room and out of it, where a save of
  theirs is refused and the page reads what a colleague changed. It is not
  raised for a removal that stands, nor for a table the person has put back
  themselves: nothing was given up there.
- Two people who each put one table back: whoever did nothing else to it
  leaves it as the other has it, and the table is then marked as theirs too. So
  it is where the other only changed the table and never knew it was gone. If
  both changed it, the later save has it, as for any piece. The mark is never a
  change in itself (`sameObjectState`): reading one saves nothing, sends no
  live message and forgets no step.
- "Nothing else" counts what they did before they took it away. A table can come
  back with a note or a move on it that no save had stored, and the step that
  held it is forgotten once a copy is taken in, so giving way would lose it
  unsaid. The mark therefore keeps what the table came back with otherwise than
  this page last knew it stored (`PutBack.unsaved`: against its row in the
  confirmed copy, or, once the removal is stored, the row as it last stood
  there), and the table then stands as the person has it, as any table with
  their unsaved work does. It gives way all the same where nothing would be
  lost: the copy's table has that work too, or a save of theirs is known to have
  stored it (the row stands under a mark, and every save sent under it had the
  work; or the copy proves that one of their unanswered saves landed and each
  that can have carried it).
  The device copy says only whether a put-back still gives way.
- A removal by someone who saw a colleague's put-back, but not this person's
  of the same table, can be stored while this one's mark still waits. If the
  person has worked on the table since it came back, it is sent again as new
  under its mark, with the work and its undo steps
  (`workedOnPutBacksGoAgain`). It stays on their screen meanwhile: a live
  removal of it is not drawn and nobody is told of it (`putBackStandsFor`). If
  they have done nothing else to it, it goes, as any table does that a
  colleague removes.
- Any program that writes a layout whole must hand the marks back
  (`PlacedObjectMetadataSchema` in `packages/types`). One that drops them, a
  planner tab opened before they existed among them, leaves a table put back
  with no mark: a removal whose answer was lost still gives way to it two or
  more revisions on if anybody changed it since, but one put back with nothing
  changed goes with that removal. The API keeping the mark, whatever a save
  sends, closes that, as a change of its own.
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
  that brings the piece back while its replacement stands leaves that row. A
  replacement refused in turn has its own, twice at most in one save; then
  the pieces take random identities, and one more refusal fails the save.

Two orders still end with the colleague's table, not the person's, where both
had put one table back and the person had worked on it.

A mark does not tell whether a save that put a table back was stored, once the
table stands under somebody else's, two or more revisions on. A person puts a table back and works on it, and that save
never arrives; a colleague keeps their own version of the table, and something
else is saved besides. The person's page cannot tell that its save never
landed, so it reads the table as the colleague's later change to it. The
colleague's stands, no table goes, and the person is not told. One revision on
it can be told, and the person's change stands as the later save.

And a colleague's live move of the table is the later change to it, as for any
table. The person's work, not saved yet, gives way to it on their screen, and
the room tells them who moved the table. If the colleague then takes it away
before that is saved, nothing of the person's is left on it, and it goes. The
room says that too while the person has the table selected, as it is from the
step that put it back until they select something else; after that they see it
go and are not told.

The rules and what cannot be told apart are in `lib/unheard-save.ts`; the
cases in `lib/layout-live/__tests__/piece-identity.test.ts`,
`put-back-with-own-work.test.ts` and `piece-identity-sessions.test.ts`, and on PostgreSQL in
`packages/api/src/__tests__/placed-object-batch-postgres.test.ts`.
