#!/usr/bin/env bash
# The public tour answers the keyboard and keeps what a guest typed: chain 2. The web tests that walk the source
# tree; then each new case on the default branch's sources, where it must fail, beside the cases that must still
# pass there; then one planted fault at a time, each of which must fail the case named for it.
set -u
. .audit-lab/lib.sh
BASE=bfea2b412806ba3d741df834127acb4852b9db88
W=packages/web/src/twin
OLD="$W/TravelControls.tsx $W/WalkControls.tsx $W/TwinEnquiryModal.tsx $W/TwinViewerControls.tsx $W/TwinViewer.tsx $W/DollhouseStage.tsx $W/travel-route.ts $W/measure/MeasureLayer.tsx $W/shell/RoomSelector.tsx packages/web/src/lib/use-focus-trap.ts"
T=src/twin/__tests__
TRAVEL=$T/TravelControls.test.tsx
LOOK=$T/WalkControls.test.ts
KEYS=$T/tour-keys.test.ts
FORM=$T/TwinEnquiryModal.test.tsx
RAIL=$T/TwinViewerControls.test.tsx
DOTS=$T/DollhouseStage.test.tsx
ROUTE=$T/travel-route.test.ts
MEASURE=src/twin/measure/__tests__/MeasureLayer.test.tsx
ROOMS=src/twin/shell/__tests__/RoomSelector.test.tsx
LOOP=src/lib/__tests__/use-focus-trap.test.tsx
WALK='readdirSync|readdir\(|import\.meta\.glob|globSync|fast-glob|walkSync|listFiles'
WEB_WALKERS=$(git grep -l -E "$WALK" -- 'packages/web/src' | grep -E '\.test\.tsx?$' | sed 's|^packages/web/||' | tr '\n' ' ')
V="npx vitest run --reporter=verbose"
old() { lab_old "$BASE" $OLD; }

lab_note "the change: exit 0 (web tests that walk the source: $(echo $WEB_WALKERS | wc -w) files)"
if [ -n "$WEB_WALKERS" ]; then lab_step web-source-walkers - packages/web npx vitest run $WEB_WALKERS; else lab_note "no web test walks the source"; fi

lab_note "the default branch's sources: each step below must fail, on every case it names"
old; lab_step old-strafe-direction - packages/web $V "$TRAVEL" -t "walks D and the right arrow"
old; lab_step old-strafe-follows-facing - packages/web $V "$TRAVEL" -t "takes right and left from the way"
old; lab_step old-shortcuts-walk - packages/web $V "$TRAVEL" -t "leaves a key held with"
old; lab_step old-shortcuts-zoom - packages/web $V "$LOOK" -t "leaves plus, minus and the look keys"
old; lab_step old-select-walks - packages/web $V "$TRAVEL" -t "leaves a select its own keys"
old; lab_step old-dialog-walks - packages/web $V "$TRAVEL" -t "does not walk on a press made inside a dialog"
old; lab_step old-used-arrow-walks - packages/web $V "$TRAVEL" -t "does not also walk on an arrow"
old; lab_step old-select-and-dialog-turn - packages/web $V "$LOOK" -t "leaves a select, and anything inside a dialog"
old; lab_step old-used-press-turns - packages/web $V "$LOOK" -t "does not also act on a press"
old; lab_step old-form-keys-reach-the-tour - packages/web $V "$FORM" -t "keeps its key presses from the tour"
old; lab_step old-closes-while-sending - packages/web $V "$FORM" -t "cannot be closed by any route"
old; lab_step old-margin-drag-closes - packages/web $V "$FORM" -t "closes on the dark margin only"
old; lab_step old-draft-not-taken - packages/web $V "$FORM" -t "opens with what the guest typed before"
old; lab_step old-typed-words-lost - packages/web $V "$RAIL" -t "keeps it when the form is put away"
old; lab_step old-after-a-send - packages/web $V "$FORM" -t "takes focus to the outcome"
old; lab_step old-receipt-names-an-edited-address - packages/web $V "$FORM" -t "names the address the enquiry was sent to"
old; lab_step old-guest-count-cut-short - packages/web $V "$FORM" -t "sends the whole number its guest count"
old; lab_step old-escape-in-form-clears-measure - packages/web $V "$MEASURE" -t "pressed in an open dialog"
old; lab_step old-escape-behind-modal-clears-measure - packages/web $V "$MEASURE" -t "while a modal dialog is open"
old; lab_step old-answered-escape-clears-measure - packages/web $V "$MEASURE" -t "another control has already answered"
old; lab_step old-form-escape-over-a-measurement - packages/web $V "$FORM" -t "leaves the measurement made behind it"
old; lab_step old-heading-shift-tab - packages/web $V "$ROOMS" -t "from the heading inside the panel"
old; lab_step old-pick-mid-glide - packages/web $V "$ROUTE" -t "riding on from where it lands"
old; lab_step old-focused-heading-leaves-a-dialog - packages/web $V "$LOOP" -t "keeps Shift.Tab inside from a heading"
old; lab_step old-dot-under-reduced-motion - packages/web $V "$DOTS" -t "holds the current dot still"

lab_note "the default branch's sources: these must still pass there (what stays as it was)"
old; lab_step old-what-stays-walk - packages/web $V "$TRAVEL" -t "walks W and the up arrow|still walks a key held with Shift|aims with the pose|finds nothing when|names the viewpoint|is never set"
old; lab_step old-what-stays-look - packages/web $V "$LOOK" -t "turns, tilts and zooms|still zooms on"
old; lab_step old-what-stays-form - packages/web $V "$FORM" -t "closes on Escape, and on its close button|posts a venue-anchored enquiry|sends a plain guest count as it is typed"
old; lab_step old-what-stays-rail - packages/web $V "$RAIL" -t "starts empty again|opens the in-twin enquiry modal"
old; lab_step old-what-stays-measure - packages/web $V "$MEASURE" -t "cancels the picks first|dismisses from a keyboard-reachable|closes on the second Escape"
old; lab_step old-what-stays-rooms - packages/web $V "$ROOMS" -t "traps the caret while it is open|closes on Escape and returns the caret"
old; lab_step old-what-stays-tab-loop - packages/web $V "$LOOP" -t "wraps Tab and Shift.Tab|leaves Shift.Tab to the browser|leaves native Tab free|excludes closed nested"
old; lab_step old-what-stays-dots - packages/web $V "$DOTS" -t "lets the current dot breathe"

lab_note "each fault must fail the case named for it"
lab_step fault-strafe-reversed strafe-walks-the-wrong-way packages/web $V "$TRAVEL" -t "walks D and the right arrow"
lab_step fault-shortcuts-walk browser-shortcuts-taken-by-the-tour packages/web $V "$TRAVEL" -t "leaves a key held with"
lab_step fault-shortcuts-zoom browser-shortcuts-taken-by-the-tour packages/web $V "$LOOK" -t "leaves plus, minus and the look keys"
lab_step fault-shortcuts-rule browser-shortcuts-taken-by-the-tour packages/web $V "$KEYS" -t "is any key held with"
lab_step fault-select-walks select-keys-taken-by-the-tour packages/web $V "$TRAVEL" -t "leaves a select its own keys"
lab_step fault-dialog-walks dialog-presses-reach-the-tour packages/web $V "$TRAVEL" -t "does not walk on a press made inside a dialog"
lab_step fault-used-arrow-walks used-presses-acted-on-again packages/web $V "$TRAVEL" -t "does not also walk on an arrow"
lab_step fault-used-press-turns used-presses-acted-on-again packages/web $V "$LOOK" -t "does not also act on a press"
lab_step fault-form-keys-reach-the-tour form-keys-travel-on-to-the-tour packages/web $V "$FORM" -t "keeps its key presses from the tour"
lab_step fault-typed-words-lost typed-words-lost-on-close packages/web $V "$RAIL" -t "keeps it when the form is put away"
lab_step fault-closes-while-sending closes-while-a-send-is-on-its-way packages/web $V "$FORM" -t "cannot be closed by any route"
lab_step fault-margin-drag-closes margin-closes-on-a-drag-from-the-panel packages/web $V "$FORM" -t "closes on the dark margin only"
lab_step fault-typed-words-kept-after-a-send typed-words-kept-after-a-send packages/web $V "$RAIL" -t "starts empty again"
lab_step fault-receipt-names-an-edited-address receipt-names-an-address-edited-later packages/web $V "$FORM" -t "names the address the enquiry was sent to"
lab_step fault-guest-count-cut-short guest-count-read-up-to-the-first-letter packages/web $V "$FORM" -t "sends the whole number its guest count"
lab_step fault-focus-left-behind focus-left-behind-after-a-send packages/web $V "$FORM" -t "takes focus to the outcome"
lab_step fault-outcome-region-made-afresh outcome-region-made-with-its-words packages/web $V "$FORM" -t "takes focus to the outcome"
lab_step fault-escape-only-from-inside escape-only-from-inside-the-form packages/web $V "$FORM" -t "takes focus to the outcome"
lab_step fault-measure-escape-in-a-dialog measure-escape-blind-to-dialogs packages/web $V "$MEASURE" -t "pressed in an open dialog"
lab_step fault-measure-under-the-form measure-escape-blind-to-dialogs packages/web $V "$FORM" -t "leaves the measurement made behind it"
lab_step fault-heading-shift-tab heading-shift-tab-leaves-the-panel packages/web $V "$ROOMS" -t "from the heading inside the panel"
lab_step fault-focused-heading-leaves-a-dialog shift-tab-from-a-focused-heading-leaves packages/web $V "$LOOP" -t "keeps Shift.Tab inside from a heading"
lab_step fault-sent-heading-leaves-the-form shift-tab-from-a-focused-heading-leaves packages/web $V "$FORM" -t "takes focus to the outcome"
lab_step fault-ride-from-the-viewpoint-left ride-planned-from-the-viewpoint-left packages/web $V "$ROUTE" -t "riding on from where it lands"
lab_step fault-dot-breathes dot-breathes-under-reduced-motion packages/web $V "$DOTS" -t "holds the current dot still"
