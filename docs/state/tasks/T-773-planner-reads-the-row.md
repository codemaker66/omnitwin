# T-773, release 3: the planner reads each room's stored row

- Status: in-progress. The code, its tests and these records are in #544, in review.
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

## Open

- The release lead's check of ruling A, then one browser run at 1366 by 641 on the final head: the recorded hall with
  its model and controls, and a row edited by 1 cm with none of them, judged on the floor it shows.
- The GPU gate, the merge, and a read-only check of the live planner.
- **T-814, not started. Refuse a degenerate floor outline, or plan it as no floor.** Impact 2, effort 1 day. Found in
  the first review (WG6); it was there before, and release 3 lets it reach Trades Hall's named rooms. The API accepts
  any outline of three or more points. The planner finds no floor in an area of 0 and takes a centred bow-tie for a
  rectangle, so it plans on the centred rectangle of the bounds while the API judges the row. Done means the API
  refuses such an outline with a clear error, or the planner treats an area of 0 as no floor, with a test for each
  degenerate shape.
- **T-815, not started. Style a room as the Grand Hall only when it is the recorded hall.** Impact 2, effort half a
  day. Found in the first review (WG7). `PlannerScene`'s `roomVariant` gives any room named "Grand Hall" the hall's
  parquet and ornaments. Done means it follows `isRecordedGrandHall`, as the model does, with a case for another
  venue's hall and one for an edited row.
- The other rooms' captures and surveyed models follow the slug, not the row, so an edited shaped room would show them
  where its record lies. It needs a number of its own.
- T-826, the action log refusing one very large Lay out while the layout itself saves, was found in this release's
  browser evidence and is not caused by it. The December audit (T-798) has it.
