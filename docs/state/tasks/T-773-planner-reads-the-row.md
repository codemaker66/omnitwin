# T-773, release 3: the planner reads each room's stored row

- Status: done. Release 3 merged on 16 December 2026 as 81d8eaaa0 (#544) and is live.
- Impact: 3. Effort: 2 days for the three releases. Dependencies: T-760; releases 1 and 2 are live.
- Source: the release lead's ruling on #506, 28 November 2026. The design, its three releases and the record of the
  first two are in T-773's row in [the older task list](../tasks.md). This file is release 3's record, and holds the
  two follow-ups its review opened, T-814 and T-815.

## What it does

The planner draws every room from its stored outline, the floor the API judges a piece against. The rule, its one
exception and the known limits are in [Room floors](../../engineering/room-floors.md#the-planner-reads-the-row-r3).

## Decisions

- 7 December 2026, the release lead, after the first review: the Grand Hall's scanned walls are drawn only while the
  venue read is not false and the stored row is the recorded hall, the outline migration 0106 wrote, point for point.
  That row is the measured hall rounded up to the centimetre, so taking it for the walls would put the planner's floor
  2.5 mm beyond the walls it draws at each end. Any other row named "Grand Hall" is drawn as stored.
- 8 December 2026, the release lead, ruling A: one predicate, `isRecordedGrandHall`
  (`packages/web/src/data/room-geometries.ts`), decides the recorded Grand Hall for everything the planner keeps for
  it. CI's browser tests had shown why. The model was chosen by the room's name, the walls by the name and the stored
  outline, so a fixture's hall stored from its corner was judged on its row and drawn about the origin: a table on the
  row stood outside the model's west wall and was shown refused. The consequence, accepted with the ruling: editing the
  Grand Hall's outline away from the recorded row makes the planner draw that row as a plain room, with no model,
  because the model is the recorded hall. Production's one Grand Hall holds the recorded row, so nothing changes live.
- 15 December 2026, the release lead: the arrival curtain's picture stays chosen by the room's slug and venue. It is a
  picture of the room, not of its floor, and it shows before the row is read; choosing it by the row would mean waiting
  for the row or swapping the picture as the planner loads, for an edit production does not have. So an edited Grand
  Hall opens from the hall's picture onto the plain drawn room. If the hall's outline is ever really changed, this is
  looked at again with T-815.

## What happened

- 6 December: release 2 went live and census C found production's three shaped rooms holding their records' outlines
  exactly. Release 3 started.
- 7 December: the whole web suite passed, with T-760's pinned figures unchanged. The first review held it on the Grand
  Hall's walls and the tests around them.
- 8 December: the review's points answered. The browser evidence the design asks for (its item 9) passed at 1366 by 641
  and 1920 by 953: each shaped room's floor equalled its stored row, every Lay out saved in full and read back the
  same, and a piece stored outside its room stayed flagged and stored while another was moved and saved. Ruling A
  followed.
- 9 December: ruling A built. Every unit and browser fixture that names a "Grand Hall" and expects the hall stores the
  recorded row. No visual baseline moves: none shows the planner. Five planted faults each failed the tests written for
  them.
- 15 December: master merged in, a week's work. #599 had since moved the modelled hall's test to
  `components/grand-hall/hall-identity.ts`, where the planner's route start reads it before the editor loads, so ruling
  A's predicate moved there with it. The hall's photographs and relief are now fetched early only for the row that is
  drawn with them; a sixth planted fault, that test by name again, fails the tests. The arrival curtain (#592, #613)
  waits for the hall's surfaces only where the hall is drawn, so a room drawn as stored opens on its own frames.
- 15 December: the browser run at 1366 by 641 on the final head passed. With the recorded row the planner drew the
  modelled hall, its views, Walk and its surveyed doors, its click floor was the surveyed one, and a round whose edge
  stood between the two walls was accepted. With the row's east wall moved in by 1 cm it drew none of those, its click
  floor was the row, and the same round was refused and marked. The release lead passed the head, and the whole CI run
  passed, the graphics gate included.
- 16 December: merged as 81d8eaaa0 (#544) and deployed. A read-only check of the live planner passed: at the Grand
  Hall it drew the modelled hall with its views and Walk, the hall's survey photographs loaded, and the live row was
  the recorded outline. The only write was the planner's own draft, answered in the browser. The evidence is in the
  lane's private notes.

## Open

- **T-814, the API's half done in [T-1040](T-1040-a-page-speaks-of-the-readers-own-venue.md): no such outline is saved any
  more. A room stored earlier still is as described here. Refuse a degenerate floor outline, or plan it as no floor.**
  Impact 2, effort 1 day. Found in the first review (WG6); it was there before, and release 3 lets it reach Trades Hall's named rooms. The API accepts
  any outline of three or more points. The planner finds no floor in an area of 0 and takes a centred bow-tie for a
  rectangle, so it plans on the centred rectangle of the bounds while the API judges the row. Done means the API
  refuses such an outline with a clear error, or the planner treats an area of 0 as no floor, with a test for each
  degenerate shape.
- **T-815, in review. Style a room as the Grand Hall only when it is the recorded hall.** Impact 2, effort half a
  day. Found in the first review (WG7). `PlannerScene`'s `roomVariant` gave any room named "Grand Hall" the hall's
  parquet and ornaments. The planner draws the procedural shell only for a room that is not the recorded hall, so that
  shell is now always plain there. A test holds it for an edited row, a second space of that name and another venue's
  hall; on the code before the change it fails for all three.
- The other rooms' captures and surveyed models follow the slug, not the row, so an edited shaped room would show them
  where its record lies. It needs a number of its own.
- T-826, the action log refusing one very large Lay out while the layout itself saves, was found in this release's
  browser evidence and is not caused by it. The December audit (T-798) has it, and closes it with #620.
