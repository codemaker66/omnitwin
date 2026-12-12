# T-687 · The editable room drawing

**Status** In progress

**Impact** High

**Effort** Large

**Dependencies** Editor bridge, layout history and event access, guest list, phase snapshots, measured room outlines

**Source** The 12 December 2026 request for the A2 seating flow, an editable 2D planner in the admin visual language, selective changeovers and multi-room working. Continues [T-687](../tasks.md) with a drawing that runs independently of the 3D renderer.

## 12 December 2026

- The room drawing uses the same document and undo history as the 3D planner. Opening a layout with `?view=2d` skips the wait for a camera frame. Its drawing uses actual furniture transforms, grouped and loose chairs, and the measured wall and door details only for the identified Grand Hall.
- The room name opens a switcher. Within an event, the destinations are its accessible linked layouts. Away from an event, rooms open their own drafts. A save failure leaves the current plan open. There is no cross-room transfer here.
- A drag is a preview until release. Selecting a piece updates the selection used by notes. The furniture shelf uses the same stock and placement rules as the room. Direct moves schedule a save. New local pieces follow existing sort indices on save.
- In Changeover, choose a table group, individual chairs or both. Check before and after, print or download the move list, then apply. Clearing furniture changes the open document. An optional phase snapshot uses the existing saved-layout endpoint. It is not a transactional copy of the local change preview. Table labels follow the current dining table order, so a removal can renumber subsequent tables. Recheck guest assignments after changing the room.
- Seat a party opens the guest workspace for the selected table. An expiring one-time handoff contains the plan identifier, issue time, table numbers, chair counts and shape flags. The address carries a random token in a fragment. Names and notes never travel in it. Guest lists live in this browser profile. People sharing the profile and plan address can see them. Storage failures and differences from the guest list need explicit review.
- The ten 3D concept images and editable Blender cutaway were produced separately. They are design studies, with illustrative finishes. Presentation mode is unchanged.

### Verification

A local browser fixture of the product components used six sample layouts without a live booking. Verified room changes at phone width, grouped table movement, an eight-chair table cleared in one step (64 to 56 seats), undo back to 64, and seating a party at Table 04 in seats 5–7 with undo. Clearing a single chair took the count from 64 to 63 and undo brought it back. A reduced-motion reset was collapsing the SVG transforms. Grouping the geometry outside the button restored the distinct positions. These checks do not measure sustained frame rate or certify a venue setup.

Checked the complete editor with synthetic data at desktop and phone widths. Moved the desktop handoff control beside Details because the floating version covered the controls in the drawing.

- 953 tests passed in the wider 42-file selection. After further changes to phase checks and the toolbar, 32 tests passed in the four affected suites, then 55 in the five toolbar and integration suites. Those groups overlap.
- Web and browser-test type checks, targeted lint, the web build with the CI key fixture and 62 tests against the built bundles passed. The build used for those checks is disposable.
- The first hosted run for #586 flagged the shared keyboard handler, a missing font glyph, undersized labels, the handoff placement check and a dependency on the optional planner interface. The GPU step ended without a measurement. The revised drawing loads separately, registers actions with the planner keyboard handler and maintains the gap label in screen pixels. All five failing checks passed locally. Updated the editor tests to wait for the drawing and its arrival effect, then passed 161 tests across 11 files. Lint, type checks, the build and 62 bundle checks also passed.
- The next hosted run found that the guest workspace does not allow the icon library. The Guest list button now uses an inline decorative arrow and its existing accessible label. The privacy rule is unchanged. All 550 tests in the guest and interface selection passed locally.
- Integrated the shared planner arrival screen from #585. A new direct-entry test opens 2D through the actual route shell, checks for one arrival session and waits for the drawing to be revealed with no 3D cockpit mounted. Local rerun passed 335 tests across 20 files, web and browser-test type checks, targeted lint, the build and all 62 bundle checks.
- Full release review, hosted checks and production verification remain open. Recheck the combined guest seating and direct save changes at integration.
