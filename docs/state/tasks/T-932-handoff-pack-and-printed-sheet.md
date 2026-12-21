# T-932: the handoff pack and the printed sheet give nothing away

- Status: in review. Built from 19 to 21 December 2026, as a draft pull request; not merged, not deployed.
- Impact: 3. Effort: 1 day. Dependencies: none.
- Source: three points from the December 2026 review of the Event Day board and the hallkeeper sheet, each read again
  against master `120703d46` before any change. Two are fixed here; the third is a product question, held by a test as
  it stands.

## What has changed

- **Compiling the pack again keeps what the floor has done.** An identical compile already returned the standing
  pack. A compile that does make a new pack (the event's status, name or room flips changed, other notes were given, a
  new plan was approved, or a stored pack could no longer be read) started every task on the Event Day board at To do,
  with no history. Now, when the new pack takes the place of the layout's own standing pack, each line that asks for
  the same work (its words, its phase and where its pieces stand) takes the earlier task's state, the moment it was
  last changed, and every move made on it: who, from what to what, with what note and when. Lines that read alike are
  paired one to one, in the board's order.
  - A line whose words or places changed starts at To do. Its mark is not deleted: it stays, with its history, on the
    pack it was made on, which no compile deletes, and the new pack's audit row records the earlier pack and how many
    marks were kept and how many were left on it (counts only, never a task's words).
  - Another layout's pack gives none of its marks, even where its lines read the same.
  - The catering line points at the dietary notes without quoting them, so its mark is never carried: catering
    reads the notes again on every new pack. A line that quotes its note, such as the access note, keeps its mark.
  - The earlier tasks are read under a share lock, so a status write still being made is waited for and copied as it
    committed. The copied history carries no idempotency keys: a key answers only for the press made on its own task.
  - `packages/api/src/services/ops-compiler.ts`.
- **A working copy's printed code carries no credential.** A sheet printed before approval named its layout on the
  QR code by the layout's id. For a guest's preview layout that id alone reads the plan and saves over it through the
  public planner, and paper leaves the building. The code now carries a handle: a one-way SHA-256 digest of the id,
  under the service's own prefix, shaped as a version-8 UUID, so the check page, its offline answer and the public
  query read it unchanged. Only the paper check resolves it, by working out each layout's handle inside PostgreSQL.
  The code still answers its one question (is this copy current?), and an open sheet on a phone asks the same link.
  Copies printed before the change carry the id and are still answered.
  - `packages/api/src/services/sheet-paper-check.ts`; `docs/engineering/paper-version-check.md`.
- **Who may compile and read a handoff pack is held by a test.** No behaviour changes. The rule as it stands, and as
  `docs/engineering/event-client-access.md` writes it: the venue's admin, manager, staff and hallkeeper, and a
  platform admin, compile and read both a pack bound to no event and the event's pack; the venue's sales and caterer,
  every role at another venue, and a customer who does not own the layout are refused; the layout's owner compiles and
  reads a pack bound to no event and is refused the event's pack and a compile for the event. A refused compile makes
  no pack.
  - `packages/api/src/__tests__/ops-handoff-access-postgres.test.ts`, added to the platform PostgreSQL suites.

## Decisions

- A line is the same work when its kind, phase, words, due label, source and the places of its pieces are the same.
  Not its place in the pack's order, and not the snapshot it was read from: a newly approved plan that moves nothing
  asks for every line again.
- Only the layout's own standing pack gives its marks. A pack of another layout standing for the same event is another
  plan.
- Whether a layout's owner may compile and read a pack bound to no event is left as it is, as the event access note
  writes it, until the founder decides.

## Checked

Locally, one test file per command against a migrated disposable PostgreSQL test database; the full suites, the
typecheck and lint of the merged branch run in the pull request's own CI.

- Failing first, on master's code: the recompile suite failed 3 of its cases (no mark kept, the moved line's state,
  the compile never waiting for a status write); the paper-check unit suite failed 2 and its PostgreSQL suite 2 (the
  served link carried the layout's id). The two recompile cases added later fail when the carry is removed, which is
  master's behaviour.
- Green after merging master on 20 December: the recompile suite 16/16, the paper-check unit suite 30/30 and its
  PostgreSQL suite 8/8, the new access suite 17/17, the hallkeeper sheet PDF suite 125/125; the API typecheck and
  eslint on the changed files passed. No suite was skipped.
- Planted faults: eighteen one-line changes that bring a defect back, each run against the named suite and then
  restored. Every one made a case fail: eleven in the recompile (no carry, any layout's pack, the line without its
  places, the line with its snapshot, no share lock, no history, the time stamped now, an unmarked line with history
  forgotten, the audit row silent, a line left behind counted as kept, one line given to many tasks), five in the
  paper check (the id printed, the handle not resolved, earlier paper refused, a different digest in the database, a
  handle that depends on how the id is written) and two on the access route (event authority dropped, layout access
  dropped).
- The catering case added on 21 December, after the last local run, has not run locally: the pull request's CI
  runs it.
- The handle lookup measured with `EXPLAIN ANALYZE` on the test database: 5,187 layouts scanned, 34.8 ms, when no
  layout matches.

## Open

- Whether a layout's owner (a client or planner) may compile and read a handoff pack bound to no event, or only the
  venue's floor. The present rule is written down as intended; the recommended default is to keep it until the founder
  decides.
- The paper check finds a handle's layout by a scan of the layouts table: 35 ms over 5,187 layouts on the test
  database when no layout matches (`EXPLAIN ANALYZE`, PostgreSQL 16.6). The public route allows 30 checks a minute per
  caller. An expression index makes it an index read; that is a migration, to add when the table's size asks for it.
- A PDF whose QR code cannot be encoded falls back to the sheet's sign-in link, which carries the layout's id. The
  encoder has not failed in practice; the browser print shows no code in that case, and the PDF could do the same.
- The marks a new pack does not carry stay on the earlier pack, which the Event Day board no longer shows. The count is
  in the audit row; nothing on the board or in the compile's answer tells the office yet.
- Chairs seated round a table are counted on the table's line. A chair moved round a table that stays where it was
  leaves the table's set-up line as it was, so its mark is kept.
- A status press that reaches a task of the earlier pack after the new pack is committed is still written to the
  earlier task, as before this change; the board, which reads the newest pack, does not show it.
