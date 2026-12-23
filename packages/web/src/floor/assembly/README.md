# The Grand Assembly (Accio)

Goal 03, S5 Layout Recall + S6 Grand Assembly. A saved Grand Hall layout that
opens assembles itself: the pieces are summoned out of the light in the hall's
windows, the rounds fall into place like leaves, each table's chairs follow
once it has landed, the candles light table by table, and the camera cranes
gently down to a framing of the whole set room. Blake chose Accio (pure, no
gold plan) from three studies on 24 October 2026.

## When it plays

On for everyone (Blake, 26 October 2026): "Plays the first time a layout
opens with a visible skip which speeds it up. There is a present button which
plays it also if we want to see it again." (`flag.ts`, remembered per device in
`localStorage` `venviewer.assembly`):

- **By default** a saved layout plays the first time it opens on a device. A
  layout this device has watched assemble, or furnished and saved itself, opens
  as placed (`recall.ts`, `venviewer.assembly.seen`, the latest 200 layouts).
- `?assembly=accio` plays it on every open here (demos and walks);
  `?assembly=off` turns it off here; `?assembly=on` returns to the default.
- Where it plays, a saved layout's arrival in the Grand Hall is the Assembly in
  the drawn hall, not a walk in the capture. A new or already-seen layout
  keeps the capture walk. (A device that asks for reduced motion arrives in
  the drawn hall the same way, with the layout as placed.)
- On a device that asks for reduced motion the layout is simply there, unless
  someone asks to see the show: an opening whose own link names it
  (`?assembly=accio` in that address) or a press on Present plays it in full
  (Blake, 8 December 2026: it had stayed still on a PC with Windows'
  Animation effects off). The choice a device remembers from an earlier accio
  link does not count as asking. An address that itself carries
  `?assembly=accio` asks each time it is opened, so the show plays again on
  Back and on a refresh, on such a device too.

## How it works

- `presentation-channel.ts` (in `floor/`): how placed furniture is drawn while
  a reveal plays. Per piece, the change from its placed transform
  (`drawn = delta · placed`), its contact shadow and its candles. The
  placement store is never written. The followers are:
  - the instanced models (`InstancedFurnitureLayer`, written straight into the
    instance buffers, so three's previous-instance matrices give TRAA real
    per-instance motion vectors);
  - the contact shadows;
  - the candles;
  - the `furniture-<id>` groups (cloths, settings, name plates).

  Publishing `null` redraws store truth byte for byte.
- `recall.ts`: when a saved layout finishes loading (or is already open when
  the planner mounts), it holds the room empty at once, so nothing is seen
  before it is summoned. The hold waits while the room is still unknown, and
  while the drawn hall is there but the Assembly is not yet on it (the
  store's `onStage`, set as GrandAssembly mounts): its code still arriving, or
  the 3D view still building the hall, which can hold a slow device's page for
  seconds (T-742). It waits 45 s at most from the opening. The Assembly takes
  the hold as it mounts; one that nothing takes lapses 8 s after the Assembly
  is on its stage. A 3D view that could not start (NativeCanvas's own
  couldn't-start card) is no stage, so a hold there lapses after 8 s too. A
  throw caught by the planner's outer boundary, which swaps in the 2D plan
  without telling the scene, keeps the hold to its 45 s, unseen: everything
  that draws the hold is inside the canvas. It is let go at once in a room
  known not to be the drawn hall. A reload of the layout that is open (the
  button a save conflict offers, to show the other version) is not an
  opening. The page shows its loading screen in the planner's place while it
  runs, so the hook notes, as it gives way, which layout was loading
  (`reloading`); the planner coming back over that layout announces nothing,
  even where every open plays, and in development's double mount too. On a device that asks for
  reduced motion an opening nobody asked for is not held at all: the layout
  is shown as placed at once.
- `GrandAssembly.tsx` (fetched where it may play, as optional code
  (`loadOptional`, `route-error-boundary.tsx`): a download that fails never
  has the page reload in the middle of work, which a stale-file reload would.
  It is put on its stage only once its code is in hand: where that download
  fails, the planner is one that never asked for the show, so the room stands
  as placed with nothing held, its arrival and Present are those of a hall
  without the show, and the 3D view carries on), the director:
  - **Hold:** keeps the room empty at the opening view while the hall's
    surfaces arrive. A floor that empties under it (an undo, a co-editor)
    gives the room back once that wait is over: there is nothing to set.
  - **Play:** each frame it publishes the show, moves the groups, raises the
    windows' light and places the camera.
  - **Camera:** it owns the camera through CameraRig's `suspended` prop.
    CameraRig resumes in a commit that re-aims the orbit at its opening
    target, so the director holds the final framing until the rig's controls
    are enabled again. The planner then carries on from exactly there.
  - **Held ending:** a show that plays to its end holds its last frame for
    1.2 s of show time before the chrome and overlays return.
- `show.ts` / `engine.ts` / `accio.ts` / `choreography.ts` / `pose-matrix.ts`:
  pure. Pieces come from a layout diff (empty room → saved layout), plus a
  choreography graph (anchor = "Table 1", waves outward). Every quantity is a
  spring from `lib/springs.ts`, stepped on a fixed 240 Hz clock, so a layout
  and seed always play the same way. Accio plans its own schedule:
  - each window's stream is spaced;
  - chairs start only after their round has landed (found by flying it on its
    own springs);
  - no two pieces pass through each other: prioritized planning in space and
    time, worked out in this order:
    1. Each piece is flown alone through each candidate window, sampled at
       120 Hz, with each sample swept halfway to its neighbours.
    2. It starts at the first moment, in 20 ms steps, when its whole flight
       is clear of every piece already scheduled.
    3. A held-back round does not hold back the rest of its wave, but no round
       leaves before one a whole wave ring nearer the top table.

    Planning 180 seats takes about 56 ms on a 4-core hosted runner in Chromium, and about 220 ms with its CPU slowed four times (within 4 % of the default branch's 54 and 215 ms), once, at the start (in the frame
    the show starts on);
  - candles light as a table's last chair lands.
- A round tips toward the camera from wherever it is, so its top shows even
  when it comes through a window far from its place.
- A piece is held no wider than its window's opening while it is in it. One
  that this limit would keep from ever coming to rest where it stands (short
  of its own size there by `REST.scale` or more: set beside the window wall,
  along from the opening, or too large for the opening it stands before) is
  out of its opening once its middle has come out from the wall by its own
  reach, or it has been let go above its place, and grows to its size from
  there, so every show comes to rest. It comes straight down onto its place
  (a chair apart, which is set down as chairs are): levelled on its way and
  let go only once over it, without the leaf's swing, so it goes neither
  into the wall nor, by more than a centimetre, into a neighbour set end to
  end with it. It is drawn
  clear of the face of every wall it stands by (the window wall, and an end
  wall where it stands in a corner) as it tips and turns (a round by its rim,
  not its box), never into their plaster, nor further in than it stands where
  it was stored: a case holds it to a millimetre at every wall. Every
  other piece, a piece the limit leaves within `REST.scale` of its size
  included, keeps to the limit wherever it flies, as it always has, and is
  not drawn clear of the walls: a tall one tips and swings into a wall's
  plaster as it comes down, as it always did (the catalogue sweep reports how
  far, for those never let out apart from those let out). The
  plan's trial flights keep to it throughout, so every choice of window is
  the one it always made; a piece the chosen window leaves limited is then
  flown once more as the show flies it, and its start found for that flight
  from the same earliest moment, clear of the pieces in the air. Wherever
  either piece of a pair is let out, each is followed on at its place for as
  long as a round's swing takes to stop there and kept clear of the other
  until then, so neither comes down beside the other while the other still
  moves. That tail is flown only for a flight compared in this way, and only
  where the two meet in time: a layout with no piece let out flies none, and
  plans in the steps it always took. Where a piece let out is concerned the
  search for a clear start goes on until one is found: at the latest the first
  step past the end of the last flight already scheduled (followed on while it
  settles, where it is compared), when nothing is left to meet, so at most
  (that end - the earliest start) / 20 ms + 2 starts are tried. In the plan's
  model, where every piece is an upright cylinder (tipped, in the air), the
  piece then meets no neighbour. The outlines as drawn are not held to that:
  6 ft trestles end to end meet by 4.8 mm at most (held to a centimetre by a
  case), but in the dinner with trestles and lecterns before the arches a
  dinner chair comes down 130.5 mm into a lectern already standing at one seed
  and into none at the other (the task record, `T-902`, has the figures). A
  show with none let out stops after 1.5 s and keeps its earliest, as it
  always did.

## Skip, cancel, reduced motion

- **Skip:** the visible Skip, a click or a tap plays the show on at four times
  its speed; a second press goes straight to the end. Escape (an `operation`
  layer in the planner's Escape order) goes straight to the end at once:
  every piece snaps to its saved transform, with the camera at the final
  framing. A press on the room is swallowed so it doesn't also select. By
  touch too: a finger that goes down on the room while the show holds it or
  plays selects, lifts and moves nothing, the press that ends the show
  included, whichever of the window's listeners hears it first (the planner's
  touch arbiter asks `pressIsTheShows`). The pointer that pressed (a finger,
  the mouse, both fingers of a pinch) stays the show's until it lets go (a
  mouse that moves with no button down has let go, out of the page's sight): its
  moves and its lift reach nothing of the planner either, though the show has
  ended meanwhile, so no box selection starts from a press the planner never
  heard, to select pieces nobody chose and hold the camera's keys. A pointer
  that went down while the show held the room or played, but not on the room
  (on the Skip, or on a control of the planner's chrome beside it), is
  remembered the same way: the planner never heard its press either, so what it
  does on the room, its moves and its lift, is kept from the planner until it
  lets go. Its press, its moves anywhere else, its lift on the Skip and the
  Skip's own click are not kept: the Skip still hurries the show, and ends it.
  Once the show is over the next press lifts a piece as always.
- **A doubled press is one press:** the second click of a double-click on
  Present, or a doubled Enter, is still the press that asked for the show. For
  half a second (`SAME_PRESS_MS`, measured between the presses' own times,
  not the moments they were handled) such a press changes nothing; taken as
  the Skip it would end the show it had just asked for, or hurry it. A held
  Enter on Present is one press too: its repeats are stopped before a browser
  makes clicks of them (`planner-present.ts`, `ignoreHeldEnter`).
- **A press on the room that ends with no click** (a drag, or a gesture the
  browser takes over) leaves nothing behind: each new press starts clean, so
  the next tap, wherever it lands, is the person's own.
- **Presses as it ends:** the Skip answers its own presses, by pointer or by
  key, in the held ending too, and hurrying a show that has already played to
  its end brings the planner back at once; a press on the room then does the
  same. Once the room is given back the Skip stays for 600 ms
  (`REPLAY_SETTLE_MS`), fading out, and lets presses go: a hurried show can
  end under a press already on its way to the Skip, which would otherwise land
  on the room and select or deselect. Then it is gone, and focus that was on
  it goes back where it came from.
- **Clock:** the show advances by each frame's time, at most 0.25 s a frame,
  so a slow renderer still plays it in about its own time.
- **Cancel:** any real change to the layout (`sameLayout`), another layout
  opening, walking, the timeline preview or leaving the planner returns the
  true state at once and leaves the camera where it is. A save that lands
  during the show is no change: it gives new pieces the ids the server chose
  (`currentPieceId` in `stores/editor-store.ts`), may hand the rows back in
  another order, and keeps each place to the millimetre and each turn to a
  hundred-thousandth of a radian. The show plays on, each piece drawn under
  the id it goes by now (`show.ts`, `layoutIds` and `follow`).
- **Reduced motion:** the layout is simply there, unless the show was asked
  for (see "When it plays"). A show that does play on such a device is never
  played on at speed: the Skip says "Skip to the end" from the start, and the
  first press on it, on the room or, from the keys, on Present ends the show
  (`recall.ts`, `pressEndsAssembly`). That is the first press after the half
  second in which a press is still the one that asked (above); Escape ends
  the show at any moment. A link that names the show asks for whoever opens
  it, so a forwarded one plays on their device too.

## Replay: Present

Present replays the Assembly (Blake: "There is a present button which plays
it also if we want to see it again"; `components/editor/planner-present.ts`):
the command deck's Present on a desktop, the last row of the Grand Hall's
View sheet on a phone or tablet. It asks through `requestAssemblyReplay()`,
which refuses unless the Assembly is on its stage (`onStage`, set while
`GrandAssembly` is mounted; `goOnStage`, so a 3D view built again keeps the
newer Assembly on it when the older leaves late, and an older one that leaves
while the newer holds the room or plays puts back only its own furniture
groups and window light: it publishes nothing, hands no camera back, returns
none of the planner's layers and takes up no request), at rest, over a furnished
floor: a request with
nothing to take it up, or over an empty floor, would hold the room for a show
that never comes. It refuses, too, within `REPLAY_SETTLE_MS` of the room
being given back: a press on Present in the show's held ending brings the
planner back on its way down, and its click must not start the show again.
A pointer's press is judged by when it went down as well: one that went down
while the show had the room starts no replay as it lets go, however long it
was held. Elsewhere, such as a device-day cut drawn in Capture,
Present plays the room's showcase tour where one exists; otherwise it says why
it can't. On a device that asks for reduced motion it still replays the
Assembly, since the press asks for it, and keeps the tour still: where a tour
would have played it says that it plays no tour for such a device, and over
an empty drawn hall it asks for a layout, as anywhere. While the show plays,
Present's press from the keys hurries it as the Skip does, and its name says
what that press will do.

`AssemblyReplay.tsx`, bottom left over the hall (above the dock on a phone),
is the Skip only: "Skip", then "Skip to the end" (which it says from the start
on a device that asks for reduced motion), gone at rest.

## Proof

- **Unit tests** (`__tests__/`):
  - determinism across stepping;
  - settled equals saved (1e-6);
  - chairs only after their round lands;
  - stream spacing;
  - no piece through the glass or wider than its reveal;
  - every piece of the catalogue, set against every wall of the hall at four
    turns, comes to rest within its clip, its last frame in motion within 3 mm
    of where it was placed (`accio-every-piece.test.ts`, with a
    6 ft trestle against the window wall between two windows, and a room
    divider that only being let go lets out of the limit), and one let out of
    it comes down without going into any wall (how far every piece goes
    into any wall, those let out apart from those never let out, and how
    sharply its speed changes coming down, are reported); one stored 2 cm into
    the wall settles there with no jump; a
    piece that stands clear of the limit, or that the limit leaves within
    `REST.scale` of its size, keeps to it all the way, as before;
  - pieces let out of the limit by the window wall (a row of 6 ft trestles end
    to end, a trestle before each arch, a buffet line passing the middle arch,
    two trestles joined before an arch) never pass through one another, in the
    air, while they settle or into one already down, each show watched to its
    own end (`accio.test.ts`); the plan flies no settling tail for a layout with
    none let out, and only for the flights that concern a piece let out where
    one is;
  - no piece through another, in the air or into one already down (240 Hz,
    real poses, two seeds);
  - rounds show the camera their tops;
  - nothing across the lens or set down across its table;
  - the final framing inside the orbit's limits with no chandelier mid-frame;
  - skip, cancel and reduced motion; a save's answer (new ids, another order,
    places as kept) taken as the same layout and drawn under the new ids,
    and the finest nudge still a change (`show.test.ts`, and through the
    director with the layout's real save in `GrandAssembly.test.tsx`);
  - the flag's three modes, and the Skip's states: playing, hurried, fading
    as the room is given back, then gone;
  - the Skip through the director, stepped frame by frame
    (`GrandAssembly.test.tsx`): four times the pace, the second press on the
    final framing, a press as the show comes to rest by pointer or by key, a
    late press swallowed and the Skip then gone, the Assembly on its stage
    only while mounted (and kept on it when an older one leaves late), presses
    on the room, a double-click on Present
    playing the whole show, and a long press that ended the show starting no
    other; a tap let through after a drag on the room, and a cancelled
    press forgotten; a finger held on a landed table during the show, with the
    planner's selection over the same canvas in either order, moving nothing
    and the same hold moving it after the show, and a finger moved 6 px, a
    long swipe, a mouse drag, a finger that goes on moving after the show has
    ended and a pinch starting no selection box, nothing selected and the
    camera's keys free after the frame and after the show, and the same for a
    mouse pressed on the Skip, or on the planner's chrome, and dragged onto
    the room, with the Skip still answering its own press
    (`components/__tests__/SelectionSystem.assembly.test.tsx`); a floor that
    empties under the hold giving the room back; and on a device that asks for
    reduced motion, a request
    made before the device asked let go as placed with nothing played (the
    director's second guard: `recall.ts` makes no request there for an
    opening nobody asked to see play), the whole show for a link or a press
    that asks for it, and the first press on the Skip or the room ending it;
  - Present (`components/editor/__tests__/planner-present.test.ts`, the deck's
    and the View sheet's tests): the Assembly over a furnished drawn hall, the
    tour elsewhere, the reasons, reduced motion (the Assembly offered, a tour
    kept still, the name of a press that ends the show), a stale press, the
    keys hurrying a show under way, each button and the Skip passing a
    press's own time on, and a held Enter taken as one press;
  - recall, including a layout open before the planner's code loaded, the
    first-open rule and the seen list, a show asked for by a link or a press,
    nothing held on a device that asks for reduced motion unless the show was
    asked for, a reload of the open layout that unmounts the planner on its
    way (in development's double mount, and for a layout that opened empty),
    a doubled press, and a press that went down while the show had the room;
  - the channel's byte-exact restore through the real instanced layer and shadows;
  - the planner whose show file cannot be had
    (`components/editor/__tests__/PlannerScene.assembly-code.test.tsx`): the 3D
    hall kept, nothing of the show put in it, the layout let go as placed and
    no later opening held, and the page not reloaded for a file that will not
    load.
- **e2e:** `e2e/grand-assembly.spec.ts` on the real `/plan` route: it plays,
  rests, hands the camera back and writes nothing; Escape; with no flag it
  plays the first time, the Skip hurries it to its end (every state the
  control shows is recorded and read afterwards, so a slow renderer's timing
  cannot decide it) and is then gone, it opens as placed with nothing played,
  and Present replays it; and with reduced motion emulated, a plain link
  opens as placed (no Skip at any moment, and nothing ever shown in place of
  the furniture), a double-click on Present plays the show, the Skip says
  "Skip to the end", is never hurried and ends the show on its first press,
  and a link that names the show plays it as the layout opens.
- **Capture (development only):** `capture-bridge.ts` installs
  `window.__assembly` on the planner lab, driven by
  `scripts/assembly-capture.mjs` (clip, look, measure) with the frame loop
  frozen. Production builds never import it.

Measured on the RTX 4090, 180 seats (198 pieces), 25 October 2026 11:45 GMT
(the clear-air build), with `assembly-capture.mjs --mode measure`. Figures are
wall time per stepped frame, p95 / max. The phone row is the planner's phone
render profile at a phone viewport on the same GPU, not a handset:

| Profile | Show | Same layout at rest |
| --- | --- | --- |
| Desktop 1600×900 @2 | 10.8 / 12.9 ms | 9.6 / 25.2 ms |
| Phone 393×852 @3 | 9.3 / 11.2 ms | 9.2 / 12.8 ms |

The 25.2 ms is one frame of the layout at rest with no Assembly. The PC is
shared: an earlier run that morning measured the show at 13.9 / 16.3 ms
(desktop) and 12.0 / 14.5 ms (phone). The show's own work (publishing,
followers, groups) is at most 0.7 ms p95 of a frame. Its plan, made once at
the start, takes about 0.1 s on this desktop.
