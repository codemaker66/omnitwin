#!/usr/bin/env bash
# Two real browsers in one layout, on the live stack: the repository's own two-browser spec
# (packages/web/e2e/layout-live-coediting.spec.ts), exactly as it is committed, run twice, its measured times
# kept in notes/. The stack: .audit-lab/stack.sh (a database of its own, migrated and seeded; the API in test mode;
# the development server; Chromium); if it cannot start, the chain says why and stops.
set -u
. .audit-lab/lib.sh
. .audit-lab/stack-steps.sh

stack_up_or_stop

# The spec prints its measured times after its first part ("[layout-live] latencies", one "<what>: <n> ms" a line).
spec_times() {
  local label="$1" log="$LAB_OUT/logs/$LAB_CHAIN-$1.log" times="$LAB_OUT/notes/$1-times.txt"
  mkdir -p "$LAB_OUT/notes"
  sed 's/\x1b\[[0-9;]*m//g' "$log" | awk '/\[layout-live\] latencies/ { on = 1; next } on && /: -?[0-9.]+ ms$/ { print; next } on { exit }' > "$times"
  if [ -s "$times" ]; then
    lab_note "$label, measured: $(paste -sd ';' "$times" | sed 's/;/; /g')"
  else
    lab_note "$label: the spec printed no measured times (its two-person part did not reach its end; read logs/$LAB_CHAIN-$label.log)"
  fi
}

lab_note "the committed two-browser spec, first run (one worker, no retries)"
lab_step spec-first-run - . bash .audit-lab/run-browsers.sh spec-first-run e2e/layout-live-coediting.spec.ts
spec_times spec-first-run
lab_note "the same spec again, on the same stack"
lab_step spec-second-run - . bash .audit-lab/run-browsers.sh spec-second-run e2e/layout-live-coediting.spec.ts
spec_times spec-second-run
