# T-1027: a piece that stands at a slant is drawn and measured as it stands

- Status: the four drawings are on master (#761). In review, in the pull request that adds the section on them: the layout
  check and the Event Architect, together with
  [stored chairs are no seats](T-926-saving-a-plan-document.md#stored-chairs-are-no-seats-a-change-of-its-own-before-saving-opens).
- Impact: 4. Effort: 1 day for the drawings, 2 for the rest. Dependencies: none.
- Source: found by the release lead on 23 December 2026 while reading another change.

The room turns a piece as three.js does: a positive `rotationY` takes the piece's own +X towards -Z. Seen from above with
+Z down the page that is anticlockwise, while an SVG and a canvas turn clockwise. So a drawing has to turn by minus
`rotationY`. Six places turned the other way. At 0, 90, 180 and 270 degrees a rectangle looks the same either way,
which is why nobody saw it; Q and E turn by 15 degrees.

| Where | What a person met | Mended |
|---|---|---|
| The row of chairs drawn by dragging, `packages/web/src/lib/chair-brush.ts` | With the chair turned by 15, 30, 60 or 75 degrees the row ran 30 degrees off the pointer | #761 |
| The 2D plan, `packages/web/src/lib/blueprint/adapt.ts` | A slanted table drawn as its mirror image | #761 |
| The small plans in the layout strip, `packages/web/src/components/editor/cockpit/LayoutPlanThumbnail.tsx` | The same | #761 |
| The setup sheet of an older plan that kept no saved floor plan, `packages/web/src/components/hallkeeper/InteractiveFloorPlan.tsx` | The short line that shows which way a piece faces pointed to its other side, at a quarter turn too | #761 |
| The layout check kept with a frozen layout, `packages/types/src/layout-validator.ts` | Its two geometry rules measured the mirror image: two 6 ft trestles at 45 degrees with 0.008 m between them passed as 1.08 m apart, and two that stood 1.08 m apart failed | With T-926's change to the same check |
| The Event Architect, `packages/types/src/event-architect-engine.ts` and `packages/web/src/pages/EventArchitectPage.tsx` | It set most chairs of a round table facing some other way than the table, tested whether they fit by the mirror image, and drew by the mirror image too, which hid the first of these | With the check |

Every other setup sheet, both PDFs, the reviews, the visitor's plan and the check of the aisles were right.
The drawing in a client's proposal had the same fault, and T-1010 puts that one right.

## The four drawings (#761)

- **The chair row** reads the drag and sets the chairs as the room turns them, so the row runs under the pointer and
  ends by it, whatever way the chair is turned. A block's far corner does too.
- **The 2D plan** makes its clockwise angle in one place, where a piece of the room becomes an item of the page. Only
  positions go back from that page to the plan, never a turn, so nothing saved changes.
- **The small plans** turn the canvas the other way.
- **An older setup sheet's line** points the way the piece faces.

No layout is changed. A row of slanted chairs that somebody drew before stands where it was set.

### How the drawings are proven

- The cases in `chair-brush.test.ts`, `blueprint-from-store.test.tsx`, `LayoutPlanThumbnail.test.tsx` and
  `InteractiveFloorPlan.test.tsx` take the right answer from three.js, not from the formula they check, at turns from
  -90 to 180 degrees.
- `planner-turned-pieces.spec.ts`, in a browser: a chair turned by two presses of Q, a real drag of 4 m along its own
  side, and the same layout opened as the 2D plan.
- On the code from before, 54 of the 130 cases in those component files fail, and so does the browser case: the row
  ends 1.4 m beside the line that was dragged. It stops there, so its second half, the 2D plan, has been seen wrong on
  the old code in the component cases and in pictures, not in that case.
- Ten faults planted one at a time, each a sign turned back or a turn left out, are all caught.
- The 2D plan at desk and phone size, the small plan and the older sheet were looked at before and after.

## The layout check and the Event Architect

They go out with T-926's change to the same check, because each change of the check costs a phase that was frozen before
one more frozen entry, and may cost its event one more approval of the stock (T-926's record says when). So that is asked
for once and not twice.

- The check, the Event Architect and the setup sheet's brief all take the corners of a turned piece from one function,
  `turnedCorners` (`packages/types/src/turned-footprint.ts`), so none of them can pick the other sign. The brief already
  turned pieces the right way, and its answers are the same to the last bit.
- The check's two rules of geometry go to version 2, in what the validator's digest is made from and in the answers.
  `LAYOUT_VALIDATOR_VERSION` stays `0.1.0`: a stored run of another version would be refused for good.
- The Event Architect sets each chair at a round table with its front to the table, as the planner's own ring of chairs
  has it (`packages/web/src/lib/table-group.ts`), and tests the fit by the piece as it stands. Its generator's name moves
  from `dinner_round_grid_v0` to `dinner_round_grid_v1`, and with it the engine's digest.
  `EVENT_ARCHITECT_ENGINE_VERSION` stays `0.2.0`, for the same reason as the check's.
- The Event Architect's page draws by minus the angle.
- `packages/types/src/solver/geometry.ts` turns the other way too. Nothing but its tests calls it and it is given no
  piece's turn, so it stays, with a comment that says which way it turns.

**What a stored proof becomes.** It still reads, still proves itself and is not rewritten. A phase frozen before the
change gets one new frozen entry the next time somebody freezes it, and an event whose stock was approved is asked for
that approval once more: once for both tasks.

**What an Event Architect comparison made before the change becomes.** It still opens, with its own words and statuses.
The same request sent again returns it as it is. An option of it can still be chosen, reviewed and frozen, and its proof
is made again once at the freeze. Nothing compares the engine's digest. Its chairs are now drawn askew to their tables,
which is how they stand in the planner once the option is chosen; before, the page drew them straight.

**Who reads the two answers.** Only the Event Architect: its page shows them, and its hints for repair name the pieces.
No page tells anybody "passed" about a saved layout and no step waits for these answers, so a layout that now fails is not
refused, warned about or held up anywhere it was not before.

### How it is proven

- `turned-footprint.test.ts` and `layout-validator-turns.test.ts`: the pair in the table fails and its mirror image
  passes; a trestle across a slanted wall is outside and one along it inside; at the four quarter turns the gap is what
  it was, to a hundredth of a millimetre (a turn is stored to five decimals); and over many turns the answers are those
  of an independent turn, written out in the test.
- `turned-corners.test.ts` in the web app: the same function against three.js itself at each degree of four full turns.
- `event-architect-engine.test.ts`: for 1 to 10 guests each chair's front is to its table; in two rooms with a slanted
  wall the options hold the table that fits and leave out the one that does not; a comparison stored before the change
  reads as it was written.
- `EventArchitectPage.test.tsx`: a slanted trestle's drawn corners against three.js, and the chairs drawn facing their
  table.
- `seat-check-stacks-postgres.test.ts`: a phase with a slanted pair, frozen before, costs one frozen row and one approval;
  an Event Architect comparison made before the change opens, is chosen, reviewed and frozen.
- `packages/types/src/__tests__/stored-runs` keeps a run of the check and one of the Event Architect as the code before
  this change wrote them. They are fixed text: not to be made again.

## Open

- The check's clearance rule compares each pair of tables, stages, lecterns, barriers and the like, so the platforms of one
  stage, side by side, answer 0 m between them. That is older than this task and shown to nobody for a saved layout.
- The small plans in the strip and the older setup sheet have no browser case: component cases hold them.
