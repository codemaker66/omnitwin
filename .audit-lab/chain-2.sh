#!/usr/bin/env bash
# The lab's own cases on the candidate as it is, then the committed ribbon suite five times in a row while six busy
# loops compete for the processors and five more with twelve, then twice on a machine made slow and busy, and once
# there with a fault planted (to show that a pass on the slow machine means something).
set -u
. .audit-lab/lib.sh
. .audit-lab/steps.sh

lab_note "the lab's own cases, nothing planted"
ribbon_probe key-in-the-gap - ribbon-top key-in-the-gap cases-key-in-the-gap.txt
ribbon_probe move-with-no-answer - ribbon-inner move-with-no-answer cases-helpers.txt cases-move-with-no-answer.txt cases-reread-and-gone-event.txt
ribbon_probe released-and-ranges - ribbon-inner released-and-ranges cases-helpers.txt cases-released-and-ranges.txt
ribbon_probe device-clock - ribbon-inner device-clock cases-helpers.txt cases-device-clock.txt
ribbon_probe lock-timings - ribbon-real lock-timings cases-lock-timings.txt

lab_note "the committed suite, five runs in a row under load (six busy loops)"
under_load suite-under-load-one 6
under_load suite-under-load-two 6
under_load suite-under-load-three 6
under_load suite-under-load-four 6
under_load suite-under-load-five 6
lab_note "the same, five more runs under heavier load (twelve busy loops)"
under_load suite-under-heavier-load-one 12
under_load suite-under-heavier-load-two 12
under_load suite-under-heavier-load-three 12
under_load suite-under-heavier-load-four 12
under_load suite-under-heavier-load-five 12

lab_note "the committed suite on a slow, busy machine: every commit slow, the thread busy after every change to the page"
slow_machine suite-on-a-slow-machine-one - 900
slow_machine suite-on-a-slow-machine-two - 900
slow_machine suite-on-a-slow-machine-with-the-booking-cleanup-late booking-cleanup-after-the-commit 600
