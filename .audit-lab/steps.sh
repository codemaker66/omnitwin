#!/usr/bin/env bash
# Audit lab, the When ribbon as two people use it: this lane's shorthand for its steps. Source it after lib.sh.
# What a probe records goes to $LAB_OUT/notes/<step label>.jsonl.
RIBBON_TESTS=src/components/editor/cockpit/__tests__
RIBBON_SOURCES=(
  packages/web/src/components/editor/cockpit/WhenRibbon.tsx
  packages/web/src/components/editor/cockpit/when-ribbon-model.ts
  packages/web/src/components/editor/cockpit/when-ribbon-phases.ts
)
# Two public commits that hold the ribbon as it stood before: the nearer one, for the scenes, from just before the
# sentence that a change was not recorded was made to stay; the further one, for the evenings, from when a sentence
# about a booking could outlive what it said.
BEFORE_NEAR=87985032e61a94297d114011be88ed2ef63054c8
BEFORE_FAR=eca19fd8caee0837fe1c69e289da89ab7f9f88a1

# built <kind> <destination from the root> <cases...>: build a temporary test file from the committed one beside it
# and the lab's cases; says so in the table when it cannot be built.
built() {
  local out
  if out=$(cd "$LAB_ROOT" && node .audit-lab/make-probe.mjs "$@" 2>&1); then echo "$out"; return 0; fi
  echo "$out"; lab_note "not built: $2 ($(printf '%s' "$out" | tail -n 1))"; lab_restore; return 1
}

# as_it_was <label> <public commit>: for the next step, the ribbon's three source files as that commit has them.
as_it_was() {
  if lab_old "$2" "${RIBBON_SOURCES[@]}"; then return 0; fi
  lab_note "void: $1 (the earlier ribbon could not be taken)"; LAB_NOT_TAKEN=""; lab_restore; return 1
}

# scenes <label> [before]: the named scenes, each saying what a person should get.
scenes() {
  built ribbon-top "packages/web/$RIBBON_TESTS/zz-lab-people-scenes.test.tsx" people-venue.txt people-scenes.txt || return 0
  if [ "${2:-}" = before ]; then as_it_was "$1" "$BEFORE_NEAR" || return 0; fi
  lab_step "$1" - packages/web env LAB_NOTES_FILE="$1" timeout -k 15 900 npx vitest run "$RIBBON_TESTS/zz-lab-people-scenes.test.tsx"
}

# evenings <label> <plan> <seconds> [before]: evenings drawn at random for that long, in three files at once, each
# from seeds of its own; the same seeds each time.
evenings() {
  local share files=()
  for share in 1 2 3; do
    built ribbon-top "packages/web/$RIBBON_TESTS/zz-lab-people-evenings-$share.test.tsx" people-venue.txt people-evenings.txt || return 0
    files+=("$RIBBON_TESTS/zz-lab-people-evenings-$share.test.tsx")
  done
  if [ "${4:-}" = before ]; then as_it_was "$1" "$BEFORE_FAR" || return 0; fi
  lab_step "$1" - packages/web env LAB_NOTES_FILE="$1" LAB_EVENINGS_PLAN="$2" LAB_EVENINGS_SECONDS="$3" \
    timeout -k 15 "$(($3 + 240))" npx vitest run "${files[@]}"
}

# route_case <label>: the route's PostgreSQL suite, whole, with the lab's case added.
route_case() {
  built route-plus packages/api/src/__tests__/zz-lab-released-option-postgres.test.ts route-released-option.txt || return 0
  lab_step "$1" - packages/api env LAB_NOTES_FILE="$1" timeout -k 15 600 npx vitest run src/__tests__/zz-lab-released-option-postgres.test.ts
}
