#!/usr/bin/env bash
# Audit lab: helpers for a chain. Source it from the repository root:  . .audit-lab/lib.sh
# A chain never stops at a failing step: every step's outcome goes into the results table and its log.
#   lab_step <label> <fault id or -> <directory from the root> <command...>
#       Plants the fault (if any), runs the command in the directory, records the outcome, puts the checkout back.
#   lab_probe <file under .audit-lab/probes> <destination from the root>
#       Copies a test file into the checkout for the NEXT lab_step only (the step's clean-up removes it).
#   lab_old <public commit> <path...>
#       For the NEXT lab_step only: takes these files as that commit has them, to show a new test failing on the
#       code before a change. The commit must be on the public repository: one that is not cannot be taken, and
#       the next step is then void instead of running on the candidate.
#   lab_note <text>   a line in the table between steps.
# Only ever on a hosted runner: putting the checkout back discards every change in it.
if [ "${GITHUB_ACTIONS:-}" != "true" ]; then echo "lib.sh runs only on a hosted runner"; exit 4; fi
LAB_ROOT="$(pwd)"
LAB_NOT_TAKEN=""
: "${LAB_OUT:?LAB_OUT is not set}" "${LAB_CHAIN:?LAB_CHAIN is not set}"
mkdir -p "$LAB_OUT/logs"
LAB_TABLE="$LAB_OUT/results-$LAB_CHAIN.md"
if [ ! -s "$LAB_TABLE" ]; then
  printf '| Step | Fault planted | Exit | Tests | First failing line |\n|---|---|---|---|---|\n' > "$LAB_TABLE"
fi

lab_restore() {
  git -C "$LAB_ROOT" reset --quiet --hard HEAD && git -C "$LAB_ROOT" clean -fdq -- packages .github
}

lab_old() {
  local commit="$1"; shift
  if git -C "$LAB_ROOT" fetch --quiet --depth=1 origin "$commit" && git -C "$LAB_ROOT" checkout --quiet FETCH_HEAD -- "$@"; then
    echo "taken as at ${commit:0:9}: $*"; return 0
  fi
  LAB_NOT_TAKEN="the files could not be taken as at ${commit:0:9} (is that commit public?)"; echo "$LAB_NOT_TAKEN"; return 1
}

lab_probe() {
  mkdir -p "$(dirname "$LAB_ROOT/$2")" && cp "$LAB_ROOT/.audit-lab/probes/$1" "$LAB_ROOT/$2"
}

lab_note() {
  printf '| %s | | | | |\n' "$(printf '%s' "$*" | sed 's/|/\\|/g')" >> "$LAB_TABLE"
  echo "-- $*"
}

lab_step() {
  local label="$1" fault="$2" dir="$3"; shift 3
  local log="$LAB_OUT/logs/$LAB_CHAIN-$label.log" rc=0 what="" plain tests first shown
  if [ -n "$LAB_NOT_TAKEN" ]; then
    printf '| %s | %s | void | | %s |\n' "$label" "$fault" "$LAB_NOT_TAKEN" >> "$LAB_TABLE"
    echo "== $label :: void :: $LAB_NOT_TAKEN"; LAB_NOT_TAKEN=""
    lab_restore
    return 0
  fi
  if [ "$fault" != "-" ]; then
    if what=$(cd "$LAB_ROOT" && node .audit-lab/plant.mjs "$fault" 2>&1); then
      echo "$what"
    else
      echo "$what"
      printf '| %s | %s | void | | %s |\n' "$label" "$fault" "$(printf '%s' "$what" | tail -n 1 | sed 's/|/\\|/g' | cut -c1-200)" >> "$LAB_TABLE"
      lab_restore
      return 0
    fi
  fi
  ( cd "$LAB_ROOT/$dir" && "$@" ) > "$log" 2>&1 || rc=$?
  # A step that writes without end must not take the chain with it: the two ends of its log are kept.
  if [ "$(stat -c %s "$log")" -gt 41943040 ]; then
    { head -c 20971520 "$log"; printf '\n[the middle of this log was cut: it was %s bytes]\n' "$(stat -c %s "$log")"; tail -c 20971520 "$log"; } > "$log.cut" && mv "$log.cut" "$log"
  fi
  plain=$(sed 's/\x1b\[[0-9;]*m//g' "$log")
  tests=$(printf '%s\n' "$plain" | grep -a -E '^[[:space:]]*Tests[[:space:]]' | tail -n 1 | sed -E 's/^[[:space:]]+//; s/[[:space:]]+/ /g' | cut -c1-90)
  first=$(printf '%s\n' "$plain" | grep -a -m 1 -E 'AssertionError|TestingLibraryElementError|error TS[0-9]+|^not ok |[0-9]+:[0-9]+[[:space:]]+error[[:space:]]|Error: ' | sed -E 's/^[[:space:]]+//; s/\|/\\|/g' | cut -c1-240)
  # A suite that ran none of its tests (a name that matches no case) says nothing: void, whatever it exited with.
  shown="$rc"
  case "$tests" in *passed*|*failed*|"") ;; *) shown=void; first="no test ran: the name given matches none" ;; esac
  printf '| %s | %s | %s | %s | %s |\n' "$label" "$fault" "$shown" "$tests" "$first" >> "$LAB_TABLE"
  echo "== $label :: fault=$fault :: exit $shown :: $tests"
  lab_restore
  return 0
}
