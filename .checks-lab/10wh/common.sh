# Shared by the two jobs of the 24-month search. "now" is the search as master has it, "fence" the changed one: both exactly as the code sends them.
source "$LABDIR/lab.sh"
export PGOPTIONS="-c client_min_messages=warning"; EXTRA=""
API="$TENX_TREE/packages/api"; NOW=$(date -u +%Y-%m-%dT%H:%M:%S.000Z); CUT=$(date -u -d "$NOW 24 months ago" +%Y-%m-%dT%H:%M:%S.000Z); BUSY=7a000000-0000-4000-8000-000000000001; ADDED="id IN (SELECT id FROM tenx.case_people)"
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
# The job ends itself in time: it has JOBEND seconds, counted from its start.
JOBEND=${JOBEND:-1140}
# room <seconds> <what>: whether there is that much time left, at least a minute; if not it says what is left out.
room() { local need=$1; [ "$need" -ge 60 ] || need=60; [ $((JOBEND - SECONDS)) -ge "$need" ] || { say "LEFT OUT for want of time ($((JOBEND - SECONDS)) s left): $2"; return 1; }; }
# people <db> <portion size> <order by> [where]: who is asked about and in which order, in portions of that size. Without a where it is every record there is: the statement itself says who counts.
people() { Q -d "$1" -c "DROP TABLE IF EXISTS tenx.few" -c "CREATE TABLE tenx.few AS SELECT id, ((row_number() OVER (ORDER BY $3)) - 1)::int / $2 AS g FROM contacts c WHERE ${4:-true}" -c "CREATE INDEX ON tenx.few (g)" -c "ANALYZE tenx.few"; }
# ask <db> <statement> <table> <seconds> [only the portions that this table has]: portion after portion on four connections, into tenx.<table>, until all are done or the time is up. True when all asked were done.
ask() {
  local db=$1 q=$2 t=$3 end=$((SECONDS + $4)) only=${5:-} w pids=() b all; b=$(date +%s%N)
  Q -d "$db" -c "DROP TABLE IF EXISTS tenx.$t, tenx.${t}_done" -c "CREATE TABLE tenx.${t}_done (g int, ms int)" || return 1
  { echo "SET jit = off; CREATE TABLE tenx.$t AS"; cat "$LAB/$q.sql"; echo "WITH NO DATA;"; } > "$LAB/logs/ask-$t.sql"; Q -d "$db" -v g=0 -f "$LAB/logs/ask-$t.sql" || return 1
  { echo "SET jit = off; SET client_min_messages = error; SET statement_timeout = :ms;"; echo "BEGIN; INSERT INTO tenx.$t"; cat "$LAB/$q.sql"; echo "; INSERT INTO tenx.${t}_done VALUES (:g, extract(epoch FROM clock_timestamp() - now()) * 1000); COMMIT;"; } > "$LAB/logs/ask-$t.sql"
  for w in 0 1 2 3; do
    ( for g in $(Q -d "$db" -c "SELECT DISTINCT g FROM tenx.${only:-few} WHERE g % 4 = $w ORDER BY g"); do
        [ $((end - SECONDS)) -ge 3 ] || break
        Q -d "$db" -v g="$g" -v ms="$(((end - SECONDS) * 1000))" -f "$LAB/logs/ask-$t.sql" 2>&1 | grep -v "statement timeout" | cut -c1-200
      done ) & pids+=($!)
  done
  for w in "${pids[@]}"; do wait "$w"; done
  all=$(Q -d "$db" -c "SELECT count(*) FROM tenx.few WHERE g IN (SELECT g FROM tenx.${only:-few})")
  local got; got=$(Q -d "$db" -c "SELECT count(*) FROM tenx.few WHERE g IN (SELECT g FROM tenx.${t}_done)")
  say "$db, $q: $got of $all people asked about, $(Q -d "$db" -c "SELECT count(*) FROM tenx.$t") named, in $(( ($(date +%s%N) - b) / 1000000 )) ms on four connections; $(Q -d "$db" -c "SELECT coalesce(round(sum(ms)::numeric / nullif($got, 0), 1), 0) FROM tenx.${t}_done") ms a person on a connection"
  [ "$got" = "$all" ]
}
# same <db> <before> <after> [sets]: every person, both ways; with "sets" every side set too
same() {
  local cols='id, "venueId", lapsed, last_contact, kept, spare'; [ "${4:-}" = sets ] && cols='*'
  local said; said=$(Q -d "$1" -c "SELECT 'SAME $1 ${4:-answers}: before ' || (SELECT count(DISTINCT id) || ' people in ' || count(*) || ' rows' FROM tenx.$2) || ', after ' || (SELECT count(DISTINCT id) || ' in ' || count(*) FROM tenx.$3) || ', only before ' || (SELECT count(*) FROM (SELECT $cols FROM tenx.$2 EXCEPT ALL SELECT $cols FROM tenx.$3) x) || ', only after ' || (SELECT count(*) FROM (SELECT $cols FROM tenx.$3 EXCEPT ALL SELECT $cols FROM tenx.$2) x) || '; lapsed ' || (SELECT count(*) FROM tenx.$3 WHERE lapsed) || ', kept ' || (SELECT count(*) FROM tenx.$3 WHERE kept) || ', to spare ' || (SELECT count(*) FROM tenx.$3 WHERE spare)"); echo "$said"
  cmp -s <(Q -d "$1" -c "SELECT g FROM tenx.$2_done ORDER BY 1") <(Q -d "$1" -c "SELECT g FROM tenx.$3_done ORDER BY 1") || { say "$1: THE TWO WERE NOT ASKED ABOUT THE SAME PEOPLE"; return 1; }
  [ "$(Q -d "$1" -c "SELECT count(DISTINCT id) FROM tenx.$2")" -ge "${LEAST:-100}" ] || { say "$1: TOO FEW PEOPLE COMPARED TO SAY ANYTHING"; return 1; }
  [[ "$said" == *"only before 0, only after 0;"* ]]
}
# order <db> <seconds>: the statement as sent, before and after: the same rows in the same order, letter for letter.
order() {
  local q; for q in now fence; do { echo "SET jit = off; SET statement_timeout = '${2}s';"; cat "$LAB/$q-whole.sql"; echo ";"; } > "$LAB/logs/order.sql"; Q -d "$1" -f "$LAB/logs/order.sql" > "$LAB/logs/order-$q.txt" || { say "$1, $q: as sent, NOT FINISHED within $2 s: the order is not compared"; return 1; }; done
  [ -s "$LAB/logs/order-now.txt" ] && cmp "$LAB/logs/order-now.txt" "$LAB/logs/order-fence.txt" && say "$1: as sent, the same $(wc -l < "$LAB/logs/order-now.txt") rows in the same order, letter for letter"
}
# mistake <db> <name> <wrong statement> <right table>: a planted mistake counts as seen only when the wrong search finished and rows differed.
mistake() {
  local said; ask "$1" "$3" wrong 120 "$4_done" || { say "$2: DID NOT RUN"; return 1; }
  said=$(LEAST=0 same "$1" "$4" wrong sets); if [[ "$said" =~ only\ before\ ([0-9]+),\ only\ after\ ([0-9]+)\; ]] && [ $((BASH_REMATCH[1] + BASH_REMATCH[2])) -gt 0 ]; then say "$2: seen, ${BASH_REMATCH[1]} rows only before, ${BASH_REMATCH[2]} only after"; else say "$2: NOT SEEN"; return 1; fi
}
# whole <db> <statement> <seconds>: the statement exactly as the code sends it, alone, once; the time PostgreSQL itself gives.
whole() {
  { echo "SET jit = off; SET statement_timeout = '${3}s'; EXPLAIN (ANALYZE, TIMING OFF, FORMAT JSON)"; cat "$LAB/$2-whole.sql"; echo ";"; } > "$LAB/logs/whole.sql"
  psql -X -q -t -A -d "$1" -f "$LAB/logs/whole.sql" > "$LAB/logs/whole.json" 2> "$LAB/logs/whole.err" || { say "$1, $2, the whole statement: NOT FINISHED within $3 s: $(head -c 160 "$LAB/logs/whole.err")"; return 1; }
  say "$1, $2, the whole statement: $(python3 "$LAB/plan.py" "$LAB/logs/whole.json" "$LAB/$2-whole.sql")"
}
# due <db> <n>: all but n people, drawn by chance, have been in touch today. So the statement can be timed as it is, on a full venue.
due() { Q -d "$1" -c "SET session_replication_role = replica" -c "UPDATE contacts SET last_contact_at = now() WHERE id NOT IN (SELECT id FROM contacts WHERE coalesce(last_contact_at, created_at) < '$CUT' AND erased_at IS NULL AND merged_into_id IS NULL ORDER BY md5(id::text || 'due') LIMIT $2)" -c "VACUUM ANALYZE contacts" -c "SELECT '$1: people ' || (SELECT count(*) FROM contacts) || ', enquiries ' || (SELECT count(*) FROM enquiries) || ', due by their own record ' || (SELECT count(*) FROM contacts WHERE coalesce(last_contact_at, created_at) < '$CUT' AND erased_at IS NULL AND merged_into_id IS NULL)"; }
# turns <db> <how often> <seconds each>: before and after in turns, each turn the other one first.
turns() { local i; for i in $(seq 1 "$2"); do if [ $((i % 2)) = 1 ]; then whole "$1" now "$3"; whole "$1" fence "$3"; else whole "$1" fence "$3"; whole "$1" now "$3"; fi; done; }
filling() { python3 -c "
for i in range($2):
  t=lambda k: '$1x%d' % (k % $2)
  print(\"CALL tenx.cases('%s', md5('%svenue')::uuid, '%s', ${EACH:-40}, %s, %s, '$CUT');\" % (t(i), t(i), t(i+1), [0.15,0.4,0.7,1.0][i%4], [0.0,0.02,0.06,0.15][(i//4)%4]))"; }
forks() { awk -F'|' -v w="$1" '{k=$1"|"$2; if (!(k in o)) {o[k]=++m; n[m]=k} s[k]+=$3; r[k]+=$4} END {for (i=1;i<=m;i++) print "FORK " w "|" n[i] "|" s[n[i]] "|" r[n[i]]}'; }
size() { Q -d "$1" -c "SELECT '$1: people ' || (SELECT count(*) FROM contacts) || ', enquiries ' || (SELECT count(*) FROM enquiries) || ', past 24 months by their own record ' || (SELECT count(*) FROM contacts WHERE erased_at IS NULL AND merged_into_id IS NULL AND coalesce(last_contact_at, created_at) < '$CUT')"; }
stamp() { date -u +%Y-%m-%dT%H:%M:%S.%3NZ; }
