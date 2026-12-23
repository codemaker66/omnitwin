# T-1027: a piece that stands at a slant is drawn and measured as it stands

- Status: in review (the four drawings); the layout check and the Event Architect follow in a change of their own.
- Impact: 4. Effort: 1 day. Dependencies: none.
- Source: found by the release lead on 23 December 2026 while reading another change.

The room turns a piece as three.js does: a positive `rotationY` takes the piece's own +X towards -Z. Seen from above with
+Z down the page that is anticlockwise, while an SVG and a canvas turn clockwise. So a drawing has to turn by minus
`rotationY`. Six places turned the other way. At 0, 90, 180 and 270 degrees a rectangle looks the same either way,
which is why nobody saw it; Q and E turn by 15 degrees.

| Where | What a person met | Mended |
|---|---|---|
| The row of chairs drawn by dragging, `packages/web/src/lib/chair-brush.ts` | With the chair turned by 15, 30, 60 or 75 degrees the row ran 30 degrees off the pointer | Here |
| The 2D plan, `packages/web/src/lib/blueprint/adapt.ts` | A slanted table drawn as its mirror image | Here |
| The small plans in the layout strip, `packages/web/src/components/editor/cockpit/LayoutPlanThumbnail.tsx` | The same | Here |
| The setup sheet of an older plan that kept no saved floor plan, `packages/web/src/components/hallkeeper/InteractiveFloorPlan.tsx` | The short line that shows which way a piece faces pointed to its other side, at a quarter turn too | Here |
| The layout check kept with a frozen layout, `packages/types/src/layout-validator.ts` | Its two geometry rules measured the mirror image | With T-926 |
| The Event Architect, `packages/types/src/event-architect-engine.ts` and `packages/web/src/pages/EventArchitectPage.tsx` | Its drawing, its own fit test, and chairs that did not face their table | With T-926 |

Every other setup sheet, both PDFs, the reviews, the visitor's plan and the check of the aisles were right.
The drawing in a client's proposal had the same fault, and T-1010 puts that one right.

## What has changed here

- **The chair row** reads the drag and sets the chairs as the room turns them, so the row runs under the pointer and
  ends by it, whatever way the chair is turned. A block's far corner does too.
- **The 2D plan** makes its clockwise angle in one place, where a piece of the room becomes an item of the page. Only
  positions go back from that page to the plan, never a turn, so nothing saved changes.
- **The small plans** turn the canvas the other way.
- **An older setup sheet's line** points the way the piece faces.

No layout is changed. A row of slanted chairs that somebody drew before stands where it was set.

## Proof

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

## Open

- The small plans in the strip and the older setup sheet have no browser case: component cases hold them.
