#!/usr/bin/env bash
# The sheet's times from the event's doors: chain 3. The typechecks of the API and of the web app that reads the
# types package, eslint on the API's changed files, the API tests that walk the source tree, the repository's tooling
# tests, the web tests of every surface that prints the sheet's times, and the Diary's move rule in its unit cases
# (where a change of a booking's times puts its phases, and a decision's picture of it) with a fault for each part.
set -u
. .audit-lab/lib.sh
WALK='readdirSync|readdir\(|globSync|fast-glob|walkSync|listFiles'
API_WALKERS=$(git grep -l -E "$WALK" -- 'packages/api/src' | grep -E '\.test\.ts$' | grep -v -- '-postgres\.test\.ts$' | sed 's|^packages/api/||' | tr '\n' ' ')
DECISIONS=src/__tests__/decisions.test.ts
lab_note "every step to the faults exits 0 (API tests that walk the source: $(echo $API_WALKERS | wc -w) files)"

lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step api-eslint-changed - packages/api node ./node_modules/eslint/bin/eslint.js src/services/hallkeeper-sheet-v2-data.ts src/services/event-binding.ts src/services/decisions.ts src/services/supplier-arrivals.ts src/services/window-proposals.ts src/services/booking-mutations.ts src/__tests__/hallkeeper-timing-postgres.test.ts src/__tests__/services/hallkeeper-sheet-v2-data.test.ts src/__tests__/decisions.test.ts src/__tests__/decisions-postgres.test.ts src/__tests__/diary-move-reaches-event-postgres.test.ts src/__tests__/window-proposals-postgres.test.ts
if [ -n "$API_WALKERS" ]; then lab_step api-source-walkers - packages/api npx vitest run $API_WALKERS; else lab_note "no API test walks the source"; fi
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
# The web's surfaces: the sheet's time card, the print line and the Day Board's line. Exit 0, all passed.
lab_step web-sheet-surfaces - packages/web npx vitest run src/components/hallkeeper/__tests__/HallkeeperWorkspace.test.tsx src/components/hallkeeper/__tests__/sheet-facts.test.ts src/components/hallkeeper/__tests__/KeepInView.test.tsx src/pages/hallkeeper/lib/__tests__/day-board-sheet.test.ts
# The move rule's and the decisions' unit cases, and the supplier arrivals' rule they share: exit 0, all passed
# (9 new under "where a change of a booking's times puts its phases", the generated edits among them, and 2 under
# "a decision moves the phases").
lab_step move-rule-unit - packages/api npx vitest run --reporter=verbose $DECISIONS src/__tests__/supplier-arrivals-move.test.ts

# ---------------------------------------------------------------------------------------------------------------
# Planted faults on the move rule, each on its unit cases. Each step exits 1 with the cases named failing.
# ---------------------------------------------------------------------------------------------------------------
# 8 failed: "moves none with a change of length" ([10:00, 240] where [10:00, 180]), "leaves the Setup no length"
# ([13:00, 240] where [13:00, 0]), "never lengthens a Setup of an hour or less" (the default moved to 17:30), "does
# not open again a chosen Setup" ([09:45, 90]), "moves by the part both edges share" ([11:00, 240]), "keeps an arrival
# at the start" (the arrival moved to 07:30), the generated edits (rule 2: an edge alone moved a Setup's end) and
# "leaves a set-up where it is when only the booking's start moves" (the set-up moved).
lab_step fault-start-edge-moves-phases phases-shift-by-the-start-edge packages/api npx vitest run $DECISIONS -t "change of a booking.s times|a decision moves the phases"
# 1 failed: "keeps a phase's place on the clock", at its first expect: the Setup at 2026-10-31T20:00 for 60 minutes and
# the supper at 22:00, moved by a week alone.
lab_step fault-move-off-the-clock move-read-off-the-venue-clock packages/api npx vitest run $DECISIONS -t "keeps a phase.s place on the clock"
# 6 failed: "moves none with a change of length" (the Setup at [09:00, 240] after a later start), "leaves the Setup no
# length" (at its end), "never lengthens a Setup of an hour or less" (61 minutes not opened), "does not open again a
# chosen Setup" ([09:00, 90] after the later start), "moves by the part both edges share" ([10:00, 240]) and "opens the
# room's Setup with a new start" (no phase moved).
lab_step fault-setup-not-reopened setup-shifted-not-reopened packages/api npx vitest run $DECISIONS -t "change of a booking.s times|a decision moves the phases"
# 1 failed: "leaves the Setup no length at a new start at its end, and where it stood at one past it" (a length of -60).
lab_step fault-setup-reopened-past-end setup-reopened-past-its-end packages/api npx vitest run $DECISIONS -t "leaves the Setup no length"
# 1 failed: "keeps an arrival at the start, a Setup the office keyed otherwise" (the Setup keyed room-flip given the
# new start; the arrival lasts half an hour, so it stays either way).
lab_step fault-any-phase-reopened any-phase-at-the-start-reopened packages/api npx vitest run $DECISIONS -t "keeps an arrival at the start"
# 1 failed: "leaves a set-up where it is when only the booking's start moves" (the decision's picture moves it: the
# turnaround after breakfast is listed).
lab_step fault-decision-start-edge decision-shifts-by-the-start-edge packages/api npx vitest run $DECISIONS -t "a decision moves the phases"
# 3 failed: "never lengthens a Setup of an hour or less" ([17:30, 150]), "does not open again a chosen Setup" (undone to
# [09:00, 90]) and the generated edits (rule 1: a Setup of an hour or less got longer).
lab_step fault-short-setup-reopened short-setup-reopened packages/api npx vitest run $DECISIONS -t "never lengthens a Setup|does not open again|generated sequences"
