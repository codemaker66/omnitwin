# T-856: a table moved in the 2D plan saves without waiting for another change

- Status: in-progress. In review as [#572](https://github.com/codemaker66/omnitwin/pull/572).
- Impact: 2. Effort: 1 day. Dependencies: T-817.
- Source: found by reading in the T-817 pass, 8 December 2026. The planner's bridge copies a store change to the 3D scene with its sync guard set, and that guard also keeps the save from being scheduled.

## What changes

A table dragged in the flat 2D plan was not saved. The page read "Unsaved changes" and stayed that way, in that tab and on that device only, until something else triggered a save: a gesture in the 3D room, a save button, or the page being hidden or left. Meanwhile anyone who opened the plan, and the hallkeeper's sheet, saw the old layout. People in the layout at that moment did see the move, because live changes are sent unsaved.

The automatic save is scheduled by the bridge that carries a change from the 3D room into the editor store. The 2D plan changes the store directly, with the store's own move actions. The bridge copies such a change back to the 3D scene with its sync guard set, and that guard also stops the save from being scheduled.

Three things change, in two files of the app (`stores/editor-store.ts` and `components/editor/EditorBridge.tsx`):

- The two store actions the 2D plan moves with (one piece; a table with its chairs) ask for the debounced save themselves, as the notes and dressing actions already do. A move made inside a pointer gesture is still asked for once, when the gesture ends.
- A save that seals the open undo step into the action log now closes that step in the undo timeline too, as the save starts. The 2D plan drags without a pointer gesture, so with the first change a drag held still long enough is saved part-way (0.4 seconds is enough when someone else is in the layout). Frames that then joined the sealed step would never have been logged. The rest of the drag is now a step of its own, and the log records it.
- A save the store asks for brings the signed-in layout's gangway review with it, once that save has landed, as a move in the 3D room does. Otherwise a 2D move saved the pieces and left the stored review, which the hallkeeper's sheet shows beside the plan, behind them. Undo and redo gain the same.

## Checked

- The cases that pin the change are in `editor-bridge.test.ts` (six, five of them through the real bridge and the real store with only the network replaced) and `editor-store-history.test.ts` (two).
  - Seen failing first: the two "saves" cases on the old store, each with the save never sent; the undo-step case, with one step where two are expected; the gangway case, with the stored review never read.
  - Two stricter cases came after the fix (a frame made while the save is still out; the review waiting for a save that is held open). Each is shown to bite by its own planted breakage, below.
- At `47b71ad68`, which is master `6a6eab0d5` with this change: those two files, 67 cases, none failing. Every test file that mentions the store, the bridge or the gangway record: 132 files, 2,425 cases, none failing. Lint on the four changed files, the web typecheck, and the listening page's typecheck and lint: all clean.
- Master then moved to `27c17a0b2` (three merges: #604, #619, #581), changing none of this branch's files. With it merged in, at `c35e6c4cd`: the same two test files, 67 cases, none failing; the same lint and typechecks, all clean.
- Nine copies of the changed code, each with one decision of the change removed or inverted, were run against the two test files at `47b71ad68`, after a control run with no breakage (67 cases, all passing). All nine were caught.
  - An earlier run of the first four had one survivor, a group moved inside a pointer gesture, because the existing case covered a single piece only. A case was added for it.
  - An earlier wide run caught the first form of the change, which asked for the save in the middle of a pointer gesture: an existing case expects one request for a whole drag, and counted three.
- In a real browser on the production build, at 1366 by 641 with a mouse, against a stand-in API. A table is set down in the 3D room and that save is waited for; the planner is switched to 2D; the table is dragged; nothing else is touched for ten seconds. Before is master `6a6eab0d5`; after is `47b71ad68`.
  - A lone table. Before: ten seconds on, the page read "Unsaved changes", no save had been sent, and the stand-in still held the old position. After: one save went 3.0 seconds after the release, and the page read "Saved just now". The stand-in then held the new position.
  - A table with its chairs. Before: ten seconds on, the page read "Unsaved changes", no save had been sent, and the stand-in still held the old positions. After: one save went 3.0 seconds after the release, and the page read "Saved just now". The stand-in then held all 11 pieces, the table and its chairs, at their new positions.

## Open

- In a layout someone else is also in, a drag in the 2D plan that pauses for 0.4 to 0.8 seconds is saved at the pause and goes on as a second undo step, so undoing the whole drag takes two presses. A note typed there in short bursts can split the same way. Alone, the automatic save never lands inside either: it waits 3 seconds, longer than the 0.8 seconds within which a drag's frames join one step. A save the person or the page starts (sending the plan, or the page being hidden or left) can land inside one, and splits it the same way. The 3D room drags inside a gesture and saves once, at the release. Making the 2D drag a gesture is left for its own change.
- Two older places in live co-editing seal the open undo step into the action log without closing it: when a co-editor's saved layout is taken in, and when a piece is given up to a co-editor's change (`adoptServerConfiguration` and `yieldObjectsToRemote` in the store). An edit that goes on within 0.8 seconds of either can still miss the log. Neither is new, and inside a pointer gesture a step cannot be closed the way this change closes one, so they are left for the action log's own work.
- A save sent when the connection comes back does not bring the gangway review with it, in the 2D plan as in the 3D room. The next change does.
- The review's own save has no offline check, in the 2D plan now as in the 3D room: on a signed-in layout it can try one save while the device is offline. The store counts that as offline, not as a failed save, and shows nothing.
- A layout locked for review still accepts moves and has each save refused, in the 2D plan now as in the 3D room. That is older behaviour.
- `updateObject` marks the layout unsaved even when the values it is given change nothing, as before; the save it now asks for sends the same pieces.
- Not yet live. Its check on the live site follows the deploy.
