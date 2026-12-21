# T-903: the hallkeeper's sheet takes its hours from the doors

- Status: done. [#648](https://github.com/codemaker66/omnitwin/pull/648) merged on 16 December 2026 (master 481f9f451)
  and is live. Its behaviour was not tried on the live site (below).
- Impact and effort: not set. This record was written after the merge.
- Dependencies: T-798. #618, which stops the When ribbon storing a Doors time nobody set, landed after it on 19 December
  2026 (master 7ac0b6ef4).
- Source: the owner's ruling of 5 December 2026: a booking's start is the start of the hire, set-up included, and the
  sheet's Guests in and Ready by come from the doors.

## What changes

- The sheet's Guests in is the start of the event's arrival phase in that room, when it lies inside the booking. Nothing
  else is read as the doors. Without one, the sheet prints what it printed before.
- A wedding booked from 09:00 to 02:00, with a three-hour changeover and its arrival saved at 13:00, prints Setup from
  09:00, Ready by 13:00 and Guests in 13:00. It printed 06:00, 09:00 and 09:00.
- Changing a booking's start or end in the Diary no longer moves the event's phases, so the doors stay where they were
  saved. A booking moved whole still moves them all.

The rule and its limits are in [the decisions note](../../engineering/decisions.md). No migration.

## Checked

- On PostgreSQL, 23 cases of the sheet's times, with 2,000 generated days around both clock changes for the rule by
  itself. 22 planted faults each fail a case named for them.
- A read-only count on the live database on 16 December 2026, made with the owner's approval, found no approved sheet of
  an upcoming event whose hours would change.
- The merge's Deploy run (49877570668) succeeded, and the API read on 19 December 2026 reported a later commit that
  holds it.
- Not tried live: a sheet with an arrival saved needs a staff sign-in and a write.

## Open

- The Day Board's own doors and countdown, and the Diary card's "Doors in", still count to the booking's start.
- An arrival saved outside the booking's hours is ignored without a word.
