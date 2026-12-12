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
- A table tap or Enter opens a full-screen seating view while retaining the plan, zoom and selection. A drag moves the furniture. Space selects without opening. The browser's SVG focus outline is in drawing metres, so keyboard focus now uses a non-scaling stroke. The overview follows the Enquiries sheet, count strip and room photograph.
- The seating view uses the current room's chairs and numbers. Pick a table on the inset drawing or use the compact table selector. The first unseated party that fits appears as a suggestion. Seating requires a separate confirmation and undo is limited to seating changes made in that view. An out-of-date layout stops the operation. A fresh guest list requires explicit confirmation before adopting the room's tables.
- The in-place view uses the device guest store. The switch can withhold names while the drawing remains available. Opening the view stops web vitals for the document. The map receives a table number, never names.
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
- Hosted run 49020821289 passed all six required checks on the earlier planner including the browser release gate.
- After the table-click follow-up, checked a live sample drawing at 1280 × 720 and 390 × 844. Switched from Table 04 to Table 01, selected seat 6, placed three sample guests at seats 6–8 and reversed it. Escape restored the original selection. A separate drag changed the group gap from 0.711 m to 1.446 m and undo restored it.
- The first wider follow-up run flagged the minimum label size, dynamic seat markup and a test simulating Escape without the native dialog cancel event. Set the map numbers to at least 11px, passed only fixed attributes to the chair buttons and simulated the native event. Six focused tests pass, including switches that keep the list private, guest imports isolated from seating undo, round-table wraparound, drag, cancellation and pinch.
- Full release review, refreshed hosted checks and production verification remain open. Recheck combined guest seating and direct save changes at integration.
