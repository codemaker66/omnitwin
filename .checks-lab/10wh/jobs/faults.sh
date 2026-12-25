#!/usr/bin/env bash
# The new case of the 24-month search: red on the old search, red without any one of the nine fences, green with them, on PostgreSQL 16 and 17; and the suites of the erasure on both.
source "$(dirname "$0")/../lab.sh"; bad=0
API="$GITHUB_WORKSPACE/packages/api"; SERVICE="$API/src/services/people-retention.ts"; cp "$SERVICE" "$LAB/after.ts"
E="src/__tests__/people-erasure-postgres.test.ts"; S="src/__tests__/people-erasure-spine-links-postgres.test.ts"; CASE="reads each table at no more places"
one() { (cd "$API" && env -u PGHOST -u PGPORT -u PGUSER -u PGPASSWORD pnpm exec vitest run $E -t "$CASE" --reporter=default > "$LAB/logs/one.log" 2>&1); local s=$?; grep -qE "Tests +1 (passed|failed)" <(sed 's/\x1b\[[0-9;]*m//g' "$LAB/logs/one.log") || { say "THE CASE DID NOT RUN"; tail -20 "$LAB/logs/one.log"; return 9; }; return $s; }
red() { one; case $? in 1) say "$1: red, as it must be: $(sed 's/\x1b\[[0-9;]*m//g' "$LAB/logs/one.log" | grep -cE '^\s*\+\s+"') names read too often, for example $(sed 's/\x1b\[[0-9;]*m//g' "$LAB/logs/one.log" | grep -m1 -oE '"[a-z_]+ [a-z_0-9]+: read at [^"]*"')";; *) say "$1: NOT RED"; bad=1;; esac; }
green() { one && say "$1: green" || { say "$1: NOT GREEN"; tail -40 "$LAB/logs/one.log"; bad=1; }; }
say "=== the compiler, had it been on: some 6,000 enquiries, sixteen people found, as the note above uncompiled() has it"
if db_up && small > /dev/null 2>&1 && fill tenx_writes_note 0.1 > /dev/null 2>&1; then
  CUT=$(date -u -d '24 months ago' +%Y-%m-%dT%H:%M:%S.000Z); cp "$LAB/before.ts" "$API/src/services/people-retention-before.ts"
  psql -X -q -d tenx_writes_note -c "SET session_replication_role = replica" -c "UPDATE contacts SET last_contact_at = now() WHERE id NOT IN (SELECT id FROM contacts WHERE coalesce(last_contact_at, created_at) < '$CUT' AND erased_at IS NULL AND merged_into_id IS NULL ORDER BY id LIMIT 16)" -c "VACUUM ANALYZE contacts"
  for v in before:-before after:; do (cd "$API" && node --import tsx "$LAB/capture.mjs" --service=src/services/people-retention${v#*:}.ts --cutoff="$CUT" --out="$LAB/${v%%:*}"); for j in off on on off; do
    { echo "SET jit = $j; EXPLAIN (ANALYZE, TIMING OFF, FORMAT JSON)"; cat "$LAB/${v%%:*}-whole.sql"; echo ";"; } > "$LAB/logs/n.sql"; psql -X -q -t -A -d tenx_writes_note -f "$LAB/logs/n.sql" > "$LAB/logs/n.json"; say "${v%%:*}, compiler $j: $(python3 "$LAB/plan.py" "$LAB/logs/n.json" "$LAB/${v%%:*}-whole.sql")"; done; done
  rm "$API/src/services/people-retention-before.ts"; pg_ctl -D "$PGDIR" -w stop > /dev/null
else say "THE COMPILER NOT MEASURED"; bad=1; fi
timed suites_db || exit 1
say "=== PostgreSQL 16: $(psql -X -t -A -p 55477 -d venviewer_platform_test -c 'show server_version')"
timed suites $S || bad=1
green "with the nine fences"
cp "$LAB/before.ts" "$SERVICE"; red "the search as it was"; cp "$LAB/logs/one.log" "$LAB/results/red-on-the-old-search.txt"
for n in 1 2 3 4 5 6 7 8 9; do
  python3 - "$LAB/after.ts" "$SERVICE" $n <<'PY'
import re, sys
s = open(sys.argv[1], encoding="utf-8", newline="").read(); at = [m.start() for m in re.finditer(r" offset 0(?=\r?\n)", s)]
assert len(at) == 9, len(at)
i = at[int(sys.argv[3]) - 1]; open(sys.argv[2], "w", encoding="utf-8", newline="").write(s[:i] + s[i + 9:])
print("without the fence of", re.search(r"\)\s+as\s+(\w+)", s[i:]).group(1))
PY
  red "without fence $n"
done
cp "$LAB/after.ts" "$SERVICE"; green "with the nine fences again"
say "=== more indexes do not trouble it"
psql -X -q -p 55477 -d venviewer_platform_test -c 'CREATE INDEX more_1 ON enquiries (venue_id) WHERE contact_id IS NULL' -c 'CREATE INDEX more_2 ON opportunities (primary_contact_id)' -c 'CREATE INDEX more_3 ON contacts (lower(email))' -c "CREATE INDEX more_4 ON contact_points (lower(value)) WHERE kind = 'email'" -c 'CREATE INDEX more_5 ON client_accounts (primary_contact_id)' -c 'CREATE INDEX more_6 ON bookings (venue_id, enquiry_id, event_id)'
green "with six more indexes"; cp "$LAB/before.ts" "$SERVICE"; red "the search as it was, with six more indexes"; cp "$LAB/after.ts" "$SERVICE"
say "=== PostgreSQL 17"
pg_ctl -D "${RUNNER_TEMP:-/tmp}/pg-55477" -w stop > /dev/null
timed docker run -d --name seventeen -p 127.0.0.1:55477:5432 -e POSTGRES_PASSWORD=postgres -e POSTGRES_DB=venviewer_platform_test mirror.gcr.io/library/postgres:17 || exit 1
for i in $(seq 1 60); do PGPASSWORD=postgres psql -X -q -t -A -h 127.0.0.1 -p 55477 -U postgres -d venviewer_platform_test -c 'select 1' > /dev/null 2>&1 && break; sleep 1; done; sleep 2
say "$(PGPASSWORD=postgres psql -X -t -A -h 127.0.0.1 -p 55477 -U postgres -d venviewer_platform_test -c 'show server_version')"
timed suites $E $S || bad=1
green "with the nine fences, on 17"; cp "$LAB/before.ts" "$SERVICE"; red "the search as it was, on 17"; cp "$LAB/after.ts" "$SERVICE"
[ $bad = 0 ] && say "FAULTS all as they must be" || say "FAULTS: SOMETHING IS NOT AS IT MUST BE"; exit $bad
