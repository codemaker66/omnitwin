# T-932: the handoff pack keeps the floor's marks, and a printed sheet's code stops naming a guest plan by its id

- Status: in review. Built from 19 to 21 December 2026, as a draft pull request; not merged, not deployed.
- Impact: 3. Effort: 1 day. Dependencies: none.
- Source: three points from the December 2026 review of the Event Day board and the hallkeeper sheet, each read again
  against master `120703d46` before any change. Two are fixed here; the third is a product question, held by a test as
  it stands. An independent review of the branch on 21 December asked for more; its points are answered below. A
  final review the same day found that the words about printed sheets said more than the change does: they now say
  what a sheet printed from the browser still carries, and what no test holds yet.

## What has changed

- **Compiling the pack again keeps what the floor has done.** An identical compile already returned the standing
  pack. A compile that does make a new pack (the event's status, name or room flips changed, other notes were given, a
  new plan was approved, or a stored pack could no longer be read) started every task on the Event Day board at To do,
  with no history. Now, when the new pack takes the place of the layout's own standing pack, each line that asks for
  the same work takes the earlier task's state, the moment it was last changed, and every move made on it: who, from
  what to what, with what note and when. Lines that read alike are paired one to one, in the board's order.
  - The same work: within one approved plan, the line's kind, phase, words, due label, source and the places of its
    pieces. Across two approved plans, also what the line stands on in each frozen sheet: for a set-up line its row
    (each piece's place and turn, the row's notes and names), each of its pieces in the floor plan (model, size, turn,
    its own note) and, for a seated table or a dressing row, every chair set at a table; for the technical and decor
    supplier lines every count, row and piece of the items they cover; for the coordination check every count. A table
    turned round, a chair at it moved, turned or swapped, one table's note changed while the row's notes read the
    same, or one microphone becoming twenty, all start the line again. Where that cannot be shown (a plan frozen
    without a floor plan) the line starts again. A breakdown line (its count and its piece are its words), a
    room-flip line (its words are read from the event's running order, never from the sheet) and the access note's
    line (it quotes its note) stand on their own words alone, across two approved plans as within one.
  - A line that is not the same work starts at To do. Its mark is not deleted: it stays, with its history, on the pack
    it was made on, which no compile deletes, and the new pack's audit row records the earlier pack and how many marks
    were kept and how many were left on it (counts only, never a task's words).
  - Another layout's pack gives none of its marks, even where its lines read the same; the new pack's audit row then
    has no counts.
  - The catering line points at the dietary notes without quoting them, so its mark is never carried: the new pack
    asks catering again. That asks; it cannot show catering read the notes. A line that quotes its note, such as the
    access note, keeps its mark.
  - The earlier tasks are read under a share lock, so a status write still being made is waited for and copied as it
    committed. The copied history carries no idempotency keys: a key answers only for the press made on its own task.
  - `packages/api/src/services/ops-compiler.ts`.
- **A working copy's printed code carries no credential.** A sheet printed before approval named its layout on the
  QR code by the layout's id. For a guest's preview layout that id alone reads the plan and saves over it through the
  public planner, and paper leaves the building. The code now carries a handle: a one-way SHA-256 digest of the id,
  under the service's own prefix, shaped as a version-8 UUID, so the check page, its offline answer and the public
  query read it unchanged. Only the paper check resolves it, by working out each layout's handle inside PostgreSQL.
  The code still answers its one question (is this copy current?), and an open sheet on a phone asks the same link.
  - A sheet whose code cannot be encoded prints no code and no caption, as the browser print already did; it used to
    print a code for the sheet's own address, which names the layout by its id.
  - The downloaded PDF is named `hallkeeper-sheet.pdf`, not after the layout's id.
  - Limits. This takes the id out of the code, the PDF and the downloaded file's name, and out of nothing else. A
    sheet printed from the browser is the page itself, whose address is `/hallkeeper/<layout id>`: a browser that
    prints the page's address in its own header or footer, as desktop browsers do unless the reader turns that off,
    still shows the id on every page, as before this change. The PDF carries no address. A code printed before the
    change carries the id; it is still answered. The id on either paper still opens a guest's preview layout to
    whoever holds it. Nothing recalls printed paper.
  - `packages/api/src/services/sheet-paper-check.ts`, `services/hallkeeper-pdf-v2.ts`,
    `packages/web/src/pages/HallkeeperPage.tsx`; `docs/engineering/paper-version-check.md`.
- **Who may compile and read a handoff pack is held by a test.** No behaviour changes. The rule as it stands, and as
  `docs/engineering/event-client-access.md` writes it: the venue's admin, manager, staff and hallkeeper, and a
  platform admin, compile and read both a pack bound to no event and the event's pack; the layout's owner, whatever
  their role, compiles and reads a pack bound to no event and is refused the event's pack and a compile for the
  event; everyone else is refused: the venue's sales and caterer, every role at another venue, a platform operator,
  and a client or planner who does not own the layout. The test reads each person as the production sign-in bridge
  does, so a role taken away or a move to another venue is refused; each venue has its own layout and event, so an
  event of another venue is refused on its own; refused compiles of a layout never compiled leave no pack and no
  audit row, where the same request from the venue makes both.
  - `packages/api/src/__tests__/ops-handoff-access-postgres.test.ts`, run with the platform PostgreSQL suites.

## Decisions

- Within one approved plan a line's words and places decide whether it is the same work; across two approved plans
  what it stands on in each frozen sheet must also be the same, and a line whose evidence cannot be compared starts
  again. A reset asks the floor again; a wrong carry would say work is done that may not be.
- Which table a chair is set at is not frozen, so every chair set at a table counts for every seated table's line.
- Only the layout's own standing pack gives its marks. A pack of another layout standing for the same event is another
  plan.
- Who may compile and read a pack stays as it is, as the event access note writes it: a layout's owner compiles and
  reads a pack bound to no event, and an event's pack is the venue's. A separate sheet for the event's booker, which
  staff approve first, has since been decided as a later task; it is not in this change.

## Checked

Locally, one test file per command against a migrated disposable PostgreSQL test database, with a longer per-case
time limit than CI's; the full suites, the typecheck and the lint of the merged branch are left to the pull request's
own CI.

- Failing first, on master's code (19 December): the recompile suite failed 3 of its cases (no mark kept, the moved
  line's state, the compile never waiting for a status write); the paper-check unit suite failed 2 and its PostgreSQL
  suite 2 (the served link carried the layout's id).
- Green after merging master on 20 December: the recompile suite 16/16, the paper-check unit suite 30/30 and its
  PostgreSQL suite 8/8, the access suite 17/17, the hallkeeper sheet PDF suite 125/125; the API typecheck and eslint
  on the changed files passed. No suite was skipped.
- Planted faults (20 and 21 December): eighteen one-line changes that bring a defect back, each run against the named
  cases of one suite and then restored. With no carry at all, five recompile cases failed on their assertions and a
  sixth, the identical-compile case, timed out, which is not the fault's doing. With any layout's standing pack
  accepted, the case for another layout's marks failed on its assertion; the case for two compiles at once failed
  waiting for both compiles to queue, not on what it checks; and the identical-compile case timed out again. By
  reading, that case returns the standing pack before the carry, so neither fault reaches it; it also timed out once
  on 20 December, at 10 seconds, with no fault planted. Each of the other sixteen made the named cases fail on their
  assertions.
- The work of 21 December (the catering line; the evidence a line stands on across plans; the supplier lines; the
  code that cannot be encoded; the download name; the concurrent replacement case; the access test's sign-in
  reading, second venue's layout and event, owning planner, platform operator and no-write case) is listed with what
  ran of it in the pull request's text: none of it has run anywhere. It is left to the pull request's CI, which had
  run no workflow on the pull request's pushed head when this was written. Whether the new PostgreSQL cases fit CI's
  limits (10 seconds a case, five minutes for the whole platform PostgreSQL run) is unproven until then; the local
  runs used 60 seconds a case.
- By reading, no case fails when the compile's advisory lock alone is removed: both concurrent cases compile one
  layout twice, and those compiles also wait in turn on the approved sheet's row. That planted fault has not run.
- No print preview of a sheet has been taken: that a browser prints the page's address is read from the code and the
  browsers' default header and footer.
- The last round of 21 December changed words only (this record, the engineering note, the pull request's text and
  two comments) and ran no test, typecheck, lint, build or browser.
- The handle lookup's time was looked at once with `EXPLAIN ANALYZE` on the test database (20 December). Its output
  was not kept, so no figure is given here.

## Open

- A sheet printed from the browser still shows the page's address, which holds the layout's id, wherever the browser
  prints addresses in its own header or footer. Printing from an address that does not hold the id, or sending Print
  to the PDF, closes it; a print preview in each browser then proves it, and this limit comes out of the record and
  the engineering note.
- A separate sheet for the event's booker, which staff approve first: a later task.
- The paper check finds a handle's layout by a scan of the layouts table, working out a handle for every row. The
  public route allows 30 checks a minute per caller. An expression index makes it an index read; that is a migration,
  to add with its plan and timing kept before and after.
- The marks a new pack does not carry stay on the earlier pack, which the Event Day board no longer shows. The count is
  in the audit row, except when the pack that stood was another layout's; nothing on the board or in the compile's
  answer tells the office yet.
- A status press that reaches a task of the earlier pack after the new pack is committed (from a board loaded before
  the recompile, or queued by the page while offline and sent later), or that waited behind the compile, is still
  written to the earlier task, as before this change; the board, which reads the newest pack, does not show it.
  Closing it needs a check of the standing pack under the task's lock and a stale answer to the press.
- A pack's `compiled_at` is the transaction's start, and the board orders packs by it. Two compiles of one event that
  take the compile lock in the reverse of their start order could leave the later pack ordered first. Stamping it
  after the lock, on the database clock, closes that.
- Each new pack copies the completion history it carries, with actor ids and notes. The event's erasure appears to
  reach the copies, as they hang off the event's own packs; that is not yet tested after several recompiles.
- The decor supplier line uses the same comparison as the technical one; only the technical line has its own case.
  The coordination check has none either.
- No case holds the compile's advisory lock on its own. It alone decides two layouts of one event compiled at once;
  a case for that is wanted.
- The technical supplier line's items are found by the matcher master already had, which looks for "av" anywhere in an
  item's category and name and so finds it in "Chiavari". A plan with those chairs already got the technical line;
  since this change, moving or turning one starts that line again. Matching whole words, or the category, closes it.
- Whether a room-flip line should be asked again on a newly approved plan: its words tell the floor to confirm the
  reset against the approved snapshot, and it keeps its mark on those words. No case marks a room flip across two
  approved plans yet.
- The shared type still calls the working copy's link value `configId`, though the service passes the handle through
  it. No product code passes the id; a rename to `handle` would stop a later caller from doing so.
