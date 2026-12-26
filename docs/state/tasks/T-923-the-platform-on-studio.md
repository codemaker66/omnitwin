# T-923: the platform on Studio

- Status: in progress.
- Impact: 5. Effort: several weeks, in slices. Each slice takes its own task number, pull request and record file.
- Dependencies: T-817 (the planner's quality-of-life review, whose ledger this task closes), T-924 (goal 23, which
  owns everything that uses a frozen snapshot or an event) and T-687 (the 2D planner's own pull request, which slice
  S8 builds on).
- Source: the founder's direction of 19 December 2026: Trades Hall Studio becomes the planner the platform serves,
  with the platform's back end behind it. The goal is
  [goals/22-the-platform-on-studio.md](../../../goals/22-the-platform-on-studio.md).

## What this task is

An umbrella. It is done when the goal's scorecard prints eight lines as met:

1. every row of the parity table works in the Studio planner on production, or is closed by the founder;
2. every finding of the merged ledger is fixed and checked live, shown not to exist in Studio, taken by a named
   owner, or declined by the founder;
3. the four job scripts pass in CI on the Studio planner inside their budgets;
4. the break-it-on-purpose matrix keeps the work in every scenario;
5. blind first runs finish each job unaided at desk and phone sizes;
6. the reviews of every screen against the product experience brief have no open point, and the founder has seen the
   frames;
7. the production route pass is green on the deployed commit;
8. the log shared with Studio's builder has an entry from both sides for every slice.

Two documents carry the detail: [the bridge contract](../../engineering/studio-bridge.md), at draft 1, and
[the parity table](../../engineering/studio-parity.md).

## Decisions

- 19 December 2026. The line with T-924 is a plan's frozen snapshot. This task owns the plan up to and including
  that snapshot: the planner, the bridge to it, the routes and types a plan is stored, sent, locked and frozen
  through, and every screen inside the planner. T-924 owns everything that uses a snapshot or an event. A desk calls
  this task's routes and never writes a plan itself.
- 19 December 2026. Two tracks. A change that can lose, expose or misreport someone's work gets a failing-first test,
  planted faults, repeats under load and an independent review. Everything else ships in themed batches, with a
  regression test for each behaviour, the normal gates, one browser pass and one independent read.
- 19 December 2026. Guests' names, dietary and access needs may be kept on the server with the plan, under these
  rules: seen only by the plan's owner and that venue's staff; never in a view-only link; removed 30 days after the
  event; erased on request; said plainly before the first save; the privacy page updated first.
- 19 December 2026. All of Studio's venue material, photographs and films included, may be served publicly.
- 19 December 2026. Studio's source comes into this repository as a package. Photographs and films are served from
  hosting and are not committed.
- 19 December 2026. Studio's source is imported unchanged. The changes the bridge needs inside Studio are prepared
  apart and merge only after Studio's builder has agreed them. The platform side and the bridge go ahead.
- 24 December 2026. The new planner keeps live editing together, a plan's history, drawing on the floor, the staff panels
  and Auto fix for blocked doors, which the parity table had proposed to close or had not named. They come after the
  first use of the new planner at the venue; the table says what each still needs.

## What slice S0 found

- **Parity.** 95 things a person does in or from the planner. Studio does 27 of them today, 29 in part and 39 not at
  all. Ten are things only Studio has. Ten were carried by no slice and needed the founder's answer; six of them are now
  kept, by the decision of 24 December, and the table gives a default for each of the other four.
- **Ledger.** The planner review's 308 entries and the 622 planner findings handed over by T-924, with repeats
  counted once, made 845 entries. Of these, 310 were shown not to exist in Studio and upheld by a second reader, 129
  had a named owner, 5 were fixed and live, and 401 were sorted and open. None was untouched. A second, shorter list
  from T-924 joined the ledger the same evening; the scorecard prints the current count.
- **Catalogue.** 47 of 47 entries are equal on both sides, in id, category, width, depth, height and table shape.
- **Contract.** A plan saved by Studio is kept as one typed document, and its rows become a projection written in the
  same transaction. A note on a piece, and from S6 a guest's name, stays outside that document, because words have to
  be able to leave and cannot be taken out of a store that is identified by its content.

## Corrections slice S0 made to the goal's first reading

The goal file now carries each of these.

- Plan codes do not work from end to end. The server makes and resolves them, but no screen shows one, the web
  application never resolves one, and the public read takes only a full id.
- Only a submission for review freezes a snapshot. An organiser's enquiry freezes nothing today.
- The planner's store tells apart three failures, not four. A refused send is held only in the screen that sent it.
- Studio's 2D editor is a build of no commit in this repository. It comes from the 2D planner's branch and holds
  changes that no branch has.
- Studio's room writes an empty note on each new piece and reads none. Only its 2D editor reads or writes notes and
  labels.
- In Studio's 3D room only the Grand Hall reads a stored layout. The Saloon shows three fixed tables, the other rooms
  are bare, and the 2D editor opens and saves six rooms.

## What goal 22 replaces of goal 03

Goal 03 (the planner) has nine slices. Its own file records no state for them, so this reading is from the source.

| Goal 03 slice | State on master | Under goal 22 |
| --- | --- | --- |
| S1 The keystone | Not built as written; parts shipped by other work | Replaced: Studio is the surface |
| S2 The catalogue | Partly built | Split: the picker is Studio's; quantity, storage and seat count stay platform data, for stock and the sheet |
| S3 Formations and precision | Partly built | Replaced: a formation Studio lacks is a row of the parity table |
| S4 Grouping, dressing, 2D and 3D, autosave, history, variants | Partly built | Split: grouping and the two views are Studio's; saving and history are this goal's; comparing variants has no owner |
| S5 Layout Recall | Merged | Replaced as a surface at cut-over |
| S6 Grand Assembly | Merged | Replaced as a surface at cut-over |
| S7 Transformation Assembly | Not built | Not taken: needs the founder's answer |
| S8 Director's Cut | Not built | Not taken: needs the founder's answer |
| S9 Motion lab and interruption suite | Not built; some cases tested singly | Replaced by the break-it-on-purpose matrix |

T-817's unfinished proof work also comes here: whole-job timings, job scripts with budgets in CI, blind first runs,
the failure matrix and the staff session.

## Notes

- 19 December 2026. The run started. Slice S0 read both sides, wrote the contract and the parity table, sorted the
  ledger against Studio and built the scorecard command, which printed none of its eight lines as met. All of S0 was
  reading: apart from some of Studio's own functions, run in Node on made-up plans for the contract, nothing was run.
- 19 December 2026. The parity table was read at Studio's code build `c524d450` and the contract at `84096cc4`. Both
  names are the start of a hash over Studio's code files.

## Open

- Slice S0 is not finished: Studio's builder has not yet reviewed the contract or agreed the reference build. The
  review can start on 23 December 2026.
- That an empty plan opens with no sample table has been read through Studio's source and not seen. The first browser
  check of S1 settles it.
- The questions for the founder are in section 10 of the contract and in the parity table's section on rows that wait.
  Each has a working default.
- Whether the code of Layout Recall and the Grand Assembly is kept or retired is for slice S9.
