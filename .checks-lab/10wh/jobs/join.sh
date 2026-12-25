#!/usr/bin/env bash
# The finished change on its master: both suites of the erasure and five more that touch the 24-month pass; the new case against planted faults; the project's own check; then both suites once more with T-943 in the tree.
source "$(dirname "$0")/../lab.sh"; bad=0; API="$GITHUB_WORKSPACE/packages/api"; SERVICE="$API/src/services/people-retention.ts"
E="src/__tests__/people-erasure-postgres.test.ts"; S="src/__tests__/people-erasure-spine-links-postgres.test.ts"; CASE="reads each table at no more places"
MORE="src/__tests__/people-retention-switch.test.ts src/__tests__/events-made-for-guard.test.ts src/__tests__/pool-work-after-a-commit.test.ts src/__tests__/admin-dietary-retention.test.ts src/__tests__/run-cleanup.test.ts"
part() { [ "$1" = 0 ] && say "PART $2: green" || { say "PART $2: RED"; bad=1; }; }
timed change_alone || exit 1; say "on master $(cat "$LAB/base.txt"); the service file $(git rev-parse HEAD:packages/api/src/services/people-retention.ts), before it $(git hash-object --no-filters "$LAB/before.ts")"
[ "$(git rev-parse "$(cat "$LAB/base.txt"):packages/api/src/services/people-retention.ts")" = "$(git hash-object --no-filters "$LAB/before.ts")" ] || { say "before.ts IS NOT MASTER'S FILE"; exit 1; }
timed suites_db || exit 1
empty() { dropdb -p 55477 --if-exists --force venviewer_platform_test && createdb -p 55477 venviewer_platform_test; }

say "=== 1. the suites"
# shellcheck disable=SC2086
timed suites $E $S $MORE; part $? "1, the suites on the head"

say "=== 2. planted faults: the new case is red on the search as it was and without any one of the nine"
cp "$SERVICE" "$LAB/after.ts"; plain() { sed 's/\x1b\[[0-9;]*m//g' "$LAB/logs/one.log"; }; faults=0
one() { (cd "$API" && env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD pnpm exec vitest run $E -t "$CASE" --reporter=default > "$LAB/logs/one.log" 2>&1); local s=$?; plain | grep -qE "Tests +1 (passed|failed)" || { say "THE CASE DID NOT RUN"; plain | tail -20; return 9; }; return $s; }
red() { one; if [ $? = 1 ]; then say "$1: red, as it must be: $(plain | grep -cE '^\s*\+\s+"') names read too often, for example $(plain | grep -m1 -oE '"[a-z_]+ [a-z_0-9]+: read at [^"]*"')"; else say "$1: NOT RED"; faults=1; fi; }
green() { if one; then say "$1: green"; else say "$1: NOT GREEN"; plain | tail -40; faults=1; fi; }
green "with the nine"
cp "$LAB/before.ts" "$SERVICE"; red "the search as it was"
for n in 1 2 3 4 5 6 7 8 9; do
  python3 - "$LAB/after.ts" "$SERVICE" $n <<'PY' || { faults=1; break; }
import re, sys
s = open(sys.argv[1], encoding="utf-8", newline="").read(); a = s.index("function lapsedPeople("); b = s.index("/** A person whose own record is older than the cutoff"); assert a < b
at = [a + m.start() for m in re.finditer(r" offset 0(?=\r?\n)", s[a:b])]; assert len(at) == 9, len(at)
i = at[int(sys.argv[3]) - 1]; open(sys.argv[2], "w", encoding="utf-8", newline="").write(s[:i] + s[i + 9:])
print("without the one of", re.search(r"\)\s+as\s+(\w+)", s[i:]).group(1))
PY
  red "without number $n"
done
cp "$LAB/after.ts" "$SERVICE"; green "with the nine again"; git diff --quiet HEAD || { say "THE FILE IS NOT AS IT WAS"; faults=1; }; part $faults "2, the planted faults"

say "=== 3. scripts/check.sh, without the addresses of the databases: it must see what it sees in CI"
mapfile -t gone < <(compgen -e | grep -E '^VENVIEWER_.*_TEST_DATABASE_URL$|^PG(HOST|PORT|USER|PASSWORD)$' | sed 's/^/--unset=/'); say "${#gone[@]} addresses taken away"
CHECK_SECONDS=600 timed env "${gone[@]}" bash scripts/check.sh; part $? "3, check.sh"

say "=== 4. both suites with T-943 in the tree. Where it meets T-1068 (two files) this is a trial's own resolution, not the one that will land"
git update-index -q --refresh || true  # part 2 wrote the service file anew: the same words, another time
if git apply --index --whitespace=nowarn "$LAB/t943.patch" && timed pnpm --filter @omnitwin/types build > "$LAB/logs/types.log" 2>&1 && empty; then
  say "the service file $(git hash-object "$SERVICE"), payments named on $(grep -c '"payments"' "$SERVICE") lines of it"; timed suites $E $S; part $? "4, both suites with T-943"
else tail -20 "$LAB/logs/types.log" 2> /dev/null; part 1 "4, T-943 could not be laid under it"; fi
[ $bad = 0 ] && say "JOIN: ALL FOUR PARTS GREEN" || say "JOIN: SOMETHING IS RED"; exit $bad
