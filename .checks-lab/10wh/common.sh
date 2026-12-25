# Shared by the two jobs of the 24-month search. "now" is the search as master has it, "fence" the changed one: both exactly as the code sends them.
source "$LABDIR/lab.sh"
export PGOPTIONS="-c client_min_messages=warning"; EXTRA=""
API="$TENX_TREE/packages/api"; NOW=$(date -u +%Y-%m-%dT%H:%M:%S.000Z); CUT=$(date -u -d "$NOW 24 months ago" +%Y-%m-%dT%H:%M:%S.000Z); BUSY=7a000000-0000-4000-8000-000000000001
Q() { psql -X -q -t -A -v ON_ERROR_STOP=1 "$@"; }
capture() {
  say "master's file: $(git hash-object --no-filters "$LAB/before.ts"), the changed one: $(git -C "$TENX_TREE" hash-object packages/api/src/services/people-retention.ts); cutoff $CUT"
  cp "$LAB/before.ts" "$API/src/services/people-retention-before.ts"
  (cd "$API" && node --import tsx "$LAB/capture.mjs" --service=src/services/people-retention-before.ts --cutoff="$CUT" --out="$LAB/now" && node --import tsx "$LAB/capture.mjs" --service=src/services/people-retention.ts --cutoff="$CUT" --out="$LAB/fence") || return 1
  # Nothing but the fences may differ between the two.
  diff <(sed 's/ offset 0//' "$LAB/fence-whole.sql") "$LAB/now-whole.sql" > /dev/null && say "without its $(grep -c 'offset 0' "$LAB/fence-whole.sql") fences the changed statement is the old one, letter for letter" || { say "the two statements differ by more than the fences"; return 1; }
  # Three planted mistakes, to see that the comparison sees one.
  python3 - "$LAB" <<'PY'
import sys
s = open(sys.argv[1] + "/fence-sets.sql", encoding="utf-8").read()
def wrong(n, a, b):
    if a not in s: raise SystemExit("not in the statement: " + a)
    open(f"{sys.argv[1]}/wrong{n}-sets.sql", "w", encoding="utf-8").write(s.replace(a, b, 1))
wrong(1, """and hh."kind" = 'household'""", "")
wrong(2, 'and not (bk."event_id" = any(deal_events."ids"))', "")
wrong(3, 'dr."proposal_id" = any(props."own") or dr."event_id" = any(own_events."ids")', 'dr."proposal_id" = any(props."own")')
PY
}
# night <db> <before|after> <mode> [limits ...]: the pass itself, by the old service file or the new one
night() { local f=people-retention; [ "$2" = before ] && f=people-retention-before; (cd "$API" && node --import tsx "$LAB/pass.mjs" --service=src/services/$f.ts --db="$1" --now="$NOW" --mode="$3" "${@:4}"); }
# left <untouched> <old one's> <new one's> <since>: every row of every table
left() { (cd "$API" && node "$LAB/tables.mjs" --origin="$1" --a="$2" --b="$3" --since="$4"); }
# cases <db> <seed> <calls>: puts made-up people in, and refuses to go on when none came.
cases() {
  local was now; [ -n "$3" ] || { say "$1: NOTHING TO PUT IN"; return 1; }
  was=$(Q -d "$1" -c "SELECT count(*) FROM contacts") || return 1
  Q -d "$1" -f "$LAB/cases.sql" || return 1; Q -d "$1" -c "SET session_replication_role = replica" -c "SELECT setseed($2)" -c "$3" > /dev/null || return 1
  now=$(Q -d "$1" -c "SELECT count(*) FROM contacts"); [ "$now" -ge $((was + 200)) ] || { say "$1: ONLY $((now - was)) PEOPLE PUT IN"; return 1; }
  say "$1: $((now - was)) made-up people put in, $now records of people in all"
}
# people <db> <all | a number, drawn by chance among those past the cutoff>: who is asked about, in four groups. "all" is every record there is: the statement itself says who counts.
people() { local w="erased_at IS NULL AND merged_into_id IS NULL AND coalesce(last_contact_at, created_at) < '$CUT' ORDER BY md5(id::text || 'drawn') LIMIT $2"; [ "$2" = all ] && w="true"; Q -d "$1" -c "DROP TABLE IF EXISTS tenx.few" -c "CREATE TABLE tenx.few AS SELECT id, (row_number() OVER (ORDER BY md5(id::text || 'drawn')))::int % 4 AS g FROM (SELECT id FROM contacts WHERE $w) x" -c "ANALYZE tenx.few"; }
# ask <db> <statement> <table> <limit>: the statement for all four groups at once, into tenx.<table>
ask() {
  local db=$1 q=$2 t=$3 limit=$4 g p fail=0 b pids=(); b=$(date +%s%N)
  for g in 0 1 2 3; do
    { echo "SET jit = off; SET statement_timeout = '$limit'; SET client_min_messages = warning; $EXTRA DROP TABLE IF EXISTS tenx.${t}_$g; CREATE TABLE tenx.${t}_$g AS"; cat "$LAB/$q.sql"; echo ";"; } > "$LAB/logs/ask-$t-$g.sql"
    psql -X -q -d "$db" -v ON_ERROR_STOP=1 -v g=$g -f "$LAB/logs/ask-$t-$g.sql" 2>&1 | cut -c1-200 & pids+=($!)
  done
  for p in "${pids[@]}"; do wait "$p" || fail=1; done
  Q -d "$db" -c "DROP TABLE IF EXISTS tenx.$t" -c "CREATE TABLE tenx.$t AS TABLE tenx.${t}_0 UNION ALL TABLE tenx.${t}_1 UNION ALL TABLE tenx.${t}_2 UNION ALL TABLE tenx.${t}_3" 2>/dev/null || { say "$db, $q: NOT FINISHED within $limit"; return 1; }
  say "$db, $q: $(Q -d "$db" -c "SELECT count(*) FROM tenx.$t") people in $(( ($(date +%s%N) - b) / 1000000 )) ms, four groups at once"
}
# same <db> <before> <after> [sets]: every person, both ways; with "sets" every side set too
same() {
  local cols='id, "venueId", lapsed, last_contact, kept, spare'; [ "${4:-}" = sets ] && cols='*'
  local said; said=$(Q -d "$1" -c "SELECT 'SAME $1 ${4:-answers}: before ' || (SELECT count(DISTINCT id) || ' people in ' || count(*) || ' rows' FROM tenx.$2) || ', after ' || (SELECT count(DISTINCT id) || ' in ' || count(*) FROM tenx.$3) || ', only before ' || (SELECT count(*) FROM (SELECT $cols FROM tenx.$2 EXCEPT ALL SELECT $cols FROM tenx.$3) x) || ', only after ' || (SELECT count(*) FROM (SELECT $cols FROM tenx.$3 EXCEPT ALL SELECT $cols FROM tenx.$2) x) || '; lapsed ' || (SELECT count(*) FROM tenx.$3 WHERE lapsed) || ', kept ' || (SELECT count(*) FROM tenx.$3 WHERE kept) || ', to spare ' || (SELECT count(*) FROM tenx.$3 WHERE spare)"); echo "$said"
  [ "$(Q -d "$1" -c "SELECT count(DISTINCT id) FROM tenx.$2")" -ge "${LEAST:-100}" ] || { say "$1: TOO FEW PEOPLE COMPARED TO SAY ANYTHING"; return 1; }
  [[ "$said" == *"only before 0, only after 0;"* ]]
}
# mistake <db> <name> <wrong statement> <right table>: a planted mistake counts as seen only when the wrong search finished and rows differed.
mistake() {
  local said; ask "$1" "$3" wrong 120s || { say "$2: DID NOT RUN"; return 1; }
  said=$(LEAST=0 same "$1" "$4" wrong sets); if [[ "$said" =~ only\ before\ ([0-9]+),\ only\ after\ ([0-9]+)\; ]] && [ $((BASH_REMATCH[1] + BASH_REMATCH[2])) -gt 0 ]; then say "$2: seen, ${BASH_REMATCH[1]} rows only before, ${BASH_REMATCH[2]} only after"; else say "$2: NOT SEEN"; return 1; fi
}
# whole <db> <statement> <limit>: the statement as the code sends it, alone, once; the time PostgreSQL itself gives
whole() {
  { echo "SET jit = off; SET statement_timeout = '$3'; EXPLAIN (ANALYZE, TIMING OFF, FORMAT JSON)"; cat "$LAB/$2-whole.sql"; echo ";"; } > "$LAB/logs/whole.sql"
  psql -X -q -t -A -d "$1" -f "$LAB/logs/whole.sql" > "$LAB/logs/whole.json" 2> "$LAB/logs/whole.err" || { say "$1, $2, the whole statement: NOT FINISHED within $3: $(head -c 160 "$LAB/logs/whole.err")"; return 1; }
  say "$1, $2, the whole statement: $(python3 "$LAB/plan.py" "$LAB/logs/whole.json" "$LAB/$2-whole.sql")"
}
