#!/usr/bin/env bash
# The When ribbon stores Doors only where a person set it, and a tap moves nothing: chain 3, the new cases on the
# ribbon as it was pushed before this change (its three source files taken as they were), and how often each side of
# the plan's promise is met.
set -u
. .audit-lab/lib.sh
D=src/components/editor/cockpit/__tests__
CASES=$D/WhenRibbon.test.tsx
MODEL=$D/when-ribbon-model.test.ts
PLAN=$D/when-ribbon-plan.test.ts
SHEET=$D/when-ribbon-sheet-doors.test.ts
COPY=$D/when-ribbon-copy.test.ts
BEFORE=3586a0d9ef4f0c90477af4048569e8b6ad12fb89
SRC=packages/web/src/components/editor/cockpit
OLD="$SRC/WhenRibbon.tsx $SRC/when-ribbon-model.ts $SRC/when-ribbon-copy.ts"

# ---------------------------------------------------------------------------------------------------------------
# The new cases on the ribbon as pushed before this change: each step exits 1 at the line named, unless it says 0.
# ---------------------------------------------------------------------------------------------------------------
# 2 failed (keys, pointer): the save went out at once; moveMock was called, expected not.
lab_old $BEFORE $OLD
lab_step before-live-alone-sends-nothing - packages/web npx vitest run $CASES -t "moving only Live where Doors is only drawn sends nothing"
# 2 failed: the save went out before any line; moveMock was called, expected not.
lab_old $BEFORE $OLD
lab_step before-set-doors-control - packages/web npx vitest run $CASES -t "stores one arrival, from Doors as shown"
# 1 failed: the arrival left behind is saved from the drawn 19:30 at once; moveMock was called, expected not.
lab_old $BEFORE $OLD
lab_step before-left-behind-arrival - packages/web npx vitest run $CASES -t "an arrival its booking has left behind"
# 2 failed (Leave it, Escape): no line asks for Doors; expected one.
lab_old $BEFORE $OLD
lab_step before-leave-it-and-escape - packages/web npx vitest run $CASES -t "puts Live back where it was drawn"
# 2 failed (keys, pointer): no line asks for Doors; expected one.
lab_old $BEFORE $OLD
lab_step before-doors-move-answers - packages/web npx vitest run $CASES -t "moving Doors answers the line"
# 1 failed: no line asks for Doors; expected one.
lab_old $BEFORE $OLD
lab_step before-typed-time-with-the-line - packages/web npx vitest run $CASES -t "a time typed for the booking moves it"
# 1 failed: no line asks for Doors; expected one.
lab_old $BEFORE $OLD
lab_step before-late-read-ends-the-line - packages/web timeout -k 15 300 npx vitest run $CASES -t "a late read that brings a colleague.s arrival ends it"
# 3 failed (an hour later, the other room, the next day): no line asks for Doors; expected one.
lab_old $BEFORE $OLD
lab_step before-colleague-moves-the-booking - packages/web npx vitest run $CASES -t "with the line open, a colleague moves the booking to"
# 1 failed: no button "Set Doors at 19:30" (TestingLibraryElementError).
lab_old $BEFORE $OLD
lab_step before-control-waits-for-the-lock - packages/web npx vitest run $CASES -t "its control waits while a confirmation holds the lock"
# 1 failed: no line asks for Doors; expected one.
lab_old $BEFORE $OLD
lab_step before-ribbon-closing - packages/web npx vitest run $CASES -t "the ribbon closing sends nothing"
# Exits 0 by design: the ribbon before also said the short sentence for a save that would make two phases. Its fault
# in chain 4 (doors-asked-where-setting-it-cannot-be-sent) shows the case failing.
lab_old $BEFORE $OLD
lab_step before-not-sendable-asks-nothing - packages/web npx vitest run $CASES -t "could not be sent whole either"
# 3 failed (0, 1 and 2 px): Doors snapped to 19:30 before the release, expected 19:37.
lab_old $BEFORE $OLD
lab_step before-marker-tap - packages/web npx vitest run $CASES -t "px of travel on a marker off the quarter hour"
# 1 failed: the tap saved the waiting Clear-down nudge; moveMock was called.
lab_old $BEFORE $OLD
lab_step before-tap-with-a-nudge-waiting - packages/web npx vitest run $CASES -t "while a nudge from the keys waits for Enter"
# 2 failed (0 and 2 px): the landing shadow is there, the booking snapped to 18:30.
lab_old $BEFORE $OLD
lab_step before-bar-tap - packages/web npx vitest run $CASES -t "px of travel on a booking off the quarter hour"
# Exits 0 by design: it holds that the threshold neither delays nor offsets a real drag; its two faults in chain 1
# show it failing.
lab_old $BEFORE $OLD
lab_step before-real-drag - packages/web npx vitest run $CASES -t "a real drag goes from where it was pressed"
# 6 failed: ribbonPhaseWrites plans the arrival from the drawn Doors, expected nothing (the untimed, missing,
# Setup's end, cut start, left behind and no-length variants).
lab_old $BEFORE $OLD
lab_step before-model-drawn-doors - packages/web npx vitest run $MODEL -t "moving Live alone where Doors is only drawn plans nothing"
# 4 failed, each with "planRibbonPhases is not a function": these hold the new planner's own answers, which did not
# exist before; their faults in chain 4 show each failing on the change.
lab_old $BEFORE $OLD
lab_step before-model-planner-answers - packages/web npx vitest run $MODEL -t "Live alone writes it from that start|Live alone writes one arrival from Doors as shown|a Doors move sets Doors|a save names only Live as stored"
# 1 failed: planned [update arrival (01) 19:30 +15m] and the like, expected [] for Live alone on a drawn Doors.
lab_old $BEFORE $OLD
lab_step before-plan-expected-writes - packages/web timeout -k 15 900 npx vitest run $PLAN -t "writes exactly the phases whose span the person moved"
# 1 failed: "writes the arrival from 19:30, the event held no start, and Doors did not move", and more.
lab_old $BEFORE $OLD
lab_step before-plan-promise - packages/web timeout -k 15 900 npx vitest run $PLAN -t "never stores a Doors time nobody set"
# 1 failed with "planRibbonPhases is not a function": the line's control did not exist; its fault in chain 4 shows it.
lab_old $BEFORE $OLD
lab_step before-plan-other-side - packages/web timeout -k 15 900 npx vitest run $PLAN -t "plans nothing and names Doors as drawn, often"
# The sheet read through the ribbon before: Tests 4 failed, 3 passed. "never prints the doors at 19:00" at "expected
# '19:00' to be 'the booking's start'"; the untimed arrival the same; the arrival left behind at "expected '19:30' to
# be 'the booking's start'"; the generated evenings list sheets whose doors are a drawn hour (or, should an evening's
# move plan nothing, stop at "planRibbonPhases is not a function"). A plain click, the doors phase read and an
# arrival held at Doors pass: the ribbon before did the same there.
lab_old $BEFORE $OLD
lab_step before-sheet-doors - packages/web timeout -k 15 300 npx vitest run $SHEET
# The copy's cases fail: RIBBON_COPY.doorsSetAt is not a function (the words did not exist).
lab_old $BEFORE $OLD
lab_step before-copy - packages/web npx vitest run $COPY
# The last repairs' cases (the foot's order, sentences beside the line, the keys after an answer): on the ribbon before
# there is no line to open, so each fails where it first looks for it. 6 failed: the foot's order at "expected null
# not to be null"; the unreadable typed time and the failed confirmation the same; the three keyboard answers at the
# missing "Set Doors at 19:30" or "Leave it" button. Their own faults in chain 4 show each rule failing on the change.
lab_old $BEFORE $OLD
lab_step before-last-repairs - packages/web npx vitest run $CASES -t "comes first in the foot|a time typed that cannot be read shows its hint|a confirmation that does not go through says so beside the line|the keys go back to Live.s marker"

# ---------------------------------------------------------------------------------------------------------------
# How often each side of the promise is met, printed into this step's log: exits 0.
# ---------------------------------------------------------------------------------------------------------------
lab_step plan-promise-counts print-the-promise-counts packages/web timeout -k 15 900 npx vitest run $PLAN -t "never stores a Doors time nobody set|plans nothing and names Doors as drawn, often"
