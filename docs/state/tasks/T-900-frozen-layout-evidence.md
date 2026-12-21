# T-900: freezing a layout records the room and the planning rules as they are now

- Status: done. [#661](https://github.com/codemaker66/omnitwin/pull/661) merged on 17 December 2026 (master 3586abaa8)
  and is live. Its behaviour was not tried on the live site (below).
- Impact and effort: not set. This record was written after the merge.
- Dependencies: T-798.
- Source: the second reading round of the December audit (T-798), 16 December 2026.

## What changes

Staff freeze a layout for a phase of an event, and the hallkeeper and the venue's checks then go by that copy. Freezing
a layout nobody had edited reused its earlier evidence whatever had changed since, so a phase frozen after the room's
outline was corrected recorded the old walls as current.

- Earlier evidence is reused only while nothing it states has changed: the room, the planning rules, the validator, the
  layout's special instructions and who made the layout. Phases already frozen stay as they were.
- The room recorded is the room as it is when the freeze commits. A room that is gone is refused.
- A freeze after a person's erasure no longer copies the erased words of the layout's special instructions.

The first freeze after a room was corrected is checked against the corrected walls, so it can show a failure that the
old run did not. No migration and no new words on screen.

## Checked

- On PostgreSQL through the real routes, 45 cases: 15 fail on the code before, and all pass on the change. Twelve
  planted faults each fail the case named for them.
- The merge's Deploy run (50084190074) succeeded, and the API read on 19 December 2026 reported a later commit that
  holds it.
- Not tried live: freezing a layout needs a staff sign-in and a write.

## Open

- T-912: other free text in earlier evidence is still carried forward, so a person's erasure does not yet reach it.
- T-913: a new validator version would refuse every freeze of a layout that has evidence, until stored runs are read at
  the version they were recorded with.
- T-914: the planner says "Try again in a moment" of a room that is gone, which is not true of a lasting refusal.
