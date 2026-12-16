#!/usr/bin/env bash
# The drawer after a change refused because someone else changed the booking since. Six cases, all expected to
# pass on this head: a step to provisional pressed again after a refusal, an option number on a booking confirmed
# elsewhere, two refusals in a row with the board reading again behind the drawer, words typed while the save was on
# its way, words written after a choice kept through the next press, and the words of a step to provisional that met
# a booking confirmed elsewhere left on the screen.
set -u
. .audit-lab/lib.sh
CASES=src/pages/diary/components/__tests__/zz-lab-drawer-after-a-refusal.test.tsx
put() { lab_probe drawer-after-a-refusal.test.tsx "packages/web/$CASES"; }

lab_note "all six expected to pass on this head"
put
lab_step provisional-pressed-again - packages/web npx vitest run --reporter=verbose "$CASES" -t "step to provisional pressed again"
put
lab_step option-on-a-confirmed-booking - packages/web npx vitest run --reporter=verbose "$CASES" -t "confirmed elsewhere while its option"
put
lab_step two-refusals-in-a-row - packages/web npx vitest run --reporter=verbose "$CASES" -t "two refusals in a row"
put
lab_step typed-while-saving - packages/web npx vitest run --reporter=verbose "$CASES" -t "typed while the save"

put
lab_step words-after-a-choice - packages/web npx vitest run --reporter=verbose "$CASES" -t "drops no words written after a choice"
put
lab_step words-of-a-step-that-no-longer-stands - packages/web npx vitest run --reporter=verbose "$CASES" -t "meets a booking confirmed elsewhere"
