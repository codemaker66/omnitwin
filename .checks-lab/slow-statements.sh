#!/usr/bin/env bash
# House checks lab: turns on PostgreSQL's own record of slow statements (auto_explain) on the job's second database, or
# prints the tables' statistics just before a file, or what it recorded, longest first. Hosted runner only.
#   bash .checks-lab/slow-statements.sh on | statistics <results file> | show <results file>
set -u
[ "${GITHUB_ACTIONS:-}" = "true" ] || { echo "this runs only on a hosted runner"; exit 4; }
sql() { psql "$VENVIEWER_PLATFORM_TEST_DATABASE_URL" --no-psqlrc --quiet --tuples-only --no-align --set=ON_ERROR_STOP=1 --command="$1"; }
if [ "$1" = on ]; then
  again() { docker restart lab-platform-postgres > /dev/null && for _ in $(seq 1 60); do sql "SELECT 1" > /dev/null 2>&1 && return 0; sleep 1; done; return 1; }
  # The library is loaded as the server starts; its settings are known only after that.
  sql "ALTER SYSTEM SET shared_preload_libraries = 'auto_explain'" && again || exit 1
  sql "ALTER SYSTEM SET auto_explain.log_min_duration = '250ms'" && sql "ALTER SYSTEM SET auto_explain.log_analyze = on" && sql "ALTER SYSTEM SET auto_explain.log_timing = on" \
    && sql "ALTER SYSTEM SET log_lock_waits = on" && sql "ALTER SYSTEM SET log_autovacuum_min_duration = 0" && sql "SELECT pg_reload_conf()" > /dev/null || exit 1
  sleep 1; echo "slow statements are recorded: $(sql 'SHOW auto_explain.log_min_duration')"; exit 0
fi
if [ "$1" = statistics ]; then
  sql "SELECT 'before the file: ' || c.relname || ' planned for ' || c.reltuples || ', live ' || s.n_live_tup || ', changed since analysed ' || s.n_mod_since_analyze || ', analysed ' || coalesce(s.last_autoanalyze::text, 'never') FROM pg_class c JOIN pg_stat_user_tables s ON s.relid = c.oid WHERE c.relname IN ('contacts','contact_points','enquiries','bookings') ORDER BY 1" | tee -a "$2"; exit 0
fi
docker logs lab-platform-postgres > "$LAB_OUT/postgres.log" 2>&1
{ echo "slow statements: $(grep -c 'duration: .* ms  plan:' "$LAB_OUT/postgres.log")"
  grep -o 'duration: [0-9.]* ms  plan:' "$LAB_OUT/postgres.log" | sort -t' ' -k2 -rn | head -5
  echo "compile time, longest: $(grep -o 'Timing: .*Total [0-9.]* ms' "$LAB_OUT/postgres.log" | sed 's/.*Total //' | sort -rn | head -3 | tr '\n' ';')"
  echo "longest estimates: $(grep -o 'cost=[0-9.]*\.\.[0-9.]*' "$LAB_OUT/postgres.log" | sed 's/.*\.\.//' | sort -rn | head -3 | tr '\n' ';')"
  echo "lock waits: $(grep -c 'still waiting for' "$LAB_OUT/postgres.log"); cancelled statements: $(grep -c 'canceling statement' "$LAB_OUT/postgres.log"); automatic analyses: $(grep -c 'automatic analyze' "$LAB_OUT/postgres.log")"
  sql "SELECT 'statistics: ' || relname || ' rows ' || n_live_tup || ', changed since analysed ' || n_mod_since_analyze || ', analysed ' || coalesce(last_autoanalyze::text, last_analyze::text, 'never') FROM pg_stat_user_tables WHERE relname IN ('enquiries','contacts','guest_leads','contact_points') ORDER BY 1"
} | tee -a "$2"
