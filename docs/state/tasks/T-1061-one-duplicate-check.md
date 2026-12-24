# T-1061: one check for a row that is there already, every rate's own last changes, and a guest's save that may be tried again

- Status: In review, in the pull request that adds this file.
- Impact: 3. Effort: small. Dependencies: none. API only: no migration, no setting, no change to the web app.
- Source: the whole-project reading of 24 December 2026.

## What was wrong

- Six places asked for themselves whether PostgreSQL had refused a row because it is there already, each with its own copy of
  the question. Drizzle wraps the driver's error, so the code stands on the error's cause.
  - Five copies looked in both places and only repeated each other: signing a contract version (`routes/contracts.ts`), a
    room's forward-book check (`routes/forward-book.ts`), a proposal template's name (`routes/proposal-templates.ts`), a
    turnaround rule (`routes/turnaround-rules.ts`), and an account linked to a person on the rota (`services/rota.ts`).
  - One was broken: `services/sheet-snapshot.ts` looked at the outer error only, so it never recognised a refusal, and its unit
    test held that shape. Nobody met it: the submit route holds the layout's row before it makes a version, so two
    submissions come one after another.
- The Pricing desk read the newest 5,000 changes of all rates together and kept five for each. Past 5,000, a rate that had
  not changed lately was shown with no history.
- A guest's layout save that PostgreSQL ended for a deadlock was answered 500. The same save by someone signed in is answered 409
  `RETRY`, "Please try again".

## What changed

- `utils/sql-state.ts` holds the one check, `isUniqueViolation`, and the six places use it. In each of them the row can repeat
  only one thing beside its own new id, so the answer they give is true and no constraint needs to be named.
- `createSnapshot` answers a version already written with `SnapshotConflictError`, for a caller that does not hold the layout.
- The database numbers each rate's own changes and answers the first five. The order, the shape and the venue's own scope
  are as they were, and a record of a kind the desk has no word for still takes no place.
- A guest's save ended for a deadlock or a serialisation failure is answered 409 `RETRY` and nothing of it is kept or
  announced. Every other failure is answered as before.
  - What the visitor then sees, read in the planner's code and not in a browser: the pieces stay on the screen and stay unsaved,
    and a notice says "Couldn't save — Someone else changed this at the same moment. Please try again. Your changes are held in
    this tab until they save: press Retry, or your next change will try again." with a Retry button. A press on Send says that it
    was not sent, because the latest changes did not save. The planner asks about a newer version only for `REVISION_CONFLICT`,
    so never here.
  - What the address may store is spent by such a save, as it is by every save refused after its writing began: the database did
    the work, and a save of 300 KB is earned back in nine seconds.
  - The log line names the code and leaves out the plan's id, because whoever holds that id can edit a guest's plan.

## Held by

Every refusal here is PostgreSQL's own, through Drizzle, on a migrated database.

- `contract-signatures-postgres`, `forward-book-postgres`, `proposal-templates-postgres`, `turnaround-rules-postgres` and
  `rota-postgres`: the cases that were there, and one more for a person on the rota given an account that is taken.
- `configuration-review-loop-postgres`: "tells the second of two callers that write one version of a layout nobody holds that
  another submission was first".
- `pricing-desk-postgres`: "shows each rate its own last five changes, newest first, however often another rate has changed
  since", with 5,001 newer changes to another rate.
- `placed-object-batch-postgres`: "a guest's save that PostgreSQL ends while it waits for a piece", for a real deadlock and for
  a save ended otherwise.
- `utils/sql-state.test.ts`: what is not a refused duplicate.

## Checked

- 24 December, on GitHub's runners (run 51630210270, its part "suites"), joined with the default branch at 3eb6af95ff: the API's
  typecheck, lint of the changed files, and the twelve suites that cover it, 267 cases, all passed and none skipped. The three new cases
  that wait for a lock passed eight times over beside three busy processes.
- The same day, joined with the default branch at 9bb545d3e7 (run 51654595096):
  - Each of the three new cases fails on the code as it was, and for its own reason: a rate with no history at all, a guest
    answered 500, and a second caller told of a failed query instead of an earlier submission.
  - Six faults were put into the new code one at a time, and the cases caught each: the check reading the error alone (nine
    cases in six suites), two changes of one moment in the wrong order, a change the desk has no word for taking a place, one
    numbering for all rates, every failure asking for another try, and a save announced that was not kept.
  - The database gates: 2,610 platform cases, 72 of event access and 49 of the whole API on a seeded database, all passed.
  - `scripts/check.sh` passed: lint, types, and the 1,502 tests that touch the change and need no database.
- Not seen in a browser: the words a guest then reads, which are the planner's own.

## Open

- The planner does not send such a save again by itself: the visitor presses Retry or goes on working.
- "Someone else" can be a guess in rare cases. PostgreSQL says only that two transactions stood in each other's way: the other
  may be the visitor's own second tab or work of the system's own. Signed-in people read the same words.
- Other files that ask the question for themselves are other tasks' work and are as they were.
