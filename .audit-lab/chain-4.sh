#!/usr/bin/env bash
# The When ribbon stores Doors only where a person set it: chain 4, a planted fault for each rule of the Doors it
# stores, each run against the cases named for it. Every step exits 1.
set -u
. .audit-lab/lib.sh
D=src/components/editor/cockpit/__tests__
CASES=$D/WhenRibbon.test.tsx
MODEL=$D/when-ribbon-model.test.ts
PLAN=$D/when-ribbon-plan.test.ts
SHEET=$D/when-ribbon-sheet-doors.test.ts

# 2 failed: moveMock was called (the arrival from the drawn 19:30 went out).
lab_step fault-live-alone-drawn-doors-component live-alone-stores-drawn-doors packages/web npx vitest run $CASES -t "moving only Live where Doors is only drawn sends nothing"
# 1 failed: the arrival left behind is saved from the drawn 19:30.
lab_step fault-live-alone-drawn-doors-left-behind live-alone-stores-drawn-doors packages/web npx vitest run $CASES -t "an arrival its booking has left behind"
# 6 failed: ribbonPhaseWrites plans the arrival from the drawn Doors.
lab_step fault-live-alone-drawn-doors-model live-alone-stores-drawn-doors packages/web npx vitest run $MODEL -t "moving Live alone where Doors is only drawn plans nothing"
# 1 failed: "writes the arrival from 19:30, the event held no start, and Doors did not move".
lab_step fault-live-alone-drawn-doors-plan live-alone-stores-drawn-doors packages/web timeout -k 15 900 npx vitest run $PLAN -t "never stores a Doors time nobody set"
# 4 failed: the sheet reads 19:00 and 19:30, hours the ribbon only drew, and generated evenings the same.
lab_step fault-live-alone-drawn-doors-sheet live-alone-stores-drawn-doors packages/web timeout -k 15 300 npx vitest run $SHEET
# 2 failed: after "Set Doors at 19:30" nothing went out; moveMock called 0 times, expected 1.
lab_step fault-doors-set-ignored-component doors-set-at-the-time-shown-ignored packages/web npx vitest run $CASES -t "stores one arrival, from Doors as shown"
# 1 failed: with Doors set, the plan still asks for Doors.
lab_step fault-doors-set-ignored-plan doors-set-at-the-time-shown-ignored packages/web timeout -k 15 900 npx vitest run $PLAN -t "plans nothing and names Doors as drawn, often"
# 1 failed: with Doors set, the plan is { writes: [], doorsUnset: ... }.
lab_step fault-doors-set-ignored-model doors-set-at-the-time-shown-ignored packages/web npx vitest run $MODEL -t "Live alone writes one arrival from Doors as shown"
# 2 failed (keys, pointer): the line asks again after the Doors move; expected none.
lab_step fault-doors-move-not-counted doors-move-not-counted-as-set packages/web npx vitest run $CASES -t "moving Doors answers the line"
# 1 failed: keptStart 0, expected at least 1000.
lab_step fault-live-refused-everywhere-plan live-alone-refused-everywhere packages/web timeout -k 15 900 npx vitest run $PLAN -t "never stores a Doors time nobody set"
# 1 failed: Live alone on the arrival saved at Doors sends nothing.
lab_step fault-live-refused-everywhere-component live-alone-refused-everywhere packages/web npx vitest run $CASES -t "moving only Live where the arrival is saved at Doors"
# 1 failed: the plan is { writes: [], doorsUnset: ... } for the arrival saved at Doors.
lab_step fault-live-refused-everywhere-model live-alone-refused-everywhere packages/web npx vitest run $MODEL -t "Live alone writes it from that start"
# 2 failed: no line (its role is undefined, expected alertdialog).
lab_step fault-doors-line-never-shown doors-line-never-shown packages/web npx vitest run $CASES -t "moving only Live where Doors is only drawn sends nothing"
# 2 failed: the spoken line is not the line that asks for Doors.
lab_step fault-doors-line-not-spoken doors-line-not-spoken packages/web npx vitest run $CASES -t "moving only Live where Doors is only drawn sends nothing"
# 2 failed: after "Set Doors at 19:30" nothing went out (the Live asked for was lost).
lab_step fault-control-saves-the-drawn-live doors-control-saves-the-drawn-live packages/web npx vitest run $CASES -t "stores one arrival, from Doors as shown"
# 1 failed (Leave it): the legend still reads Live 19:45, expected the drawn 20:00.
lab_step fault-leave-it-keeps-live leave-it-keeps-the-live-asked packages/web npx vitest run $CASES -t "puts Live back where it was drawn"
# 1 failed (Escape): the line still stands.
lab_step fault-escape-passes-the-line-by escape-passes-the-doors-line-by packages/web npx vitest run $CASES -t "puts Live back where it was drawn"
# 5 failed (the three booking changes, the late read, the typed time): the line still stands.
lab_step fault-line-outlives-its-markers doors-line-outlives-its-markers packages/web timeout -k 15 300 npx vitest run $CASES -t "with the line open, a colleague moves the booking to|a late read that brings a colleague.s arrival ends it|a time typed for the booking moves it"
# 1 failed: "Set Doors at 19:30" stays enabled while the confirmation holds the lock.
lab_step fault-control-free-under-the-lock doors-control-free-under-the-lock packages/web npx vitest run $CASES -t "its control waits while a confirmation holds the lock"
# 1 failed: the refusal's sentence shows beside the line (alertText is "The phases could not be saved.", expected null).
lab_step fault-line-keeps-an-older-sentence doors-line-keeps-an-older-sentence packages/web timeout -k 15 300 npx vitest run $CASES -t "a late read that brings a colleague.s arrival ends it"
# 2 failed: with the line open, the unreadable time's hint and the failed confirmation's sentence do not show.
lab_step fault-line-hides-newer-sentences doors-line-hides-newer-sentences packages/web npx vitest run $CASES -t "a time typed that cannot be read shows its hint|a confirmation that does not go through says so beside the line"
# 1 failed: the foot's first child is the disclosure, not the line.
lab_step fault-foot-questions-last foot-questions-last-and-unwrapped packages/web npx vitest run $CASES -t "comes first in the foot"
# 3 failed (Set Doors, Leave it, Escape on Leave it): the focus is on the bar, expected Live's marker.
lab_step fault-answer-gives-the-keys-to-the-bar doors-answer-gives-the-keys-to-the-bar packages/web npx vitest run $CASES -t "the keys go back to Live.s marker"
# 1 failed: a line asks for Doors where setting it could not be sent either.
lab_step fault-asked-where-not-sendable doors-asked-where-setting-it-cannot-be-sent packages/web npx vitest run $CASES -t "could not be sent whole either"
