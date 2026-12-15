#!/usr/bin/env bash
# Is the write-cost case steady? Alone, three times in the same database; then with this round's other new cases,
# three times; every one of those must exit 0. Last, the case with the revisions' write asking each stored row
# again whether it holds a note: it must FAIL, and its message gives both block counts.
set -u
. .audit-lab/lib.sh
SUITE=src/__tests__/dietary-retention-postgres.test.ts
COST="touching no more blocks"
NEW="first meet at its saved revisions|blanks it between|allergy statement that waits past|touching no more blocks"
for n in 1 2 3; do
  lab_step "write-cost-alone-$n" - packages/api npx vitest run "$SUITE" -t "$COST"
done
for n in 1 2 3; do
  lab_step "new-cases-$n" - packages/api npx vitest run "$SUITE" -t "$NEW"
done
lab_step write-cost-with-the-write-asking-again revisions-write-checks-the-note-again packages/api npx vitest run "$SUITE" -t "$COST"
