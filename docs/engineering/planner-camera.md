# The planner's orbit camera

`packages/web/src/components/CameraRig.tsx` drives the planner's orbit: drei's
`OrbitControls` over three-stdlib 2.36.1's. This note is the rig's contract: what
holds a pan, what owns the camera when, and what the capture's recovery may do.
The pan-bounds tests (`components/__tests__/CameraRig.pan-bounds.test.tsx`) drive
the real three-stdlib controls with real pointer events: the pans, the glides over
a coast and the recovery with someone on the camera. `CameraRig.showcase.test.tsx`
and `CameraRig.flow-recovery.test.tsx` run the same real controls, without pointer
events, for the recovery's owners and framing. The arrow keys held down are kept
in `lib/planner-keys.ts` and tested in `lib/__tests__/planner-keys.test.ts`.

## Every pan is held within the room

The rig wraps each controls instance's `update()` and holds only the pan that
update applies (a drag, two fingers, a step of the coast after release) within
`computePanBounds` (`lib/camera-rig.ts`): the box of the room's outline with a
fifth of each side as margin, and vertically from `reach` below the floor to
`reach` above the ceiling, where `reach` is the larger half-side of that box. The
camera moves by the same correction, so at a bound the view stops without
turning. The arrow keys hold their own step the same way. What code places (a
glide, a tour, the hall's stage, the opening, a restore) is never held, so a
target code leaves outside the bounds stays there; a pan may bring it back
towards the room but carry it no further out (T-724).

## What drains a coast when it takes the camera

`update()` applies whatever an earlier drag or turn left coasting, whether or not
the controls are on. These takeovers drain that coast first (`drainOrbitCoast`, or
the same three lines): a glide on its first frame, a room's opening, Walk's exit
before it gives back the planner's view, the hall's stage (`HallStage.tsx`), the
tour and a frozen layout preview as it begins (`applyCameraTourPose`), and the
capture's recovery. A glide's first frame and a room's opening also drop the
wheel's own zoom coast, which would otherwise carry on after a glide that lands at
once (under reduced motion). Not yet the others (T-831): Flow's planning ease and a
focus from the minimap move the camera over a coast, and the Grand Assembly's show
hands the camera back with whatever drag or turn was still coasting as it began
(the rig's suspension drops only the wheel's zoom). A saved view's glide begins
inside the rig's own frame, which reads the bookmark store again once the glide
has begun, so that frame draws the glide's start rather than one more step of the
controls or of a glide it replaced (T-806).

## Who owns the camera

One owner at a time: a tour, a glide (`useBookmarkStore`'s `transition`), a saved
reference view and its person's-eye view, Walk (`InteriorCamera`), the hall's
stage under `?chrome=hud` (it lets go when a hand moves the view), a frozen
layout preview or the Grand Assembly's show (both suspend the rig), otherwise the
orbit. A press on the room, a wheel or Escape stops a plain glide where it is and
hands the camera back.

## When a room's capture fails

When every source of a room's capture fails (`captureUnavailableKey`), the drawn
room stands in for it and the rig recovers once:

- It drops the recovery, and changes nothing, when another owner has the camera:
  a tour, a glide, a pending navigation (a saved or default view chosen and not
  yet begun), a saved reference view, Model, or Flow (unless Flow was only a lens
  over Walk when the capture failed and no lens has been chosen since).
- A failure during Walk ends Walk at once. Walk's exit gives back the planner's
  view and then places the overview, whatever the hand is doing: the exit has
  already cut the view. A frozen layout preview or the Grand Assembly's show is
  waited out; after the show the camera stands at its final framing, which counts
  as moved (below).
- Otherwise it places a one-shot overview (`captureFallbackCameraGoal`: a box of
  the room's width, length and height about the room's origin, framed at the
  window's aspect from the camera's side of the room), but only on a camera nobody
  has taken: no hand on the view (`lib/view-hand.ts`: a pointer pressed on the
  canvas, a wheel turned in the last 0.3 s, the camera's own gesture or a piece
  dragged in from the catalogue), no arrow key held (whatever it drives), and the
  camera within 0.1 mm of where this room opened it (moved by anything: a hand, a
  glide, the hall's stage). A room whose capture fails as it opens counts as
  unmoved.
- On a camera someone has taken, it moves nothing. Where the orbit's ordinary
  reach (the larger of 15 m and 1.6 times the room's longest side) is shorter than
  a twentieth beyond the overview's distance from its aim (a quarter of the room's
  height above its origin), it raises the reach to that, and the far plane to take
  it in. In a wide window the ordinary reach is often the longer already (in the
  Grand Hall, on any window wider than about 1.1:1), and then nothing changes. From
  a view aimed elsewhere, a pull back to that reach may not take in the whole room.
- Under `?chrome=hud` in the Grand Hall, the hall's stage mounts once the drawn
  hall appears, and takes the camera to its own picture only if nobody has taken it
  (T-829; its cases are in `HallStage.test.tsx` and `PlannerScene.test.tsx`).
  `HallViewHand` watches the view from when the HUD's scene code arrives (fetched as
  the HUD asks for the stage, normally with the room's opening), and is absent during
  a frozen layout preview and the Grand Assembly, which have the camera. It ends
  Room as the view when the camera moves while a hand is on the view, or one was put
  on since the last frame (a press, a wheel or the camera's gesture, between two
  frames), or while an arrow key is held where focus does not keep the arrows. A
  move no hand made, this recovery's overview among them, leaves Room the view; so
  does a move that lands exactly in the rig's Room view, where only the rig and the
  views' director put the camera; a walk, a glide, a tour and the stage answer for
  their own moves. A glide stopped short of where it was going (by a press, a tap or
  Escape, which hand the camera back) ends the named view too. With a hand on the
  view as the stage mounts, the stage passes over its arrival: Room is no longer the
  view, and a camera standing in the rig's Room view is left there once the hand has
  gone, until the camera leaves that view or Room is named again with no hand on. A
  hand already on as a walk, a glide or a tour gave the camera back is that owner's
  until it lifts (a look round in the walk), and does not count, as this recovery
  counts no hand after a walk. Room, the stage's picture, is one press away.
- Two limits remain under the HUD. A camera a hand moved and let go before the HUD's
  scene code arrived, or a press held from before then, is not known to the watch,
  so the stage still takes the camera if Room was the view. A touch whose release
  never reaches the page (an app switch mid-touch) keeps the hand on until the room
  is left, and the stage then passes over its arrival; a mouse clears it at its next
  move over the page.

The capture-failure report of 7 September 2026
(`docs/reports/t596-capture-failure-recovery-2026-09-07.md`, its 20:20 UTC camera
paragraph and the Flow follow-up after it) already left the camera to Model, Flow,
saved references, glides and tours, and placed the overview once Walk or a frozen
preview gave the camera back, whatever a hand was doing or wherever the camera had
moved; this note replaces that for a camera someone has taken. On production,
captures load in the planner only for the Grand Hall's device-day cuts named by
`?splatBundle=` (`lib/splat-access.ts`), so only those can fail there.
