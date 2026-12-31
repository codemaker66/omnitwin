# T-1084: the race test that did not see the save wait

- Status: In review, in the pull request that adds this file.
- Impact: 2. Effort: small. Dependencies: none. A test only: no change to the product, no migration.
- Source: a red required check on 25 December 2026 (CI run 51750549182, "database gates 3/3"), with nothing wrong in the change it
  was judging.

## What was wrong

- `plan-save-races-postgres.test.ts` stops one of two writers of a plan before each of its statements in turn and lets the other
  run. In "a withdrawal, while the venue's admin saves" the save has to wait at one of those places at least. That morning it was
  seen to wait at none: 1 case of 721.
- The case first submits the plan, over the connections whose statements it is about to count. A submit answers first and writes
  its emails down afterwards. Now and then those late statements fell among the withdrawal's own and were counted as its
  first ones, so "stopped before the fourth" really meant before its second or third, where it holds nothing yet.
- The save and the withdrawal were right every time. Only the counting was not.

## What changed

- In that suite the review steps hand their emails to nobody (`sendEmailAsync`), so nothing is written after an answer. The
  emails themselves are proved elsewhere (`notices-after-a-move-postgres`, `configuration-review-email-failure-postgres`), and
  their rows point at no plan.
- The other cases with a review step, an approval and a submit, lose the same late statements. The two other suites that use
  the helper call nothing that writes after its answer.

## Checked

On GitHub's machines, PostgreSQL 16, with the helper made to say whose statement it had counted and which one it had stopped:

| The two places where the save has to wait, 500 times each | Before | After |
| --- | --- | --- |
| The save was seen to wait at neither, so the case would be red | 9 | 0 |
| Late email statements counted as the withdrawal's own | 398 | 0 |
| "Before the fourth statement" was in truth the fourth | 385 | 500 |
| "Before the fifth statement" was in truth the fifth | 363 | 500 |

(Run 51759677165.)

- A withdrawal has five statements. Stopped before its read, its `begin` or its update of the plan it holds nothing, and the save
  goes past it. Stopped before the line of history or before the `commit` it holds the plan, and the save waited: 20 times of 20
  at each (run 51756179624), then 500 of 500. No statement lets a save past where it should wait.
- The three suites that use the helper pass whole, 56 cases; lint and types are clean.
