# T-937: a table note or dressing entry is kept when the person leaves

- Status: done. [#680](https://github.com/codemaker66/omnitwin/pull/680) merged on 19 December 2026 (master d663dd09a) and is
  live on production (below).
- Impact: 3. Effort: 1 day. Dependencies: none.
- Source: a finding of the December 2026 review of the planner, taken by goal 22. Two findings, one fix: leaving a
  saved plan could discard the last note for the hallkeeper or the table's dressing, and leaving the page could lose
  a table note or dressing entry before it reached the layout.

## What has changed

- The note for the hallkeeper waited 400 ms after the last key before it went into the layout, and the chair style
  and centrepiece waited for the field to lose focus. Closing or reloading the tab, a phone switching apps, or the
  browser stepping back could drop those words, and the chair style and centrepiece were also dropped when another
  piece was chosen, the panel closed, another lens took the inspector or the planner was left without the field
  losing focus first. The hallkeeper then set the room without them.
- The words in all three fields now go into the layout, through the editor store's own note and dressing actions,
  on every way out: another piece chosen, the panel closing or unmounting, the planner left inside the app, the
  browser stepping back or forward, and the tab hidden or closed (`visibilitychange` and `pagehide`). No pause has
  to run out first.
- A phase preview takes the fields off the screen and the layout takes no words while it is open. Words typed just
  before it are held in the panel, the chair style and centrepiece now as the note already was, and go into the layout
  when it ends. A preview can open over a field being typed in: the next day's timeline is asked for, and opens as a
  preview when it arrives.
- As the page goes, words written then are sent in the save that goes with it, the planner's keepalive request,
  which outlives the page when the layout's save is small enough. The panel's listeners capture, so they run before
  the planner's own page-leave save (for `pagehide`, in engines that run capturing listeners first at the window, as
  the DOM standard asks) and its one request carries them with the rest of the unsaved work. The panel also asks for
  that save itself after writing, which sends the words when the planner's save has nothing of its own to send.
  When a save is already on its way as the page goes, the words are not in it: they wait for it to settle and go in
  the next. Offline no request is sent; the words stay in the layout's unsaved work on the device.
- Nothing new is shown on screen, and the API is unchanged.

## Decisions

- The store and the planner's save code are unchanged: the panel writes through `setObjectNotes` and
  `setObjectDressing`, which ask for the autosave as they always have, and uses the existing `flushAutoSave`.
- The panel asks for a save only when it has just written the person's own words on the way out, never on a change of
  the layout's pieces, so no save can feed itself.
- A chair style or centrepiece is written on a way out only when the person changed it since the field showed the
  saved words, and only where the piece does not already hold it. The saved words can change in the same step that
  takes the panel off the table (an undo, a redo, work restored on this device being undone, or a colleague's save
  that moves the note to another table of the same group), and the field then still shows the older words: they are
  not written back. Words the person typed are written, as on blur.
- A chair style or centrepiece follows its table when a save gives the table a new id, as the note does: a table placed
  in this session can be given its id by the save while the words are held, or as the panel closes. Words being typed
  at that moment are written then and stay in the field, so they can take two undo steps.

## Checked

- Live: the production deployment of d663dd09a succeeded on 19 December at 23:48 UTC. The planner script the site served
  before the merge listened for `pagehide` in one place and for `popstate` in none; after it, in two and in one. Nothing
  was signed in to or written on production.
- As drawn: a production build opened as venue staff against a stand-in API, before and after. On a phone's 390 by 844,
  tapping another table straight from the chair style field threw the typed words away before the change; after it they
  are there when the table is chosen again, and the stand-in had received them. At 1366 by 641 choosing another table in
  the list kept them on both. The panel itself looks the same.

## Open

- While a chair style or centrepiece is still being typed, the line under the note and the planner's header say the
  layout is saved. They speak for what has reached the layout. Nothing is lost by it now; it is kept for the note screen
  of the planner that replaces this one.

- While a phase preview is open the store refuses every write. Words typed before it and not yet in the layout (a note
  still in its pause, a chair style or centrepiece still in its field) wait in the panel for the preview to end: if the
  tab closes, or another layout is opened, during the preview, they are not kept.
- A save already on its way as the page closes holds back the words typed just before closing: a page that is gone
  before that save settles never sends them, and they are in this device's copy only, where the device keeps one.
- A save as the page closes is kept alive past the page only up to the browser's keepalive size
  (`KEEPALIVE_BODY_LIMIT_BYTES`; measured at about 140 pieces in a layout of round tables of ten). A larger layout's
  save goes while the page stays and not after: words typed just before closing are then in this device's copy, where
  the device keeps one, and reach the server when the layout is opened again on that device. This is the planner's
  page-leave limit for all unsaved work, not only these fields.
- A dressing step written as the panel leaves a table is recorded with the selection as it stands after the panel
  left, so Undo or Redo of that step chooses that selection again (often none) rather than the table.
- Esc in a chair style or centrepiece field now keeps the words and closes the panel, as Esc has always kept the
  note's words. The furniture field in the same inspector takes Esc as putting the committed value back.
