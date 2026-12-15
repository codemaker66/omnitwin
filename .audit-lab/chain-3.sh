#!/usr/bin/env bash
# What this change built, each taken away in turn: the committed ribbon suite, whole, with one fault planted, and
# the lab's own cases with the faults they are written to tell apart.
set -u
. .audit-lab/lib.sh
. .audit-lab/steps.sh

lab_note "the committed suite with one fault planted (two of these are not expected to fail: see their notes)"
ribbon_suite suite-phases-cleanup-after-the-commit phases-cleanup-after-the-commit
ribbon_suite suite-calendar-read-again-while-a-read-is-out calendar-read-again-while-a-read-is-out
ribbon_suite suite-no-booking-read-never-closes no-booking-read-never-closes-the-question
ribbon_suite suite-no-booking-read-closes-too-soon no-booking-read-closes-before-the-wide-search-ends
ribbon_suite suite-question-not-read-again-with-no-booking question-not-read-again-while-no-booking-shows
ribbon_suite suite-reads-numbered-by-the-clock reads-numbered-by-the-device-clock
ribbon_suite suite-older-read-tells a-read-begun-before-the-question-tells-it
lab_note "the next two change no outcome the suite can see, by reading: a pass is the expected result"
ribbon_suite suite-read-numbered-as-it-lands read-numbered-as-it-lands
ribbon_suite suite-verdict-without-the-refreshing-dependency verdict-effect-without-the-refreshing-dependency

lab_note "the committed suite against the source as it stood before: first before the wide-search guard, then before this whole change"
ribbon_suite_as_at suite-on-the-ribbon-before-the-wide-search-guard db83b03ef740f2435d0f46a228535c18179e4875 "$RIBBON_SOURCE"
ribbon_suite_as_at suite-on-the-code-before-this-change 73f79815cc740cf21cf1fdbc46b9733dd97c20fa "$RIBBON_SOURCE" "$HOOK_SOURCE"

lab_note "the lab's own cases with a fault planted"
ribbon_probe ranges-with-the-close-too-soon no-booking-read-closes-before-the-wide-search-ends ribbon-inner released-and-ranges cases-helpers.txt cases-released-and-ranges.txt
ribbon_probe ranges-with-the-question-never-closing no-booking-read-never-closes-the-question ribbon-inner released-and-ranges cases-helpers.txt cases-released-and-ranges.txt
ribbon_probe ranges-with-no-re-read-while-no-booking question-not-read-again-while-no-booking-shows ribbon-inner released-and-ranges cases-helpers.txt cases-released-and-ranges.txt
ribbon_probe clock-with-reads-numbered-by-the-clock reads-numbered-by-the-device-clock ribbon-inner device-clock cases-helpers.txt cases-device-clock.txt
ribbon_probe clock-with-the-older-read-telling a-read-begun-before-the-question-tells-it ribbon-inner device-clock cases-helpers.txt cases-device-clock.txt
ribbon_probe no-answer-with-a-read-again-while-one-is-out calendar-read-again-while-a-read-is-out ribbon-inner move-with-no-answer cases-helpers.txt cases-move-with-no-answer.txt cases-reread-and-gone-event.txt
