# T-1029: Event details is easy to fill in, and a slip can be undone

- Status: in progress.
- Impact: 4. Effort: a day. Dependencies: T-935, T-881 and T-1016, whose promises about saving and closing all stand.
- Source: the planner's quality-of-life review (T-817), the sheet's own part. Web only, no migration.

## What a person met

1. **One press, and it was gone.** A contact, a deadline, a door with all its times, or a whole section went from the sheet
   in one press. The only way back was to close the sheet without saving, and lose everything else typed on it.
2. **Fields without a name.** A screen reader heard "edit" for a deadline's date, a door's times and the two large notes, and
   "Remove event" for every time of every door.
3. **The keyboard was thrown out.** Changing a deadline's phase rebuilt its row, and the keyboard fell to the page.
4. **A save nobody heard.** That a save had landed was on the page and never said.
5. **A phone.** Rows ran in four columns past the sheet's edge, a field's words were 13 px, below which an iPhone zooms the
   page at every tap, and the cross that took a door away was 28 px across.
6. **Labels at 2.5 to 1.** The names of the fields were a grey too faint to read; 4.5 to 1 is the least.
7. **Dietary counts beside nothing.** A count typed with a nought too many went to the kitchen as it was.

## What has changed

- **Undo, where the thing stood.** What was taken off is said there ("Door removed: Side door.") with one button that puts
  it back as it was, in its place, whatever has been typed since; only a time half typed in it comes back empty, with its
  note. The keyboard goes to that button, back to the row once it stands again, and to the section's heading when a save
  takes the button away. It is offered until a save lands, the sheet is closed, or "Use what is saved" brings in a
  colleague's list. A save that failed carries nothing off, and neither does a save already on its way when the thing went.
  An undo never writes over something new begun in the same place.
- **Pressed twice.** The second press of a double press falls on what the first one brought there. For half a second it does
  not take back what the first one did: not on the Undo that has just come, and not on what an Undo has just brought back,
  a box to tick among it. A press on anything else counts, however soon. An "Add" button counts too: on a phone a double
  tap on "Remove Martyn's Law block" opens that section again, empty, with the Undo still above it.
- **Names.** Every field and button says what it belongs to: "Door 2, Side door, time 1, note". Sections are regions with
  their own headings.
- **Rows keep their own place on the page** (`packages/web/src/lib/row-keys.ts`), so the keyboard and a date half typed stay
  with their row while others come and go.
- **A landed save is announced once.** With something typed while it was on its way it says so: "Saved. What you have typed
  since is not saved yet."
- **By touch, or on a narrow window** (`EventDetailsPanel.css`): 16 px in every field, 44 px for everything pressed, rows in
  two lines, or three on a narrow phone. With a mouse it is the dense sheet it was, with room for AM or PM after a time.
- **The sheet stays where it is.** Its two scrolling parts hold what is hidden for the eye alone, which is placed
  absolutely: left loose, it stretched the layer behind, and the whole sheet, its heading too, could scroll away.
- **Contrast.** Labels, hints and examples are at least 4.5 to 1, a field's edge 3 to 1.
- **The dietary counts add up on the sheet**, beside the guests expected: the planner's own count first, then the event's.
  Where the event was read and nobody has recorded how many, it says that; where this page has no event it may read (a
  client's, or a layout opened from a list), it gives the sum alone. A single count above the guests is pointed out; nothing is refused,
  since one guest may need more than one of these.

## Proof

PROOF

## Open

- The note on a single table, outside this sheet, still has no undo of its own.
- Two deadlines can still be given the same phase, as before.
