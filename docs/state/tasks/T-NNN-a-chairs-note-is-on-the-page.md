# T-NNN: the note on a guest's chair is on the setup sheet's page

- Status: In progress.
- Impact: 5. Effort: small. Dependencies: T-1140 (live). Shared types and the web app: no migration, no setting, no route.
- Source: left open by [T-1140](T-1140-a-note-stands-at-every-line-that-has-it.md), 29 December 2026.

## What was wrong, and what changes

The setup list counts a chair at a table in its table's line ("6ft Round Table with 10 chairs"). A note that the planner wrote on one such chair, for
example "Sesame allergy", therefore stood on the PDF of an approved sheet and nowhere on the page that the hall works from, nor on the page's own print.

- **Above the setup list stands "On chairs at the tables"**: each such note once, with its number and how many chairs have it. It stays there on every page
  of the list, under a search, among what remains, and in every category.
- **The number is the one on the printed sheet**, and stands on the plan at each of the chairs. Pressed there, or found from the list, the chairs that have it
  stand out and the words stand under the plan. On a phone the page turns to the plan for it.
- **The page's own print** has the same list and the same numbers on its plan.
- A note is looked for instead of a line, never beside one.

## Left as it is

- An approved sheet does not say at which table a chair stands. The page does not guess it from the distance: the plan shows it.
- A chair with a line of its own has its note at that line, as before, and is not listed here.
- The notes of tables and of other furniture stand at their lines, without a number on the page's plan.
- A sheet without a saved plan holds no single chairs, and has no such list.
- What an approved sheet holds, its version, its code and its PDF.

## Checks

- Rule: one case in `sheet-brief.test.ts` holds the numbers against the printed sheet's own, a chair with a line of its own among them.
- Page: seven cases in `HallkeeperPage.chair-notes.test.tsx`: where the list stands and stays, the same numbers on the plan and on paper, found on the plan
  from the list, pressed on the plan by touch and by keyboard, a line and a note that give way to each other, and no list where there is nothing to say.
- Browser: the setup sheet's phone story ("opens on the checklist, shows the plan on request…" in `e2e/hallkeeper.spec.ts`) finds a guest's chair on the plan
  from its note. No new case.
- Nineteen mistakes put into the code by hand, one after the other: each turned a case red.
- RUNS-GO-HERE

## Going back

A plain revert of this change alone, at any time. Nobody opens or ticks a real event's sheet on the live site to see it.
