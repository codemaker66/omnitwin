#!/usr/bin/env bash
# eslint with types on these files of one package, four at a time, each group in a process of its own (all of them
# together need more memory than the runner gives). From the package's folder; exits 1 when any group does.
set -u
rc=0
while [ $# -gt 0 ]; do
  group=("${@:1:4}"); shift "${#group[@]}"
  echo "eslint: ${group[*]}"
  node --max-old-space-size=6144 ./node_modules/eslint/bin/eslint.js "${group[@]}" || rc=1
done
exit $rc
