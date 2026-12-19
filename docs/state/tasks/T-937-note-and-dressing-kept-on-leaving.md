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
- As the page goes, words written then are sent in the save that goes with it, a request that outlives the page; the
  panel's listeners run before the planner's own page-leave save, so one request carries them with the rest of the
  unsaved work, and the panel asks for that save itself too, so they go whichever listener runs first. Offline no
  request is sent; the words stay in the layout's unsaved work on the device.
- Nothing new is shown on screen, and the API is unchanged.

## Decisions

- The store and the planner's save code are unchanged: the panel writes through `setObjectNotes` and
  `setObjectDressing`, which ask for the autosave as they always have, and uses the existing `flushAutoSave`.
- The panel asks for a save only when it has just written the person's own words on the way out, never on a change of
  the layout's pieces, so no save can feed itself.
- The dressing fields follow the same draft law as before: words the person has not changed follow the saved words,
  so a colleague's newer chair style or centrepiece is never written back over on the way out.

## Open

- While a phase preview is open the store refuses every write, so a note typed before the preview and still in its
  pause is written when the preview ends; if the tab closes during the preview it is not kept.
