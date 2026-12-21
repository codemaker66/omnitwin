#!/usr/bin/env bash
# The reply alarm's test file under the same load, the default branch's file thirty times and the changed file thirty
# times, each run one after another; then the web package's lint. Exits 0 for each step whose runs all passed; the
# default branch's file under load may fail some runs, and the count says how many.
set -u
. .audit-lab/lib.sh
ALARM_LOCAL=src/components/dashboard/enquiries/__tests__/use-reply-alarm.test.ts
FIRST_CASE="not when it was just read"
mkdir -p "$LAB_OUT/notes"

lab_note "reply alarm, the default branch's file, thirty runs one after another beside the load: how many failed, and the time per run"
lab_step reply-alarm-before-thirty-under-load - . env AT_BASE=1 bash .audit-lab/with-load.sh bash .audit-lab/repeat-file.sh reply-alarm-before-load "$ALARM_LOCAL" 30 "$FIRST_CASE"
lab_note "result: $(cat "$LAB_OUT/notes/reply-alarm-before-load/summary.txt" 2>/dev/null | tr '\n' ';')"

lab_note "reply alarm, the changed file, thirty runs one after another beside the same load: must exit 0, 30 of 30"
lab_step reply-alarm-after-thirty-under-load - . bash .audit-lab/with-load.sh bash .audit-lab/repeat-file.sh reply-alarm-after-load "$ALARM_LOCAL" 30 "$FIRST_CASE"
lab_note "result: $(cat "$LAB_OUT/notes/reply-alarm-after-load/summary.txt" 2>/dev/null | tr '\n' ';')"

lab_note "the test files' lint, then the web package's lint: must exit 0"
lab_step web-lint-test-files - packages/web node --max-old-space-size=8192 ./node_modules/eslint/bin/eslint.js "$ALARM_LOCAL" src/lib/__tests__/native-cpu-kernel-direct.test.ts
lab_step web-lint - . pnpm --filter @omnitwin/web lint
