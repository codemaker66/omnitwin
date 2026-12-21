# T-949: event-day text the database cannot store is refused on the way in

- Status: built on branch `claude/g23-floor-work-kept`, with T-930, brought up to date with master (3216a3f3f); to be
  opened as a draft pull request with T-930, whose CI runs the full suites, typecheck and lint.
- Impact: 2. Effort: half a day. Dependencies: T-930 (the board's line for queued work refused for good).
- Source: noted while T-803 was built: an event-day issue whose title or detail holds a NUL character was read in the
  code as passing validation, being refused by PostgreSQL and being sent again for ever from the tablet's queue. It
  had not been run; it is reproduced below.

## Reproduced

On 20 December 2026, on a disposable local PostgreSQL database, through the real issue route and the migrations of
this branch, with the input schemas as they stood before this change:

- an issue whose title or detail held a NUL character passed validation and failed at the insert (PostgreSQL's text
  cannot hold a NUL); the API answered 500, which the event-day board takes as worth trying again, so a report queued
  with it was sent at every sync, for ever;
- an issue whose detail ended in half of an emoji was not refused: it was logged with the half replaced by the
  replacement character (U+FFFD), so the words stored were not the words written;
- an issue with a whole emoji was logged as written.

With the schemas of this change the first three are refused with 400 and nothing is stored, and the whole emoji is
still logged. The reproduction ran against a disposable local database only and is not part of the suite.

## What has changed

- `packages/types/src/event-day-ops.ts`: an issue's title, detail and escalation note, new or changed, and a task
  status's note, refuse a NUL character and half of a surrogate pair (an emoji cut in two) as an invalid format, with
  a 400. The check is `unstorableCharacter`, exported beside the schemas. It refuses as a format, not as a custom
  rule, because the event-day board reads a custom refusal of a detail or a note as the wording rule of an API from
  before staff's own words (T-803) and keeps the change waiting for one that takes them.
- Event-day board: a change already queued with such text is never sent again. It is set aside on the device and
  named in one line ("holds a character that cannot be stored"), with Copy, which gives its words without the NUL
  characters, and Discard.

## Decisions

- The same check exists for the action log in `action-log-batch.ts` (`unstorableText`), private to that file, which
  belongs to T-923's plan records and is not changed here. The event-day check is its own export; the action log can
  import it later.
- What is read back (the issue and board schemas) is unchanged: stored text cannot hold these characters.

## Checked

- The reproduction above, before and after the change.
- The input schemas' new cases (`event-day-storable-text.test.ts`, 15 cases) and the existing event-day schema cases
  (14) passed locally on the branch; the board's two cases for a queued change holding such text failed on the code
  before the change and pass with it.
- The API's event-day suite did not finish locally; CI runs it. Planted faults for this change are listed in the pull
  request and have not been run yet.

## Open

- Nothing in this slice.
