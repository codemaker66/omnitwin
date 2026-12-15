#!/usr/bin/env bash
# Audit lab, the When ribbon: this lane's shorthand for its steps. Source it after lib.sh.
# Every step goes through lab_step, so its outcome lands in the results table and its full output in its own log.
# What a probe records goes to $LAB_OUT/notes/<step label>.jsonl.
RIBBON_TESTS=src/components/editor/cockpit/__tests__
RIBBON_SUITE=$RIBBON_TESTS/WhenRibbon.test.tsx
RIBBON_SOURCE=packages/web/src/components/editor/cockpit/WhenRibbon.tsx
HOOK_SOURCE=packages/web/src/pages/diary/hooks/useCalendar.ts
HOOK_TESTS=src/pages/diary/hooks/__tests__
ROUTE_TESTS=src/__tests__

# ribbon_suite <label> <fault or ->: the committed ribbon suite, whole.
ribbon_suite() {
  lab_step "$1" "$2" packages/web timeout -k 15 900 npx vitest run "$RIBBON_SUITE"
}

# ribbon_suite_as_at <label> <public commit> <path...>: the committed ribbon suite against those source files as
# that commit has them. Says so in the table when the files cannot be taken, and runs nothing then.
ribbon_suite_as_at() {
  local label="$1" commit="$2"; shift 2
  if lab_old "$commit" "$@"; then
    lab_note "for the next step, as at ${commit:0:9}: $*"
    ribbon_suite "$label" -
  else
    lab_note "void: $label (the files could not be taken as at ${commit:0:9})"
    lab_restore
  fi
}

# built <kind> <destination from the root> <cases...>: build a temporary test file from the committed one beside it
# and the lab's cases; says so in the table when it cannot be built.
built() {
  local out
  if out=$(cd "$LAB_ROOT" && node .audit-lab/make-probe.mjs "$@" 2>&1); then echo "$out"; return 0; fi
  echo "$out"; lab_note "not built: $2 ($(printf '%s' "$out" | tail -n 1))"; lab_restore; return 1
}

# ribbon_probe <label> <fault or -> <kind> <name> <cases...>: the lab's own ribbon cases, as one temporary test file.
ribbon_probe() {
  local label="$1" fault="$2" kind="$3" name="$4"; shift 4
  built "$kind" "packages/web/$RIBBON_TESTS/zz-lab-$name.test.tsx" "$@" || return 0
  lab_step "$label" "$fault" packages/web env LAB_NOTES_FILE="$label" timeout -k 15 900 npx vitest run "$RIBBON_TESTS/zz-lab-$name.test.tsx"
}

# hook_probe <label> <fault or ->: the calendar hook's own suite with the lab's cases appended.
hook_probe() {
  built hook-plus "packages/web/$HOOK_TESTS/zz-lab-hook-numbering.test.ts" cases-hook-numbering.txt || return 0
  lab_step "$1" "$2" packages/web env LAB_NOTES_FILE="$1" timeout -k 15 600 npx vitest run "$HOOK_TESTS/zz-lab-hook-numbering.test.ts"
}

# route_probe <label> <fault or ->: the route's PostgreSQL suite, whole, with the lab's case added.
route_probe() {
  built route-plus "packages/api/$ROUTE_TESTS/zz-lab-feed-failure-postgres.test.ts" cases-route-feed-failure.txt || return 0
  lab_step "$1" "$2" packages/api env LAB_NOTES_FILE="$1" timeout -k 15 600 npx vitest run "$ROUTE_TESTS/zz-lab-feed-failure-postgres.test.ts"
}

# slow_machine <label> <fault or -> <seconds>: the committed ribbon suite with every commit made slow and the thread
# kept busy after every change to the page (see probes/slow-machine-setup.tsx).
slow_machine() {
  lab_probe slow-machine-setup.tsx packages/web/zz-lab-slow-machine-setup.tsx
  lab_probe slow-machine.config.ts packages/web/zz-lab-slow-machine.config.ts
  lab_step "$1" "$2" packages/web env LAB_NOTES_FILE="$1" timeout -k 15 "$3" npx vitest run --config zz-lab-slow-machine.config.ts "$RIBBON_SUITE"
}

# under_load <label> <busy loops>: the committed ribbon suite while that many busy loops compete for the processors.
under_load() {
  lab_step "$1" - packages/web bash "$LAB_ROOT/.audit-lab/with-load.sh" "$2" timeout -k 15 900 npx vitest run "$RIBBON_SUITE"
}
