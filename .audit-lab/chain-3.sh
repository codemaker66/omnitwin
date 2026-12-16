#!/usr/bin/env bash
# The sheet's doors from the doors phase only: chain 3. The API and web typechecks, each touched package's own lint
# whole (the types package's is in chain 1), the tests that walk the source in the API, the web and the types package,
# the repository's tooling tests, the web tests of every surface that prints the sheet's times, and the Diary's move
# rule in its unit cases with a fault for each part.
set -u
. .audit-lab/lib.sh
WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
API_WALKERS=$(git grep -l -E "$WALK" -- 'packages/api/src' | grep -E '\.test\.ts$' | grep -v -- '-postgres\.test\.ts$' | sed 's|^packages/api/||' | tr '\n' ' ')
WEB_WALKERS=$(git grep -l -E "$WALK" -- 'packages/web/src' | grep -E '\.test\.tsx?$' | sed 's|^packages/web/||' | tr '\n' ' ')
TYPES_WALKERS=$(git grep -l -E "$WALK" -- 'packages/types/src' | grep -E '\.test\.ts$' | sed 's|^packages/types/||' | tr '\n' ' ')
DECISIONS=src/__tests__/decisions.test.ts
lab_note "every step to the faults exits 0 (tests that walk the source: api $(echo $API_WALKERS | wc -w), web $(echo $WEB_WALKERS | wc -w), types $(echo $TYPES_WALKERS | wc -w) files)"

lab_step api-typecheck - . pnpm --filter @omnitwin/api typecheck
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step api-lint-whole - . pnpm --filter @omnitwin/api lint
lab_step web-lint-whole - . pnpm --filter @omnitwin/web lint
if [ -n "$API_WALKERS" ]; then lab_step api-source-walkers - packages/api npx vitest run $API_WALKERS; else lab_note "no API test walks the source"; fi
if [ -n "$WEB_WALKERS" ]; then lab_step web-source-walkers - packages/web npx vitest run $WEB_WALKERS; else lab_note "no web test walks the source"; fi
if [ -n "$TYPES_WALKERS" ]; then lab_step types-source-walkers - packages/types npx vitest run $TYPES_WALKERS; else lab_note "no types test walks the source"; fi
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs
# The web's surfaces: the sheet's time card, the print line and the Day Board's line. Exit 0, all passed.
lab_step web-sheet-surfaces - packages/web npx vitest run src/components/hallkeeper/__tests__/HallkeeperWorkspace.test.tsx src/components/hallkeeper/__tests__/sheet-facts.test.ts src/components/hallkeeper/__tests__/KeepInView.test.tsx src/pages/hallkeeper/lib/__tests__/day-board-sheet.test.ts
# The move rule's and the decisions' unit cases, and the supplier arrivals' rule they share: exit 0, all passed
# (9 under "where a change of a booking's times puts its phases", the generated edits among them, and 2 under "a
# decision moves the phases").
lab_step move-rule-unit - packages/api npx vitest run --reporter=verbose $DECISIONS src/__tests__/supplier-arrivals-move.test.ts

# ---------------------------------------------------------------------------------------------------------------
# Planted faults on the move rule, each on its unit cases. Each step exits 1 with the cases named failing.
# ---------------------------------------------------------------------------------------------------------------
# The hour limit put back: 4 failed. "opens the ribbon's own hour of Setup" (the default stays at 19:00 for 60 where
# [17:30, 150] is expected), "opens again a chosen Setup" (undone, [09:45, 45] where [09:00, 90] is expected), "leaves
# the Setup no length" (undone, [13:00, 0] where [09:00, 240] is expected) and the generated edits (rule 1).
lab_step fault-short-setup-left-behind short-setup-left-behind packages/api npx vitest run $DECISIONS -t "opens the ribbon.s own hour|opens again a chosen Setup|leaves the Setup no length|generated sequences"
# Many failed, the length change among them: "moves none with a change of length" ([10:00, 240] where [10:00, 180]).
lab_step fault-start-edge-moves-phases phases-shift-by-the-start-edge packages/api npx vitest run $DECISIONS -t "change of a booking.s times|a decision moves the phases"
# 1 failed: "keeps a phase's place on the clock", moved by a week alone.
lab_step fault-move-off-the-clock move-read-off-the-venue-clock packages/api npx vitest run $DECISIONS -t "keeps a phase.s place on the clock"
# 7 failed: every case where the Setup opens with a new start, the generated edits and the decision's own.
lab_step fault-setup-not-reopened setup-shifted-not-reopened packages/api npx vitest run $DECISIONS -t "change of a booking.s times|a decision moves the phases"
# 1 failed: "leaves the Setup no length at a new start at its end, and where it stood at one past it" (a length of -60).
lab_step fault-setup-reopened-past-end setup-reopened-past-its-end packages/api npx vitest run $DECISIONS -t "leaves the Setup no length"
# 1 failed: "keeps an arrival at the start, a Setup the office keyed otherwise ..." (the arrival given the new start).
lab_step fault-any-phase-reopened any-phase-at-the-start-reopened packages/api npx vitest run $DECISIONS -t "keeps an arrival at the start"
# 1 failed: "leaves a set-up where it is when only the booking's start moves" (the decision's picture moves it).
lab_step fault-decision-start-edge decision-shifts-by-the-start-edge packages/api npx vitest run $DECISIONS -t "a decision moves the phases"
# A Setup the office keyed otherwise counted as the room's Setup, planted in the types package and built: exit 1,
# 1 failed, "keeps an arrival at the start" (the room-flip given the new start). Built clean again: exit 0.
lab_step fault-setup-any-key setup-matched-whatever-its-key . sh -c "pnpm --filter @omnitwin/types build && cd packages/api && npx vitest run $DECISIONS -t 'keeps an arrival at the start'"
lab_step rebuild-types - . pnpm --filter @omnitwin/types build
lab_step move-rule-after-rebuild - packages/api npx vitest run $DECISIONS -t "keeps an arrival at the start"
