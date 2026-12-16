#!/usr/bin/env bash
# The When ribbon, the booking a marker move names: chain 2, clean runs of the web half.
set -u
. .audit-lab/lib.sh

lab_step ribbon-component - packages/web timeout -k 15 900 npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx
lab_step ribbon-client - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.client.test.tsx
lab_step ribbon-model - packages/web npx vitest run src/components/editor/cockpit/__tests__/when-ribbon-model.test.ts
lab_step ribbon-phases - packages/web npx vitest run src/components/editor/cockpit/__tests__/when-ribbon-phases.test.ts
lab_step ribbon-plan - packages/web timeout -k 15 900 npx vitest run src/components/editor/cockpit/__tests__/when-ribbon-plan.test.ts
lab_step ribbon-requests - packages/web npx vitest run src/components/editor/cockpit/__tests__/when-ribbon-requests.test.ts
lab_step calendar-hook - packages/web npx vitest run src/pages/diary/hooks/__tests__/useCalendar.test.ts
lab_step cockpit-folder - packages/web timeout -k 15 1500 npx vitest run src/components/editor/cockpit
lab_step diary-folder - packages/web npx vitest run src/pages/diary
lab_step day-board - packages/web npx vitest run src/pages/hallkeeper/__tests__/DayBoard src/pages/hallkeeper/__tests__/day-board
FILES=$(git grep -l -E "readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles" HEAD -- packages/web/src \
  | grep -E "\.test\.tsx?$" | sed 's|^HEAD:packages/web/||' | tr '\n' ' ')
lab_note "web tests that walk the source tree: $(printf '%s' "$FILES" | wc -w) files"
lab_step web-source-walkers - packages/web npx vitest run $FILES
lab_step web-typecheck - . pnpm --filter @omnitwin/web typecheck
lab_step web-eslint-changed - packages/web node --max-old-space-size=4096 ./node_modules/eslint/bin/eslint.js src/components/editor/cockpit/WhenRibbon.tsx src/components/editor/cockpit/when-ribbon-model.ts src/components/editor/cockpit/when-ribbon-phases.ts src/components/editor/cockpit/when-ribbon-copy.ts src/components/editor/cockpit/__tests__/when-ribbon-copy.test.ts src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx src/components/editor/cockpit/__tests__/when-ribbon-model.test.ts src/components/editor/cockpit/__tests__/when-ribbon-phases.test.ts src/components/editor/cockpit/__tests__/when-ribbon-plan.test.ts src/components/editor/cockpit/__tests__/when-ribbon-requests.test.ts src/pages/diary/hooks/__tests__/useCalendar.test.ts

# The tooling tests: exit 0.
lab_step tooling-tests - . node --test .github/scripts/*.test.mjs

# ---------------------------------------------------------------------------
# New cases on the code before (a public commit holding the branch's sources as they were): each step exits 1 on the
# line named.
# ---------------------------------------------------------------------------
# Fails: the keyed phase in a room with no live booking is kept: nothing planned
lab_old 10ba64dcea65e8e6b3c179aa09defccd3c3e24ce packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts packages/web/src/components/editor/cockpit/when-ribbon-copy.ts
lab_step old-option-given-up-plan - packages/web npx vitest run src/components/editor/cockpit/__tests__/when-ribbon-plan.test.ts -t "room the event no longer holds|no live booking left"
# Fails: moveMock not called
lab_old 10ba64dcea65e8e6b3c179aa09defccd3c3e24ce packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts packages/web/src/components/editor/cockpit/when-ribbon-copy.ts
lab_step old-option-given-up-component - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "an arrival left in a room where the event no longer has a live booking"
# Fails: Up, Down, Home, End and the page keys reach the window unclaimed
lab_old 10ba64dcea65e8e6b3c179aa09defccd3c3e24ce packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts packages/web/src/components/editor/cockpit/when-ribbon-copy.ts
lab_step old-keys-and-focus - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "a ribbon control that goes away holding the focus"
# Fails: the kept Enter is never sent: moveBookingMock called once, expected twice
lab_old 10ba64dcea65e8e6b3c179aa09defccd3c3e24ce packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts packages/web/src/components/editor/cockpit/when-ribbon-copy.ts
lab_step old-enter-kept - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "an Enter in the time field while a write is out is kept"
# Fails: the question still names the bar's own move
lab_old 10ba64dcea65e8e6b3c179aa09defccd3c3e24ce packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts packages/web/src/components/editor/cockpit/when-ribbon-copy.ts
lab_step old-enter-under-question - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "puts the typed time in its place"
# Fails: the field is read-only while the move is out
lab_old 10ba64dcea65e8e6b3c179aa09defccd3c3e24ce packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts packages/web/src/components/editor/cockpit/when-ribbon-copy.ts
lab_step old-field-takes-keys - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "the time field keeps the focus, never disabled or read-only"
# Fails: the question stays open
lab_old 10ba64dcea65e8e6b3c179aa09defccd3c3e24ce packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts packages/web/src/components/editor/cockpit/when-ribbon-copy.ts
lab_step old-confirm-closes - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "question closes when a colleague moves its booking"
# Fails: no calendar read follows the failed confirmation
lab_old 10ba64dcea65e8e6b3c179aa09defccd3c3e24ce packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts packages/web/src/components/editor/cockpit/when-ribbon-copy.ts
lab_step old-confirm-told - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "a confirmation that gets no answer is told"
# Fails: no activity line, and the bar's move goes out
lab_old 10ba64dcea65e8e6b3c179aa09defccd3c3e24ce packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts packages/web/src/components/editor/cockpit/when-ribbon-copy.ts
lab_step old-confirm-lock - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "a confirmation holds the one lock"
# Fails: the bar takes a move while the booking is unknown, and no read follows the failed one
lab_old 10ba64dcea65e8e6b3c179aa09defccd3c3e24ce packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts packages/web/src/components/editor/cockpit/when-ribbon-copy.ts
lab_step old-booking-moved-reads-again - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "after a refusal because the booking moved"
# Fails: Enter commits the held hour
lab_old 10ba64dcea65e8e6b3c179aa09defccd3c3e24ce packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts packages/web/src/components/editor/cockpit/when-ribbon-copy.ts
lab_step old-hand-ends-hold - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "taking the bar by hand ends an hour held"
# Fails: the old drag lands on the next press
lab_old 10ba64dcea65e8e6b3c179aa09defccd3c3e24ce packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts packages/web/src/components/editor/cockpit/when-ribbon-copy.ts
lab_step old-lost-pointer - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "a pointer lost without a release"
# Fails: the phases are read under the hold
lab_old 10ba64dcea65e8e6b3c179aa09defccd3c3e24ce packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts packages/web/src/components/editor/cockpit/when-ribbon-copy.ts
lab_step old-timed-read-waits - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "the timed read of phases not known waits"
# Fails: Undo stays under a move that no longer stands
lab_old 10ba64dcea65e8e6b3c179aa09defccd3c3e24ce packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts packages/web/src/components/editor/cockpit/when-ribbon-copy.ts
lab_step old-early-colleague-read - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "read before this planner.s own answer"
# Fails: no read follows the failed one: the phases are not read again
lab_old 10ba64dcea65e8e6b3c179aa09defccd3c3e24ce packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts packages/web/src/components/editor/cockpit/when-ribbon-copy.ts
lab_step old-put-back - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "a colleague puts the booking back"
# Fails: the bar goes to the event's other booking
lab_old 10ba64dcea65e8e6b3c179aa09defccd3c3e24ce packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts packages/web/src/components/editor/cockpit/when-ribbon-copy.ts
lab_step old-beyond-a-week - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "more than a week off"
# Fails: "Confirm this time" is offered again
lab_old 10ba64dcea65e8e6b3c179aa09defccd3c3e24ce packages/web/src/components/editor/cockpit/WhenRibbon.tsx packages/web/src/components/editor/cockpit/when-ribbon-model.ts packages/web/src/components/editor/cockpit/when-ribbon-phases.ts packages/web/src/components/editor/cockpit/when-ribbon-copy.ts
lab_step old-confirmed-until-told - packages/web npx vitest run src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx -t "after an answered confirmation the booking counts as confirmed"

# ---------------------------------------------------------------------------------------------------------------
# The last repair: a refused move's short sentence is tied to no booking, and the room last read is kept with the
# ribbon's own move and Undo. Its cases on the ribbon as it stood before: each step must exit 1.
# ---------------------------------------------------------------------------------------------------------------
CASES=src/components/editor/cockpit/__tests__/WhenRibbon.test.tsx
RIBBON=packages/web/src/components/editor/cockpit/WhenRibbon.tsx
NEAR=87985032e61a94297d114011be88ed2ef63054c8
# 1 failed, at the last expect(alertText()): received null (the sentence went when the bar came to show the other option).
lab_old $NEAR $RIBBON
lab_step repair-before-called-off-move - packages/web npx vitest run $CASES -t "still says so once the bar shows the event.s other option"
# 2 failed (the move and the Undo), each at the waitFor for a further read of the phases.
lab_old $NEAR $RIBBON
lab_step repair-before-room-there-and-back - packages/web npx vitest run $CASES -t "to the other room while this planner.s own"
# The same cases on the repair: exit 0, Tests 3 passed.
lab_step repair-cases - packages/web npx vitest run $CASES -t "still says so once the bar shows the event.s other option|to the other room while this planner.s own"
# The two cases that now hold a rule they only brushed, on the repair: exit 0, Tests 2 passed.
lab_step repair-cases-that-hold-more - packages/web npx vitest run $CASES -t "read before this planner.s own answer|are not said beside the event.s other option"
# One fault for each: every step must exit 1.
# 1 failed, at the last expect(alertText()): received null.
lab_step repair-fault-refusal-tied refused-move-sentence-tied-to-its-booking packages/web npx vitest run $CASES -t "still says so once the bar shows the event.s other option"
# 1 failed: the move's variant, at the waitFor for a further read of the phases.
lab_step repair-fault-move-forgets-the-room own-move-forgets-the-room-read packages/web npx vitest run $CASES -t "to the other room while this planner.s own"
# 1 failed: the Undo's variant, at the same line.
lab_step repair-fault-undo-forgets-the-room own-undo-forgets-the-room-read packages/web npx vitest run $CASES -t "to the other room while this planner.s own"
