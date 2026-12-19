#!/usr/bin/env bash
# The When ribbon, its questions on a line at the ribbon's free edge and its foot one row: chain 1, the ribbon's
# component suite three times over, how often each side of the plan's promise is met, and planted faults, each run
# against the cases named for it (each exits 1 as the lane's message says, but the one that says it exits 0).
set -u
. .audit-lab/lib.sh
D=src/components/editor/cockpit/__tests__
CASES=$D/WhenRibbon.test.tsx
PLAN=$D/when-ribbon-plan.test.ts
KEYS="the keys go back to Live.s marker|goes by what it names"

# Clean, three times over: every step exits 0.
for run in first second third; do
  lab_step ribbon-component-$run-run - packages/web timeout -k 15 900 npx vitest run $CASES
done
# How often each side of the promise is met, printed into this step's log: exits 0.
lab_step plan-promise-counts print-the-promise-counts packages/web timeout -k 15 900 npx vitest run $PLAN -t "never stores a Doors time nobody set|plans nothing and names Doors as drawn, often"

# This change's own rules.
lab_step fault-questions-in-the-foot-as-before questions-in-the-foot-as-before packages/web npx vitest run $CASES -t "stands on a line of its own"
lab_step fault-keys-test-without-the-pointer-kind keys-test-without-the-pointer-kind packages/web npx vitest run $CASES -t "goes by what it names"
lab_step fault-answer-by-the-last-input-alone answer-goes-by-the-planners-last-input packages/web npx vitest run $CASES -t "$KEYS"
lab_step fault-answer-gives-the-keys-to-the-bar doors-answer-gives-the-keys-to-the-bar packages/web npx vitest run $CASES -t "$KEYS"
lab_step fault-line-hears-the-pointer-at-once line-hears-the-pointer-at-once packages/web npx vitest run $CASES -t "first half second"
lab_step fault-answer-gives-up-the-lines-place answer-gives-up-the-lines-place packages/web npx vitest run $CASES -t "keeps its place|place goes half a second|goes by what it names"
lab_step fault-tap-holds-the-place-for-ever tap-holds-the-place-for-ever packages/web npx vitest run $CASES -t "after a tap"
lab_step fault-question-keeps-the-keys-on-the-bar question-keeps-the-keys-on-the-bar packages/web npx vitest run $CASES -t "bar.s question takes them"
lab_step fault-confirm-question-keeps-the-keys-off confirm-question-keeps-the-keys-off packages/web npx vitest run $CASES -t "hands them to"
lab_step fault-doors-line-leaves-the-keys-on-live doors-line-leaves-the-keys-on-live packages/web npx vitest run $CASES -t "one line says what is missing"
lab_step fault-doors-line-spoken-without-its-choices doors-line-spoken-without-its-choices packages/web npx vitest run $CASES -t "one line says what is missing"
lab_step fault-questions-hear-a-held-key questions-hear-a-held-key packages/web npx vitest run $CASES -t "bar.s question takes them"
lab_step fault-escape-passes-the-question-by escape-passes-the-question-by packages/web npx vitest run $CASES -t "bar.s question takes them"
CLIENT=$D/WhenRibbon.client.test.tsx
lab_step fault-proposal-takes-the-keys-on-propose proposal-takes-the-keys-on-propose packages/web npx vitest run $CLIENT -t "question about a proposal takes them"
lab_step fault-question-holds-the-keys-from-anywhere question-holds-the-keys-from-anywhere packages/web npx vitest run $CASES -t "leaves the planner its keys"
lab_step fault-marker-tap-threshold-too-small marker-tap-threshold-too-small packages/web npx vitest run $CASES -t "px of travel on a marker off the quarter hour"
# Exits 0, 2 passed: the pointer's answers keep the arrows the room's under the last-input rule too.
lab_step answer-by-the-pointer-under-the-last-input answer-goes-by-the-planners-last-input packages/web npx vitest run $CASES -t "answered with the pointer"

# The earlier rules, on this head.
lab_step fault-marker-tap-moves-it marker-tap-moves-it packages/web npx vitest run $CASES -t "px of travel on a marker off the quarter hour"
lab_step fault-tap-saves-a-waiting-nudge marker-tap-saves-a-waiting-nudge packages/web npx vitest run $CASES -t "while a nudge from the keys waits for Enter"
lab_step fault-drag-counted-from-the-threshold marker-drag-counted-from-the-threshold packages/web npx vitest run $CASES -t "a real drag goes from where it was pressed|a pointer drag of Doors saves as the keyboard does"
lab_step fault-bar-tap-moves-it bar-tap-moves-it packages/web npx vitest run $CASES -t "px of travel on a booking off the quarter hour"
lab_step fault-bar-still-inside-the-threshold bar-still-inside-the-threshold packages/web npx vitest run $CASES -t "a real drag goes from where it was pressed"
lab_step fault-doors-line-never-shown doors-line-never-shown packages/web npx vitest run $CASES -t "moving only Live where Doors is only drawn sends nothing"
lab_step fault-doors-line-not-spoken doors-line-not-spoken packages/web npx vitest run $CASES -t "moving only Live where Doors is only drawn sends nothing"
lab_step fault-control-saves-the-drawn-live doors-control-saves-the-drawn-live packages/web npx vitest run $CASES -t "stores one arrival, from Doors as shown"
lab_step fault-leave-it-keeps-live leave-it-keeps-the-live-asked packages/web npx vitest run $CASES -t "puts Live back where it was drawn"
# 1 failed, 2 passed: with the keyboard on the page, the marker draft's layer is the only one that answers Escape.
lab_step fault-escape-passes-the-line-by escape-passes-the-doors-line-by packages/web npx vitest run $CASES -t "puts Live back where it was drawn|leaves the planner its keys"
lab_step fault-line-outlives-its-markers doors-line-outlives-its-markers packages/web timeout -k 15 300 npx vitest run $CASES -t "with the line open, a colleague moves the booking to|a late read that brings a colleague.s arrival ends it|a time typed for the booking moves it"
lab_step fault-control-free-under-the-lock doors-control-free-under-the-lock packages/web npx vitest run $CASES -t "its control waits while a confirmation holds the lock"
lab_step fault-line-keeps-an-older-sentence doors-line-keeps-an-older-sentence packages/web timeout -k 15 300 npx vitest run $CASES -t "a late read that brings a colleague.s arrival ends it"
lab_step fault-line-hides-newer-sentences doors-line-hides-newer-sentences packages/web npx vitest run $CASES -t "a time typed that cannot be read shows its hint|a confirmation that does not go through says so beside the line"
lab_step fault-asked-where-not-sendable doors-asked-where-setting-it-cannot-be-sent packages/web npx vitest run $CASES -t "could not be sent whole either"
