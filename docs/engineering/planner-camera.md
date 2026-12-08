# The planner's orbit camera

`packages/web/src/components/CameraRig.tsx` drives the planner's orbit: drei's
`OrbitControls` over three-stdlib 2.36.1's. This note is the rig's contract: what
holds a pan, what owns the camera when, and what the capture's recovery may do.
Its tests run the real three-stdlib controls with real pointer events
(`components/__tests__/CameraRig.pan-bounds.test.tsx`); the recovery's ownership
and framing are covered in `CameraRig.showcase.test.tsx`.

## Every pan is held within the room

The rig wraps each controls instance's `update()` and holds only the pan that
update applies (a drag, two fingers, a step of the coast after release) within
`computePanBounds` (`lib/camera-rig.ts`): the box of the room's outline with a
fifth of each side as margin, and vertically as far below the floor and above the
ceiling as that reaches across the room. The camera moves by the same correction,
so at a bound the view stops without turning. The arrow keys hold their own step
the same way. What code places (a glide, a tour, the hall's stage, the opening, a
restore) is never held, so a target code leaves outside the bounds stays there; a
pan may bring it back towards the room but carry it no further out (T-724).

## Code that takes the camera starts clean

`update()` applies whatever an earlier drag or turn left coasting, whether or not
the controls are on. Code that takes the camera over drains that coast first
(`drainOrbitCoast`, or the same three lines): a glide on its first frame, Walk's
exit before it gives back the planner's view, the hall's stage (`HallStage.tsx`),
the tour (`applyCameraTourPose`) and the capture's recovery. A saved view's glide
begins inside the rig's own frame, which reads the bookmark store again once the
glide has begun, so that frame draws the glide's start rather than one more step
of the controls or of a glide it replaced (T-806).

## Who owns the camera

One owner at a time: a tour, a glide (`useBookmarkStore`'s `transition`), a saved
reference view and its person's-eye view, Walk (`InteriorCamera`), a frozen
layout preview or the Grand Assembly's show (both suspend the rig), otherwise the
orbit. A press on the room, a wheel or Escape stops a plain glide where it is and
hands the camera back.

## When a room's capture fails

When every source of a room's capture fails (`captureUnavailableKey`), the drawn
room stands in for it and the rig recovers once:

- It drops the recovery when another owner has the camera: a tour, a glide, a
  pending or saved reference view, Model, or Flow (unless Flow was only a lens
  over Walk when the capture failed).
- It waits through Walk and a frozen preview. Walk's exit gives back the
  planner's view and then places the overview: the exit has already cut the view.
- Otherwise it places a one-shot overview (`captureFallbackCameraGoal`: the
  room's whole envelope at the window's aspect, from the camera's side of the
  room), but only on a camera nobody has taken: no hand on the view
  (`lib/view-hand.ts`: a pointer pressed on the canvas, a wheel turned a moment
  ago, the camera's gesture or a piece dragged in from the catalogue), no arrow
  key held, and the camera still where this room opened it. A camera someone
  holds or has moved keeps its view (T-806).
- In every case it widens the orbit's reach and the far plane to the overview's,
  so the whole room is within reach of a pull back.

This replaces the camera paragraph of the 7 September 2026 capture-failure report
(`docs/reports/t596-capture-failure-recovery-2026-09-07.md`) for a camera someone
has taken. On production, captures load in the planner only for the Grand Hall's
device-day cuts named by `?splatBundle=` (`lib/splat-access.ts`), so only those
can fail there.
