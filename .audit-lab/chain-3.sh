#!/usr/bin/env bash
# The When ribbon, its questions on a line at the ribbon's free edge and its foot one row: chain 3, the route's
# PostgreSQL suite and the room-delete suite on the job's own database (both exit 0), the rest of the planted
# faults, each against the cases named for it (each exits 1 as the lane's message says), and three faults in Chromium.
set -u
. .audit-lab/lib.sh
D=src/components/editor/cockpit/__tests__
CASES=$D/WhenRibbon.test.tsx
MODEL=$D/when-ribbon-model.test.ts
PLAN=$D/when-ribbon-plan.test.ts
SHEET=$D/when-ribbon-sheet-doors.test.ts
lab_step postgres-phase-moves - packages/api npx vitest run src/__tests__/event-phase-moves-postgres.test.ts
# The room-delete suite runs only on the request tests' own database, venviewer_lane9_test on 127.0.0.1, which it
# migrates itself; CI makes it on its service, so it is made here on the job's own (its port is the job's).
lab_step create-room-delete-database - . env PGPASSWORD=postgres psql --host=127.0.0.1 --port=55477 --username=postgres --dbname=postgres --no-psqlrc --set=ON_ERROR_STOP=1 --command="CREATE DATABASE venviewer_lane9_test"
lab_step postgres-room-delete-writers - packages/api env VENVIEWER_REQUESTS_TEST_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_lane9_test npx vitest run src/__tests__/room-delete-writers-postgres.test.ts

lab_step fault-live-alone-drawn-doors-component live-alone-stores-drawn-doors packages/web npx vitest run $CASES -t "moving only Live where Doors is only drawn sends nothing"
lab_step fault-live-alone-drawn-doors-left-behind live-alone-stores-drawn-doors packages/web npx vitest run $CASES -t "an arrival its booking has left behind"
lab_step fault-live-alone-drawn-doors-model live-alone-stores-drawn-doors packages/web npx vitest run $MODEL -t "moving Live alone where Doors is only drawn plans nothing"
lab_step fault-live-alone-drawn-doors-plan live-alone-stores-drawn-doors packages/web timeout -k 15 900 npx vitest run $PLAN -t "never stores a Doors time nobody set"
lab_step fault-live-alone-drawn-doors-sheet live-alone-stores-drawn-doors packages/web timeout -k 15 300 npx vitest run $SHEET
lab_step fault-doors-set-ignored-component doors-set-at-the-time-shown-ignored packages/web npx vitest run $CASES -t "stores one arrival, from Doors as shown"
lab_step fault-doors-set-ignored-plan doors-set-at-the-time-shown-ignored packages/web timeout -k 15 900 npx vitest run $PLAN -t "plans nothing and names Doors as drawn, often"
lab_step fault-doors-set-ignored-model doors-set-at-the-time-shown-ignored packages/web npx vitest run $MODEL -t "Live alone writes one arrival from Doors as shown"
lab_step fault-doors-move-not-counted doors-move-not-counted-as-set packages/web npx vitest run $CASES -t "moving Doors answers the line"
lab_step fault-live-refused-everywhere-plan live-alone-refused-everywhere packages/web timeout -k 15 900 npx vitest run $PLAN -t "never stores a Doors time nobody set"
lab_step fault-live-refused-everywhere-component live-alone-refused-everywhere packages/web npx vitest run $CASES -t "moving only Live where the arrival is saved at Doors"
lab_step fault-live-refused-everywhere-model live-alone-refused-everywhere packages/web npx vitest run $MODEL -t "Live alone writes it from that start"

# The ribbon in Chromium with three faults planted (the stage as in chain 4).
. .audit-lab/browser-steps.sh
lab_step browser-setup - . bash .audit-lab/browser-setup.sh
# The arrangement as on the head two pushes back (the questions first in a wrapping foot, the open box as wide as its
# words): exits 1. The confirmed booking fails at all four widths, the strip moving when the line opens; the
# provisional one at least at 1280, 1366 and 1536.
stage
lab_step browser-questions-in-the-foot-as-before questions-in-the-foot-as-before . env RIBBON_STILLS=questions-in-the-foot-as-before bash .audit-lab/browser-run.sh questions-in-the-foot-as-before $SPEC -g "moved with the mouse|provisional booking:"
outcomes questions-in-the-foot-as-before
# The foot wrapping again: exits 1, the foot at rest more than one row at all four widths (at 1920 px the provisional
# booking's).
stage
lab_step browser-foot-wraps-again foot-wraps-again . env RIBBON_STILLS=foot-wraps-again bash .audit-lab/browser-run.sh foot-wraps-again $SPEC -g "the foot is one row"
outcomes foot-wraps-again
# The foot growing to the working mark: exits 1, at all four widths "undo on offer: the strip moved 8 px".
stage
lab_step browser-foot-grows-with-its-work foot-grows-with-its-work . env RIBBON_STILLS=foot-grows-with-its-work bash .audit-lab/browser-run.sh foot-grows-with-its-work $SPEC -g "provisional booking:"
outcomes foot-grows-with-its-work
