#!/usr/bin/env bash
# Checks lab: the closed-saving suite on a database that the crowded-day suite has left as it does in CI, with its
# overdue requests made many.  (in packages/api)  bash ../../.checks-lab/closed-saving.sh <report name> <pass|fail> <times>
# Exits 7 when the database could not be made ready, which is never what a step expects.
NAME="$1"; MODE="$2"; TIMES="$3"; C=../../.checks-lab
node $C/fresh-platform-db.mjs && bash $C/platform-db.sh "$NAME-crowded-day" 1 0 src/__tests__/hallkeeper-day-postgres.test.ts \
  && node $C/overdue.mjs plant 60 || { echo "NOT SET UP"; [ "$MODE" = fail ] && exit 0; exit 7; }
EXPECT="$MODE" bash $C/platform-db.sh "$NAME" "$TIMES" 0 src/__tests__/plan-closed-postgres.test.ts; e=$?
node $C/overdue.mjs count
exit $e
