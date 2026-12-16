#!/usr/bin/env bash
# The sheet's times from the event's doors: chain 2, the shared rule in the types package. Its cases and the whole
# package's, the typecheck and eslint; the new cases on the default branch's rule; and the rule's planted faults.
set -u
. .audit-lab/lib.sh
DOORS=src/__tests__/sheet-hire-doors.test.ts
OLD=27c17a0b291e02cb71f9b199e312bbb680500f93

# exit 0, Tests 21 passed (21) for the new file; with the sheet's own file beside it, all passed.
lab_step types-doors-cases - packages/types npx vitest run --reporter=verbose $DOORS src/__tests__/sheet-brief.test.ts
# The whole types package: exit 0.
lab_step types-all-tests - packages/types npx vitest run
lab_step types-typecheck - . pnpm --filter @omnitwin/types typecheck
# eslint on the changed files: exit 0, no output.
lab_step types-eslint-changed - packages/types node ./node_modules/eslint/bin/eslint.js src/sheet-brief.ts src/hallkeeper-v2.ts $DOORS
# The cases again in another order: exit 0.
lab_step types-doors-shuffled - packages/types npx vitest run --sequence.shuffle --sequence.seed=20261205 $DOORS

# On the default branch's rule there is no hireDoors: exit 1, every case fails with "hireDoors is not a function".
lab_old $OLD packages/types/src/sheet-brief.ts
lab_step before-rule - packages/types npx vitest run $DOORS

# ---------------------------------------------------------------------------------------------------------------
# Planted faults on the rule. Each step exits 1 with 1 failed (the rest skipped by -t) at the line named.
# ---------------------------------------------------------------------------------------------------------------
# At expect(hireDoors(dinner, [phase("Setup", dinner.startsAt, 60)])).toBeNull(): received doors at 19:00Z.
lab_step fault-ribbon-default ribbon-default-setup-read-as-doors packages/types npx vitest run $DOORS -t "a plain click on the ribbon saved"
# At the two-hour reception's 15-minute Setup: received doors where null is expected.
lab_step fault-ribbon-default-short ribbon-default-setup-read-as-doors packages/types npx vitest run $DOORS -t "the shorter default the ribbon saved"
# The same fault through the generated days: exit 1, 1 failed, at expect(setupEnds, label).toEqual([]) or at the
# doors' expect on the first day with only a ribbon-shaped Setup inside the hire.
lab_step fault-ribbon-default-generated ribbon-default-setup-read-as-doors packages/types npx vitest run $DOORS -t "holds on 2000 days"
# At the hour of Setup from 18:30: received doors at 2026-09-19T19:30:00.000Z where null is expected.
lab_step fault-short-setup-off-start short-setup-read-as-doors-off-the-start packages/types npx vitest run $DOORS -t "a plain click on the ribbon saved"
# The same fault: the crowded day's hour of Setup before its breakfast is read, doors at 08:00 where null is expected.
lab_step fault-short-setup-off-start-crowded short-setup-read-as-doors-off-the-start packages/types npx vitest run $DOORS -t "crowded day.s hour of Setup"
# At the first expect: received 2026-09-19T10:00:00.000Z, the earlier end.
lab_step fault-earliest-setup-end earliest-setup-end-taken packages/types npx vitest run $DOORS -t "the last of two Setup ends"
# At expect(hireDoors(WEDDING, WEDDING_PHASES)).toEqual(...): received null.
lab_step fault-setup-end-not-doors setup-end-never-read-as-doors packages/types npx vitest run $DOORS -t "reads the seed.s wedding as setup from 09:00"
# At the 07:30 entry of the loop: received 2026-09-19T07:30:00.000Z where null is expected.
lab_step fault-arrival-before-hire arrival-before-the-hire-taken-as-doors packages/types npx vitest run $DOORS -t "does not take an arrival before the hire"
# The same fault through the generated days: exit 1, 1 failed, at expect(inHire(guestsMs), label).toBe(true) on the
# first day with an arrival in the day before its hire and none inside it.
lab_step fault-arrival-before-hire-generated arrival-before-the-hire-taken-as-doors packages/types npx vitest run $DOORS -t "holds on 2000 days"
# At the second expect, the Setup that ends at the hire's end: received doors where null is expected.
lab_step fault-doors-at-hire-end doors-at-the-hire-end-taken packages/types npx vitest run $DOORS -t "does not take a Setup that ends before the hire"
# At the 11:30 entry: received 2026-09-19T12:00:00.000Z (the Setup's end).
lab_step fault-setup-outranks-arrival setup-end-outranks-the-arrival packages/types npx vitest run $DOORS -t "which outranks a Setup that ends elsewhere"
# At the 07:59 Load in: received 2026-09-18T07:59:00.000Z where the hire's start is expected.
lab_step fault-window-two-days setup-window-opened-two-days-before packages/types npx vitest run $DOORS -t "opens the setup window at the hire.s start"
# At the renamed arrival: received undefined where 2026-09-19T12:15:00.000Z is expected.
lab_step fault-arrival-by-name arrival-found-by-name-only packages/types npx vitest run $DOORS -t "finds the arrival by its key"
# At the Setup the office keyed room-flip: received doors where null is expected.
lab_step fault-setup-any-key setup-matched-whatever-its-key packages/types npx vitest run $DOORS -t "finds the arrival by its key"
# At the first expect: received 2026-09-19T12:30:00.000Z.
lab_step fault-latest-arrival latest-arrival-taken-as-doors packages/types npx vitest run $DOORS -t "takes the first of two arrivals"
