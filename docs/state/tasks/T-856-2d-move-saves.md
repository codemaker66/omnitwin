# T-856: a table moved in the 2D plan saves without waiting for another change

- Status: in-progress. In review as [#572](https://github.com/codemaker66/omnitwin/pull/572).
- Impact: 2. Effort: 0.5 days. Dependencies: T-817.
- Source: found by reading in the T-817 pass, 8 December 2026. The planner's bridge copies a store change to the 3D scene with its sync guard set, and that guard also keeps the save from being scheduled.

## What changes

A table dragged in the flat 2D plan was not saved. The page read "Unsaved changes" and stayed that way, in that tab and on that device only, until something else triggered a save: a gesture in the 3D room, a save button, or the page being hidden or left. Meanwhile colleagues, the live room and the hallkeeper saw the old layout.

The automatic save is scheduled by the bridge that carries a change from the 3D room into the editor store. The 2D plan changes the store directly, with the store's own move actions. The bridge copies such a change back to the 3D scene with its sync guard set, and that guard also stops the save from being scheduled.

The two store actions the 2D plan moves with (one piece; a table with its chairs) now ask for the debounced save themselves, as the notes and dressing actions already do. A move made inside a pointer gesture is still asked for once, when the gesture ends. One file of the app changes, `stores/editor-store.ts`, by eight lines.

## Checked

- Five cases in `editor-bridge.test.ts`, four of them through the real bridge and the real store with only the network replaced. On the old store the two "saves" cases fail, each with the save never sent.
- Every test file that uses the store was run at the fix's commit: 118 files, 2,072 cases, none failing. That run caught the first form of the change, which asked for the save on every call: an existing case expects one request for a whole drag, and counted three.
- Four copies of the store, each with one decision of the change removed or inverted, were run against the two test files that pin it, after a control run with no breakage. All four were caught. One survived at first, because the existing case covered a single piece only; the fifth case was added for it.
- In a real browser on the production build, at 1366 by 641 with a mouse, against a stand-in API. A table is set down in the 3D room and that save is waited for; the planner is switched to 2D; the table is dragged; nothing else is touched for ten seconds.
  - Before: ten seconds on, the page still read "Unsaved changes", no save had been sent, and the stand-in still held the old position.
  - After: one save went 3.0 seconds after the release, the page read "Saved just now", and the stand-in held the new position.
- Lint and typecheck.

## Open

- A 2D move by someone signed in does not schedule the gangway review record, which only the 3D path schedules. Sending the plan for review records it again, so nothing is lost. It is left for its own change.
- Not yet live. Its check on the live site follows the deploy.
