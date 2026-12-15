#!/usr/bin/env bash
# What the earlier work built and this change must not have moved: the committed ribbon suite, whole, with one of
# the earlier faults planted at a time. Each is expected to fail the case written for it.
set -u
. .audit-lab/lib.sh
. .audit-lab/steps.sh

ribbon_suite suite-booking-cleanup-after-the-commit booking-cleanup-after-the-commit
ribbon_suite suite-no-activity-line-while-the-question-is-open no-activity-line-while-the-question-is-open
ribbon_suite suite-calendar-not-read-again calendar-not-read-again-while-the-question-is-open
ribbon_suite suite-calendar-read-again-every-half-second calendar-read-again-every-half-second
ribbon_suite suite-phases-of-a-gone-event-read-again phases-of-a-gone-event-read-again
ribbon_suite suite-phases-read-again-every-half-second phases-read-again-every-half-second
ribbon_suite suite-a-new-move-keeps-the-old-question a-new-move-keeps-the-old-question
ribbon_suite suite-booking-found-elsewhere-told-as-not-moved booking-found-elsewhere-told-as-not-moved
ribbon_suite suite-move-it-not-disabled move-it-not-disabled-while-work-is-out
ribbon_suite suite-refused-drop-leaves-the-bar-displaced refused-drop-leaves-the-bar-displaced
ribbon_suite suite-dropped-save-question-still-unknown dropped-save-question-still-counted-unknown
lab_note "the lab's cases on the re-read and the gone event, with the faults they tell apart"
ribbon_probe no-answer-with-the-gone-event-read-again phases-of-a-gone-event-read-again ribbon-inner move-with-no-answer cases-helpers.txt cases-move-with-no-answer.txt cases-reread-and-gone-event.txt
ribbon_probe no-answer-with-no-re-read calendar-not-read-again-while-the-question-is-open ribbon-inner move-with-no-answer cases-helpers.txt cases-move-with-no-answer.txt cases-reread-and-gone-event.txt
