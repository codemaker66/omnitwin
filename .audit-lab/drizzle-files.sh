#!/usr/bin/env bash
# The installed drizzle files the patch changes, kept aside and put back. A fault in this lane changes one of them
# in the job's node_modules, which putting the checkout back does not touch, so every step that plants one runs
# its command through `put-back`.
#   bash .audit-lab/drizzle-files.sh keep              keeps the four files; exits 0 only if each carries the patch
#   bash .audit-lab/drizzle-files.sh check             exits 0 only if each installed file carries the patch
#   bash .audit-lab/drizzle-files.sh put-back <cmd...> runs the command, puts the kept files back, exits as it did
set -u
ROOT="$(git rev-parse --show-toplevel)"
INSTALLED="$ROOT/packages/api/node_modules/drizzle-orm"
KEPT="${RUNNER_TEMP:-/tmp}/drizzle-as-installed"
FILES="node-postgres/session.js node-postgres/session.cjs neon-serverless/session.js neon-serverless/session.cjs"
MARK="Patched in this repository"

carries_patch() {
  local bad=0 f
  for f in $FILES; do
    if grep -q "$MARK" "$INSTALLED/$f"; then echo "patched: $f"; else echo "not patched: $f"; bad=1; fi
  done
  return $bad
}

case "${1:-}" in
  keep)
    mkdir -p "$KEPT/node-postgres" "$KEPT/neon-serverless"
    for f in $FILES; do cp "$INSTALLED/$f" "$KEPT/$f"; done
    sha256sum $(for f in $FILES; do echo "$KEPT/$f"; done) | sed "s|$KEPT/||"
    carries_patch
    ;;
  check)
    carries_patch
    ;;
  put-back)
    shift
    rc=0
    "$@" || rc=$?
    for f in $FILES; do cat "$KEPT/$f" > "$INSTALLED/$f"; done
    for f in $FILES; do
      cmp -s "$KEPT/$f" "$INSTALLED/$f" || { echo "Error: the installed $f could not be put back"; exit 70; }
    done
    echo "put back: the four installed files as kept"
    exit $rc
    ;;
  *)
    echo "usage: drizzle-files.sh keep | check | put-back <cmd...>"; exit 2
    ;;
esac
