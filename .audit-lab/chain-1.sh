#!/usr/bin/env bash
# The sheet's doors from the doors phase only: chain 1. The shared rule in the types package (its cases, the whole
# package, its typecheck and its own lint), the When ribbon walked to the rule in the web, the cases on the pushed
# head's rule, a fault for each part of the rule, and the repository's own browser cases of the sheet.
set -u
. .audit-lab/lib.sh
DOORS=src/__tests__/sheet-hire-doors.test.ts
RIBBON=src/components/editor/cockpit/__tests__/when-ribbon-sheet-doors.test.ts
HEAD_BEFORE=f8771571b9c8001b5708a72ba2977aeda8959769
export PWTEST_SHARD_WEIGHTS="117:20:37:67:31:49:97:27"

# exit 0: Tests 18 passed for the rule's file, and the sheet's own file beside it all passed.
lab_step types-doors-cases - packages/types npx vitest run --reporter=verbose $DOORS src/__tests__/sheet-brief.test.ts
# The cases again in another order: exit 0.
lab_step types-doors-shuffled - packages/types npx vitest run --sequence.shuffle --sequence.seed=20261216 $DOORS
# The whole types package, its typecheck and its own lint, whole: each exit 0.
lab_step types-all-tests - packages/types npx vitest run
lab_step types-typecheck - . pnpm --filter @omnitwin/types typecheck
lab_step types-lint-whole - . pnpm --filter @omnitwin/types lint

# The rule as the pushed head has it (a Setup's end over an hour read as the doors): exit 1, Tests 4 failed | 14 passed:
# "never reads a Setup's end as the doors" (the seed's wedding, guests in 12:00Z where null is expected), "reads the
# Setup a plain click on the ribbon saved" (the 61-minute Setup read as doors at 19:01Z), "reads the crowded day's
# breakfast as before" (the longer Setup read as doors at 08:00Z) and the generated days.
lab_old $HEAD_BEFORE packages/types/src/sheet-brief.ts
lab_step before-rule-types - packages/types npx vitest run $DOORS

# ---------------------------------------------------------------------------------------------------------------
# Planted faults on the rule. Each step exits 1 with the cases named failing.
# ---------------------------------------------------------------------------------------------------------------
# 5 failed | 13 passed: the Setup-end case, the plain click, the shorter default, the crowded day and the generated days.
lab_step fault-setup-end-types setup-end-read-as-doors packages/types npx vitest run $DOORS
# 2 failed: the 07:30 arrival before the hire, and the generated days (guests in where no arrival is inside the hire).
lab_step fault-arrival-before-hire arrival-before-the-hire-taken-as-doors packages/types npx vitest run $DOORS -t "does not take an arrival before the hire|holds on 2000 days"
# 1 failed: the arrival at the hire's end, taken as doors.
lab_step fault-doors-at-hire-end doors-at-the-hire-end-taken packages/types npx vitest run $DOORS -t "does not take an arrival before the hire"
# 1 failed: the 07:59 Load in, the day before, opens the window where the hire's start is expected.
lab_step fault-window-two-days setup-window-opened-two-days-before packages/types npx vitest run $DOORS -t "opens the setup window at the hire.s start"
# 1 failed: the renamed arrival missed.
lab_step fault-arrival-by-name arrival-found-by-name-only packages/types npx vitest run $DOORS -t "finds the arrival by its key"
# 1 failed: 12:30Z taken where 12:00Z is expected.
lab_step fault-latest-arrival latest-arrival-taken-as-doors packages/types npx vitest run $DOORS -t "takes the first of two arrivals"

# ---------------------------------------------------------------------------------------------------------------
# The When ribbon as master has it, walked to the sheet's rule (the web reads the types package from its build).
# ---------------------------------------------------------------------------------------------------------------
# exit 0: the new file's 3 cases and the ribbon's own model and phase files, all passed.
lab_step web-ribbon-sheet-doors - packages/web npx vitest run --reporter=verbose $RIBBON src/components/editor/cockpit/__tests__/when-ribbon-model.test.ts src/components/editor/cockpit/__tests__/when-ribbon-phases.test.ts
# Where a timed doors phase can come from on that ribbon: an event with no arrival row takes the ribbon's create, so a
# plain click saves its default doors, 19:00, and the rule reads them. exit 0, 1 passed (it holds what is, not a wish).
lab_probe ribbon-default-doors.test.ts packages/web/src/components/editor/cockpit/__tests__/zz-lab-ribbon-default-doors.test.ts
lab_step ribbon-default-doors-probe - packages/web npx vitest run --reporter=verbose src/components/editor/cockpit/__tests__/zz-lab-ribbon-default-doors.test.ts
# The pushed head's rule, built: exit 1, Tests 1 failed | 2 passed, "never prints the doors at 19:00", at the first
# hireDoors expect of the loop: guests in 2026-09-19T18:00:00.000Z where null is expected.
lab_old $HEAD_BEFORE packages/types/src/sheet-brief.ts
lab_step before-rule-web - . sh -c "pnpm --filter @omnitwin/types build && cd packages/web && npx vitest run $RIBBON"
lab_step rebuild-types - . pnpm --filter @omnitwin/types build
# The Setup-end fault, built: exit 1, Tests 2 failed | 1 passed (the click's Setup and the pulled start both read as doors).
lab_step fault-setup-end-web setup-end-read-as-doors . sh -c "pnpm --filter @omnitwin/types build && cd packages/web && npx vitest run $RIBBON"
lab_step rebuild-types-again - . pnpm --filter @omnitwin/types build
# Built clean again: exit 0, 3 passed.
lab_step web-ribbon-after-rebuild - packages/web npx vitest run $RIBBON

# ---------------------------------------------------------------------------------------------------------------
# The repository's own browser cases of the sheet, as its CI shards run them. Each step exits 0.
# ---------------------------------------------------------------------------------------------------------------
told() { while IFS= read -r line; do lab_note "$line"; done < <(head -n 40 "$LAB_OUT/browser/$1/outcomes.txt" | cut -c1-330); }
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
lab_step browser-specs - . bash .audit-lab/browser-run.sh specs e2e/hallkeeper.spec.ts e2e/ops-handoff-print.spec.ts e2e/day-board.spec.ts e2e/living-timetable-slot.spec.ts e2e/event-day-offline.spec.ts
told specs
