# T-998: contract terms begun from an older version are refused, not stored in silence

- Status: In review. Part 1 (the API) was merged on 22 December (#725); this is part 2, the Proposals desk.
- Impact: 4. Effort: half a day for each part. Dependencies: part 2 needs part 1 live, and T-928.
- Source: found while T-928 was read before its push; the same on the default branch.

## What went wrong

Two people have one accepted proposal open, and both see contract version 1. The first saves new payment terms:
version 2. The second, whose panel still shows version 1, saves another change: version 3, begun from version 1's
words. The client's page shows only the latest version and signs only that one, so the client signs terms without the
first person's change, and nobody was told. It is the same when the client signed version 2 in between.

## What part 1 changes

- `POST /proposals/:id/contract` takes an optional `basedOn`: the contract version the terms were begun from, 0 when
  there was none. When a newer version is on record, nothing is stored and the answer is 409
  `NEWER_CONTRACT_VERSION`, with one plain sentence and the newer version's number (`latestVersion`).
- The question is asked under the proposal's own lock, so of two saves of different terms pressed at once one is
  stored and the other refused. A save repeated after a lost answer still gets back the version it made, while that is the
  latest. A version whose stored document no
  longer matches its hash is not shown to staff, so it is not counted: the newest version they are shown is.
- Without `basedOn` a save is stored as before, so the page in use today is not affected.

## What part 2 changes

- The desk's contract form says which version its terms are saved over (`basedOn`, the one shown on the panel). When the
  API answers that a newer version is on record, the words stay in the box, the form says nothing was saved, and the
  contract is read again: the newer version is then named with its own terms to open, and a second press saves over it on
  purpose.
- Someone writing a first version while a colleague prepares one keeps their form open over the colleague's.
- The sentence about a newer version is true whichever of the two came first: "Version N is on record now, and these terms
  were not begun from it, so what it says may be missing from them."

## Checked

- `packages/api/src/__tests__/contract-signatures-postgres.test.ts` holds seven cases for it, on migrated PostgreSQL
  through the route. `packages/types/src/__tests__/contracts.test.ts` holds the field's shape.
- 22 December, on GitHub's runners (run 51042537968), joined with the default branch at 9a6b40d89, the Journeys check's own
  file left out: five of the seven failed on the code before, all passed on this change, and eight times over beside three
  busy processes; 11 planted faults, all caught; the API's and the types' whole suites, the platform gate, typecheck and
  lint passed.
- Part 2: `packages/web/src/components/dashboard/proposals/__tests__/ContractPanel.test.tsx`, "a save over a version this
  page has not read" and "terms begun before a newer version was prepared".
- 22 December, on GitHub's runners (run 51060166613), joined with the default branch at e82dcf47a and with two other finished
  changes: 8 of the file's 21 cases failed on the code before, all 21 passed on this change, and eight times over beside
  three busy processes; 8 planted faults, all caught; the web app's whole suite, typecheck and lint passed.

## Open

- Now that the desk sends `basedOn`, the API must not be rolled back past part 1: the older shape answers 400 to `basedOn`, so no contract
  could be saved from the desk.
- Terms begun from the latest version are stored even when the client has signed it meanwhile, and the person saving is
  not told: `basedOn` says which version was shown, not whether it was signed. On the default branch too.
