# T-1029: Event details is easy to fill in, and a slip can be undone

- Status: in review.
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

Hosted run 51342556871 of 23 December 2026, on 984353809, joined with master 6038c470d. After it only this record, the list
of browser cases and one wait in a test were written. The case with the two guest counts changed the planner's count in the
moment between the sheet being drawn and the page listening for that count, and failed once, in the pull request's own run.
With the change forced into that moment the page shows the old count and puts itself right at once; the case waits for that.

- The 7 test files with new or changed cases, 85 cases: all pass, and eight runs of them beside three busy processes had no
  failure. The 63 web test files that reach a changed module, 1,198 cases: all pass. Lint and both web typechecks pass.
- 24 planted faults, one changed decision each: every one is caught by a case.
- The new browser case, `event-details-by-touch.spec.ts`, in Chromium at 390 by 844 with touch: it passes five times in five,
  in 20.6 to 22.1 seconds. It measures every field and button of the sheet, brings a field to the top and looks for the
  heading, takes a door off by a double press and puts it back, puts the accessibility section back by a double press and
  looks at its box, and saves without the contact. It fails on the code before this change, and on this change without any
  one of three of its rules: the sheet's place, the second press on an Undo that has just come, and the second press on what
  an Undo has just brought back.
- A second reader tried that last one apart from us: 126 double taps on a phone's screen in a browser, none of which
  changed what had come back.
- Pictures, each looked at, at 1366 by 641, 390 by 844, 320 by 568 and 844 by 390: the sheet open, the dietary counts, a
  door taken off, the contact taken off, put back, and the whole sheet.

Not checked: a real iPhone, whose zoom depends on the size that is measured here, and a real screen reader. The answers came
from a stand-in for the API; what is sent to it has not changed.

## Open

- The note on a single table, outside this sheet, still has no undo of its own.
- Two deadlines can still be given the same phase, as before.
