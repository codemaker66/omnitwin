# T-904: the planner's tape states a length and gives no verdict on fire exits

- Status: done. [#659](https://github.com/codemaker66/omnitwin/pull/659) merged on 16 December 2026 (master a9e57be6a)
  and is live, where its code was read on 19 December 2026 (below).
- Impact and effort: not set. This record was written after the merge.
- Dependencies: T-798.
- Source: the December audit (T-798) and the review of #645, 16 December 2026.

## What changes

The tape turned green at 1.05 m or more, and red with a warning sign below it, and a screen reader heard that a gap was
narrower than an exit route needs. The figure is England's, the venue is in Glasgow, and the product holds no fire risk
assessment. The tape now looks the same at every length, and shows and speaks only the length. The repository's guard
against claims the product cannot support now reads the tape's two files. No migration and no new words on screen.

## Checked

- The new cases fail on the code before and pass on the change. Ten planted faults each fail the case named for them.
- Live, 19 December 2026 at 19:38 UTC, signed out, with nothing written: the old sentence is in none of the code the
  site serves.
- Not tried live: a tape drawn in the planner, because opening the planner writes a draft.

## Open

- The plain line can be hard to see on mid-tone wood. How to show it is the owner's to choose (T-911).
- Four other places speak of a measured gap in a way the owner should rule on: a check in the shared solver that no page
  calls, the ring round a table's walkway, "Doors clear" and "Narrowest aisle" in the room's summary strip, and a layout
  adviser that nothing in production uses.
