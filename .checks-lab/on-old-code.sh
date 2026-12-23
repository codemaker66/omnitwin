#!/usr/bin/env bash
# Runs one command on the code before this change, then comes back to the change.
#   bash .checks-lab/on-old-code.sh <full id of the default branch's commit the change stands on> <command>
# The command finds a copy of these lab files in $LAB_FILES and the change's own commit in $LAB_CHANGE.
# Only ever on a hosted runner: it switches the whole checkout to the older commit and back.
set -uo pipefail
go() {
  [ "${GITHUB_ACTIONS:-}" = true ] || { echo "this runs only on a hosted runner"; return 4; }
  local before=$1 command=$2 status
  LAB_CHANGE=$(git rev-parse HEAD) || return 1
  LAB_FILES="$RUNNER_TEMP/lab-files"
  export LAB_CHANGE LAB_FILES
  mkdir -p "$LAB_FILES" && cp .checks-lab/* "$LAB_FILES/" || return 1
  git fetch --quiet --depth=1 origin "$before" || { echo "the older commit could not be fetched"; return 1; }
  # One install and one build of the shared types serve both commits only while these are the same in both.
  git diff --quiet "$before" "$LAB_CHANGE" -- pnpm-lock.yaml pnpm-workspace.yaml package.json '*/package.json' packages/types \
    || { echo "the two commits differ in their packages or in the shared types"; return 1; }
  git checkout --quiet --detach "$before" || { echo "could not switch to the older commit"; return 1; }
  echo "on the code before: $(git rev-parse HEAD)"
  bash -c "$command"; status=$?
  git checkout --quiet --force --detach "$LAB_CHANGE" || { echo "could not come back to the change"; return 1; }
  [ -z "$(git status --porcelain -- packages)" ] || { git status --porcelain -- packages; echo "something was left behind"; return 1; }
  echo "back on the change: $(git rev-parse HEAD)"
  return "$status"
}
go "$@"; exit $?
