#!/usr/bin/env bash
# The migration on a busy and on a very large venue: how long its locks last, a table held by somebody, stopped half-way. Then the everyday jobs walked in a browser on the whole running product, finding a client first.
source "$(dirname "$0")/../lab.sh"; source "$LAB/venues.sh"
failed=0
timed db_up || exit 1; timed small || exit 1; timed fill tenx_busy 0.1 || exit 1; timed fill tenx_huge 1.0 || exit 1
timed node "$LAB/migrate.mjs" --file="$MIGRATION" --databases=tenx_busy,tenx_huge --rounds=7 || failed=1
# Its place in the release: applied before 120, after 121.
ledger() { (cd "$GITHUB_WORKSPACE/packages/api" && node --import tsx "$LAB/ledger.mjs" "$@"); }
createdb tenx_ledger && mkdir -p "$RUNNER_TEMP/ledger" && timed ledger --folder="$GITHUB_WORKSPACE/packages/api/drizzle" --work="$RUNNER_TEMP/ledger" --right=tenx_ledger || failed=1
rows() { sq -d tenx_huge -c "select (select count(*) from enquiries), (select count(*) from configurations), (select count(*) from opportunities), (select count(*) from guest_leads)"; }
half() { # The migration as far as its second index, in one transaction, and then nothing for a while.
  { echo "BEGIN;"; awk '/CREATE INDEX/ && ++n == 3 { exit } { print }' "$MIGRATION"; echo "SELECT pg_sleep($1);"; echo "COMMIT;"; } > "$RUNNER_TEMP/half.sql"; [ "$(grep -c '^CREATE INDEX' "$RUNNER_TEMP/half.sql")" = 2 ] || { echo "the half is not a half"; failed=1; }
  psql -X -q -d tenx_huge -v ON_ERROR_STOP=1 -f "$RUNNER_TEMP/half.sql" > "$LAB/logs/killed.log" 2>&1 & HALF=$!
  for _ in $(seq 1 100); do [ "$(sq -d tenx_huge -c "select count(*) from pg_stat_activity where query like 'SELECT pg_sleep%' and state = 'active' and pid <> pg_backend_pid()")" = 1 ] && return 0; sleep 0.2; done; echo "it never got half-way"; failed=1
}
none_left() { local n; n=$(there tenx_huge); [ "$n" = 0 ] || failed=1; echo "STOPPED HALF-WAY, $1: $n of the $(wc -l <<< "$NAMES") indexes are there (must be 0); rows before $BEFORE, after $(rows)"; [ "$BEFORE" = "$(rows)" ] || failed=1; }
without_indexes tenx_huge; BEFORE=$(rows)
half 5; kill -9 $HALF; wait $HALF 2> /dev/null; sleep 7; none_left "the release's own machine gone"
half 60; pg_ctl -D "$PGDIR" -m immediate -w stop > /dev/null; wait $HALF 2> /dev/null; pg_ctl -D "$PGDIR" -w -l "$LAB/logs/pg.log" start > /dev/null; none_left "the database itself gone and back"
sq -1 -d tenx_huge -f "$MIGRATION" && echo "RUN AGAIN: $(there tenx_huge) of $(wc -l <<< "$NAMES")"; [ "$(there tenx_huge)" = "$(wc -l <<< "$NAMES")" ] || failed=1
pg_ctl -D "$PGDIR" -m fast -w stop > /dev/null

# As .github/workflows/journeys.yml walks them: PostgreSQL on 55477, the product's own stack, the site and a real browser.
cd "$GITHUB_WORKSPACE" || exit 1; timed suites_db > /dev/null || exit 1; createdb -p 55477 venviewer_journeys_test || exit 1
unset PGHOST PGPORT PGUSER PGPASSWORD; export VENVIEWER_JOURNEYS_DATABASE_URL=postgresql://postgres:postgres@127.0.0.1:55477/venviewer_journeys_test JOURNEYS_STARTED_AT=$(date +%s)
export JOURNEYS_COMMIT=${GITHUB_SHA:-} JOURNEYS_EVIDENCE="$GITHUB_SERVER_URL/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"
timed pnpm --filter @omnitwin/types build > "$LAB/logs/types.log" 2>&1 || exit 1; timed chromium_in || exit 1
timed pnpm --filter @omnitwin/api journeys:stack --check > "$LAB/logs/journeys-check.log" 2>&1 || { tail -30 "$LAB/logs/journeys-check.log"; exit 1; }
setsid pnpm --filter @omnitwin/api journeys:stack > "$LAB/logs/journeys-stack.log" 2>&1 & STACK=$!
for _ in $(seq 1 120); do curl --silent --fail --max-time 2 http://127.0.0.1:3184/journeys/ready > /dev/null && break; kill -0 $STACK 2> /dev/null || break; sleep 1; done
curl --silent --fail --max-time 2 http://127.0.0.1:3184/journeys/ready > /dev/null || { echo "the stack was not ready"; tail -30 "$LAB/logs/journeys-stack.log"; exit 1; }
walk() { timed timeout "$1" pnpm --filter @omnitwin/web exec playwright test -c playwright.journeys.config.ts "${@:2}"; }
walk 300 job-10 && echo "JOB 10 walked: a client found by name, their whole history opened" || { echo "JOB 10 FAILED"; failed=1; }
walk 600 && echo "JOURNEYS all walked" || { echo "JOURNEYS FAILED"; failed=1; }
(cd packages/web && node --experimental-strip-types scripts/journeys-report.mjs) || failed=1
cp -r packages/web/journeys-report "$LAB/results/" 2> /dev/null; kill -TERM -- -$STACK 2> /dev/null
[ $failed -eq 0 ] && echo "WALK AND MIGRATION all as expected" || echo "WALK AND MIGRATION FAILED"; exit $failed
