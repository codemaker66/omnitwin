#!/usr/bin/env bash
# Audit lab, the When ribbon as two people use it: this lane's shorthand for its steps. Source it after lib.sh.
# What a probe records goes to $LAB_OUT/notes/<step label>.jsonl.
RIBBON_TESTS=src/components/editor/cockpit/__tests__
RIBBON_SOURCES=(
  packages/web/src/components/editor/cockpit/WhenRibbon.tsx
  packages/web/src/components/editor/cockpit/when-ribbon-model.ts
  packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
)
# The branch one commit earlier: the same ribbon before a marker move named its booking.
BEFORE=56369129a5efa0681f0fff34c25172c174296558

# built <kind> <destination from the root> <cases...>: build a temporary test file from the committed one beside it
# and the lab's cases; says so in the table when it cannot be built.
built() {
  local out
  if out=$(cd "$LAB_ROOT" && node .audit-lab/make-probe.mjs "$@" 2>&1); then echo "$out"; return 0; fi
  echo "$out"; lab_note "not built: $2 ($(printf '%s' "$out" | tail -n 1))"; lab_restore; return 1
}

# before_this_commit <label>: for the next step, the ribbon's three source files as they stood one commit earlier.
before_this_commit() {
  if lab_old "$BEFORE" "${RIBBON_SOURCES[@]}"; then return 0; fi
  lab_note "void: $1 (the earlier ribbon could not be taken)"; lab_restore; return 1
}

# scenes <label> [before]: the named scenes, each saying what a person should get.
scenes() {
  built ribbon-top "packages/web/$RIBBON_TESTS/zz-lab-people-scenes.test.tsx" people-venue.txt people-scenes.txt || return 0
  if [ "${2:-}" = before ]; then before_this_commit "$1" || return 0; fi
  lab_step "$1" - packages/web env LAB_NOTES_FILE="$1" timeout -k 15 900 npx vitest run "$RIBBON_TESTS/zz-lab-people-scenes.test.tsx"
}

# evenings <label> <plan> <how many> <seconds at most> [before]: evenings drawn at random, from the same seeds each time.
evenings() {
  built ribbon-top "packages/web/$RIBBON_TESTS/zz-lab-people-evenings.test.tsx" people-venue.txt people-evenings.txt || return 0
  if [ "${5:-}" = before ]; then before_this_commit "$1" || return 0; fi
  lab_step "$1" - packages/web env LAB_NOTES_FILE="$1" LAB_EVENINGS_PLAN="$2" LAB_EVENINGS="$3" LAB_EVENINGS_SECONDS="$4" \
    timeout -k 15 "$(($4 + 240))" npx vitest run "$RIBBON_TESTS/zz-lab-people-evenings.test.tsx"
}

# route_case <label>: the route's PostgreSQL suite, whole, with the lab's case added.
route_case() {
  built route-plus packages/api/src/__tests__/zz-lab-released-option-postgres.test.ts route-released-option.txt || return 0
  lab_step "$1" - packages/api env LAB_NOTES_FILE="$1" timeout -k 15 600 npx vitest run src/__tests__/zz-lab-released-option-postgres.test.ts
}
