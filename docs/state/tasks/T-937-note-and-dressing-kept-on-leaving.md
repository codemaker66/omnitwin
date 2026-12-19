# T-937: a table note or dressing entry is kept when the person leaves

- Status: in review.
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
- As the page goes, words written then are sent in the save that goes with it, the planner's keepalive request,
  which outlives the page when the layout's save is small enough. The panel's listeners capture, so they run before
  the planner's own page-leave save (for `pagehide`, in engines that run capturing listeners first at the window, as
  the DOM standard asks) and its one request carries them with the rest of the unsaved work. The panel also asks for
  that save itself after writing, which sends the words when the planner's save has nothing of its own to send.
  Offline no request is sent; the words stay in the layout's unsaved work on the device.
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

## Open

- While a phase preview is open the store refuses every write, so a note typed before the preview and still in its
  pause is written when the preview ends; if the tab closes during the preview it is not kept.
- A save as the page closes is kept alive past the page only up to the browser's keepalive size
  (`KEEPALIVE_BODY_LIMIT_BYTES`; measured at about 140 pieces in a layout of round tables of ten). A larger layout's
  save goes while the page stays and not after: words typed just before closing are then in this device's copy, where
  the device keeps one, and reach the server when the layout is opened again on that device. This is the planner's
  page-leave limit for all unsaved work, not only these fields.
- A dressing step written as the panel leaves a table is recorded with the selection as it stands after the panel
  left, so Undo or Redo of that step chooses that selection again (often none) rather than the table.
- Esc in a chair style or centrepiece field now keeps the words and closes the panel, as Esc has always kept the
  note's words. The furniture field in the same inspector takes Esc as putting the committed value back.
