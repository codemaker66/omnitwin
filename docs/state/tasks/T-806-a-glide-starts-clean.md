# T-806 · A glide starts clean, and a failed capture leaves a camera someone has taken

- [T-806](../tasks.md) is in progress, in
  [#552](https://github.com/codemaker66/omnitwin/pull/552).
- How the camera rig behaves is written in
  [planner-camera.md](../../engineering/planner-camera.md).

## 22 December 2026

The last review round is built, and the newest default branch is merged in.

- A glide to a saved view, or from a view button, no longer drifts when it starts
  while a drag or the wheel is still coasting.
- When a room's capture cannot be shown, the planner places the overview of the
  whole room only if nobody has moved the camera or has a hand on it.
- The two faults found after the review of 9 December are repaired. Leaving Walk
  no longer counts as a person's move, and an arrow key let go inside a list or
  a date picker no longer counts as held.
- Eleven browser cases in the real planner pass on the round's last commit. The
  case for leaving Walk fails on the code before it.

## Follow-ups

- T-828: a "Show the whole room" action beside the line that says the capture
  failed. It waits for a design decision.
- T-829: the hall's stage in the HUD still moves a camera someone has taken. Its
  pull request, #555, is parked.
- T-830: glides and the person's-eye view stop at the orbit's lowest angle.
- T-831: three other camera moves (Flow's planning view, the minimap's focus and
  the Grand Assembly's show) do not yet stop a coast first.
- T-832: panning with a held arrow slows once the camera's reach widens.
- T-833: wheel ticks gather while a piece is selected, then the zoom lurches.
- T-834: a touch whose release never arrives keeps the hand on the view.
- T-835: the camera may show its opening aim for one frame when a failure clears.
- T-836: the Robert Adam Room opens framed about its origin, not its outline.
- T-839: held keys under Command on a Mac.
- T-848: the eleven browser cases as part of the browser gate, with one for the
  Grand Hall.
