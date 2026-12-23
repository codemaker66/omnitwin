# T-901: the planner opens whatever the browser's storage does

- Status: done. [#660](https://github.com/codemaker66/omnitwin/pull/660) merged on 19 December 2026 at 20:30 UTC
  (master ae619ccb8) and is live. Its code was read on the live site; its behaviour was not tried there (below).
- Impact and effort: not set. This record was written after the merge.
- Dependencies: T-798.
- Source: the second reading round of the December audit (T-798), 16 December 2026.

## What changes

Four small faults in the planner:

- **A browser that refuses the site its storage, or whose storage is full.** Refused, every layout opened to the error
  screen, and opening it again repeated it; full, that screen could come on opening a layout or on drawing. Now the
  layout opens, and what is drawn on the floor stays on the page, through the 2D plan and back, until the tab closes.
  A drawing that could not be read is never written over, and each layout keeps its own drawing.
- **The Draw tools say where the drawing is kept:** "Drawings for this layout are kept on this device.", or, where the
  device cannot keep them, "Drawings for this layout are kept in this tab until it closes."
- **Exit POV gives the planner's own view back.** After a saved viewpoint the button left the camera at eye height,
  with orbit and zoom off; only Escape got out.
- **A name typed while a piece's first save lands is kept.** It went to the piece's old id and was gone, though the
  form closed as if saved. If the form cannot find its piece, it now stays open with the name in it and says so.

No migration, and no change to the API.

## Checked

- On GitHub's hosted runners: the new cases fail on the code before and pass on the change, and a planted fault for
  each rule fails the case named for it. The pull request's description holds the figures.
- In a browser, one case in `packages/web/e2e/editor.spec.ts`: with both of the site's storages refused, a layout opens
  with the room drawn, a stroke is still there after the 2D plan and back, and the Draw tools say it is kept in this
  tab.
- That case first failed the pull request's own run (50527353401): it opened the planner twice and ran out of its 30
  seconds on a slower machine. It now opens the planner once, with the same limit and the same assertions, and the run
  on the merged head passed (50533539087).

## 19 December 2026: read live

- Signed out, with nothing written, at 20:39 and 20:52 UTC: the planner code the live site served holds the new
  sentence about the tab. CI on the merge (50536136200) and its Deploy run (50537755630) succeeded.
- Not tried live: a planner opened in a browser that refuses storage (opening the planner writes a draft), Exit POV,
  and a name typed during a first save.

## Open

- A viewpoint saved on a piece before the piece's first save still points at the piece's old id, so its glow and
  nameplate are not tied to the piece.
- A drawing held by the tab is offered to the device only at the next stroke. If the tab closes before that, it is
  lost, though the device could by then have kept it.
- The drawing the tab holds belongs to the layout on that device, as a stored one does, and not to whoever is signed
  in.
