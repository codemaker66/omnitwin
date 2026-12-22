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
  canvas, a wheel turned in the last 0.3 s, the camera's interaction flag or a
  piece dragged in from the catalogue; in the planner the scene holds that flag
  for 0.45 s after each wheel tick, or for 0.42 s after the pointer then leaves
  the scene or lets a button go, whichever came last, less where the rig's own
  settle lets the flag go first; so there one tick can hold the view for as long
  as the pointer goes on leaving or letting a button go within that time), no
  arrow key held that went to the view (`lib/planner-keys.ts` decides at each
  keydown by whether its target owns the arrows, `focusOwnsArrows`, and
  `arrowHeldOnTheView` reads it: a pan or a nudge of what is selected counts, and,
  as ruled, so does an arrow no binding takes there; a caret, a slider or a menu
  does not), and the camera neither moved by a person or a glide since this room
  arrived nor further than 0.1 mm from where its opening placed it (moved by
  anything: a hand, a glide, the hall's stage). The first half also covers a room
  whose opening was skipped while Walk, a person's-eye view or a tour held the
  camera. A room whose capture fails as it opens counts as unmoved. Should a
  failure's key come back (no control brings it back today: the Grand Hall's
  Capture button is off while its capture is unavailable), the camera stands where
  the first overview left it, or where the ordinary reach pulled it in meanwhile:
  that counts as moved, so the view stays and only the reach is given again.
  A failure in the moment after Walk is left, while the scene still holds its
  interaction flag after Walk's last wheel tick or look, reads that as a hand on
  the view, so only the reach is given.
- What counts as a person's move: a change of the controls only while the orbit's
  own gesture or its settle is under way (from the controls' start, or, for a
  finger the touch arbiter held, from its hand-over of the orbit or pinch if the
  controls took that finger as it landed, until the rig's settle timer ends it,
  or Walk or a suspension takes the camera; a glide, a tour or the person's-eye
  view does not end it. A finger that landed while the controls were off, in the
  person's-eye view, a tour, a glide or a suspension, never starts them: alone it
  turns nothing, and its lift brings no end to close a gesture handed over for
  it),
  never merely while the cockpit's
  interaction flag
  is on, which the scene also holds after a wheel tick or a button's release when
  the change may be the rig's own (Walk's restore, a room's opening); the wheel's
  zoom and the arrow pan only when they move the camera (not at a limit it already
  stands on); and a glide, even one that starts and ends at the same view, because
  every glide is someone's command (Room pressed at Room keeps Room rather than
  cutting to the overview).
- The arrow record has two known limits. A select's or a picker's own popup takes
  the keys while it is open, so any key pressed on one (F4, Alt with an arrow,
  Space and Enter open it from the keys) lets every held arrow go, and so do a
  press on one or on a label for one and the click after it (a label opens its
  picker on the click, and an arrow's auto-repeat may come between); a native
  context menu that took a keyup
  without the window losing focus would still leave its arrow held. Command's
  keyup lets every arrow go (macOS sends no keyup for a key let go under it), so
  an arrow still held through a tap of Command reads as let go until its next
  auto-repeat (T-839 covers the bindings' own held keys). The planner's own popup
  fields are selects, date fields (one opened from its label) and date-and-time
  fields; it has no time, month, week or colour field and no input with a list.
- On a camera someone has taken, it moves nothing. Where the orbit's ordinary
  reach (the larger of 15 m and 1.6 times the room's longest side) is shorter than
  a twentieth beyond the overview's distance from its aim (a quarter of the room's
  height above its origin), it raises the reach to that, and the far plane to take
  it in. In a wide window the ordinary reach is often the longer already (in the
  Grand Hall, on any window wider than about 1.1:1), and then nothing changes. From
  a view aimed elsewhere, a pull back to that reach may not take in the whole room.
- Under `?chrome=hud` in the Grand Hall, the hall's stage, which mounts once the
  drawn hall appears, still moves the camera to its own picture after a failure.

The capture-failure report of 7 September 2026
(`docs/reports/t596-capture-failure-recovery-2026-09-07.md`, its 20:20 UTC camera
paragraph and the Flow follow-up after it) already left the camera to Model, Flow,
saved references, a pending navigation, glides and tours; otherwise it placed the
overview at once, after ending Walk, or once a frozen preview gave the camera back,
whatever a hand was doing or wherever the camera had moved. This note keeps that
after Walk and replaces it, in orbit and after a frozen preview, for a camera
someone has taken. On production,
captures load in the planner only for the Grand Hall's device-day cuts named by
`?splatBundle=` (`lib/splat-access.ts`), so only those can fail there.
