# T-1127: an erasure also covers a layout or an event linked while it runs

- Status: Done, in #859. Live since 28 December 2026, 18:13 UTC.
- Impact: 4. Effort: small. Dependencies: none. No migration, no setting and no new route.
- Source: the reading of the whole code from 24 to 26 December 2026.

## What changes

An erasure reads what belongs to a person, takes its locks, and then looks again at what may have been written in between. That second look had bookings,
enquiries, deals, proposals and layouts made under their account in it. It now has the links between events and layouts in it too: when a layout was linked to one of
the person's events meanwhile, or the layout of one of their enquiries or proposals to another event, the erasure changes nothing and answers `RETRY`, as it
does for a booking. Tried again, it covers both. The nightly pass for records past their time uses the same code, and tries again the next night.

The operator's note says so too (`docs/operations/erasure-requests.md`).

## Left as it is, and known

- The frozen copies of a layout that stand beside a phase stay on that note's list of what is done by hand. A layout that stands on an event only through a
  phase, with no link, is not followed, as before: it is on the list now.
- A link that waits for the erasure is written after it. What it leads to is read by hand, and the note says so.

## Checks

- 2 new cases on PostgreSQL, one for each direction, through the routes that staff use. Both are red without the change. The whole file is green (65), and so
  are its two neighbours (21 and 102).
- Two readers before it went live: one who had not seen it, and the release lead. Every other test: the pull request's own run on hosted machines.
