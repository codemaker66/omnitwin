#!/usr/bin/env bash
# Checks lab: how often the closed-saving suite is red on a database with overdue requests, on a machine that is more or
# less busy.  (in packages/api)  bash ../../.checks-lab/counted.sh <report name> <runs>
# Every run finds the same requests overdue again. Prints one line for each run and one for all. Exits 1 when one was red.
NAME="$1"; RUNS="$2"; C=../../.checks-lab
node $C/fresh-platform-db.mjs && bash $C/platform-db.sh "$NAME-crowded-day" 1 0 src/__tests__/hallkeeper-day-postgres.test.ts \
  && node $C/overdue.mjs plant 60 || { echo "NOT SET UP"; exit 7; }
red=0
for n in $(seq 1 "$RUNS"); do
  node $C/overdue.mjs again; busy=$((n % 6))
  bash $C/platform-db.sh "$NAME-$n" 1 "$busy" src/__tests__/plan-closed-postgres.test.ts > "$LAB_OUT/$NAME-$n.log" 2>&1; e=$?
  [ $e -eq 0 ] || red=$((red + 1))
  echo "run $n, $busy busy processes beside it: exit $e; $(grep -E '^  failed: ' "$LAB_OUT/$NAME-$n.log" | sed 's/^  failed: .*database //' | sort | uniq -c | tr '\n' ';') $(grep -E '^files ' "$LAB_OUT/$NAME-$n.log")"
  node $C/overdue.mjs count
done
echo "COUNTED $NAME: $red of $RUNS runs red" | tee -a "$LAB_OUT/results-1.txt"
[ "$red" -eq 0 ]
