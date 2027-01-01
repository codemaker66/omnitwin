#!/usr/bin/env bash
# The same case fifteen times over as it is now, and fifteen times as it was: again.sh, run with the database given.
cd packages/api || exit 2
F=src/__tests__/api-hot-paths-postgres.test.ts; cp "$F" /tmp/now.ts
again() { local n=0; for i in $(seq 1 15); do pnpm exec vitest run "$F" -t "0072 index" > /tmp/one.log 2>&1 || { n=$((n+1)); cat /tmp/one.log >> "$LAB_OUT/again-$1.log"; }; done; grep -hE "Tests " /tmp/one.log; echo "$1: red $n of 15"; [ "$n" = 0 ]; }
again now; c=$?
cp ../../.checks-lab/hot-paths-before.txt "$F"; again before; cp /tmp/now.ts "$F"
exit $c
